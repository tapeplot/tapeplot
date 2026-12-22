import { describe, expect, test } from 'bun:test';
import {
    DRAWING_ANCHOR_COUNTS,
    DRAWING_TOOLS,
    DRAWING_TOOL_NAMES,
    FIBONACCI_EXTENSION_LEVELS,
    FIBONACCI_LEVELS,
    MAX_POLYLINE_ANCHORS
} from '../src/drawingDocument';
import {
    DrawingDocumentError,
    createDrawing,
    drawingToolAllowed,
    indicatorPane,
    parseDrawingDocument,
    type DrawingTool
} from '../src/index';
import { parseDrawingCommand } from '../src/drawingCommands';
import { schemaRefusal } from './commandAgreement';
import { at, documentOf, everyTool, MINUTE } from './drawingFixtures';

/** A JSON copy of a value, as a host saving and loading it would have. */
const json = (value: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(value)) as Record<string, unknown>;

/** The document with one change made to its JSON, through a function given the copy. */
function changed(edit: (document: { version: unknown; drawings: Record<string, unknown>[] }) => void): unknown {
    const copy = json(documentOf(everyTool())) as unknown as { version: unknown; drawings: Record<string, unknown>[] };
    edit(copy);
    return copy;
}

const options = (drawing: Record<string, unknown>): Record<string, unknown> => drawing.options as Record<string, unknown>;

/** A document of one drawing of a tool with one change made to its JSON. */
function changedTool(tool: DrawingTool, edit: (drawing: Record<string, unknown>) => void): unknown {
    const drawing = json(everyTool().find((each) => each.tool === tool));
    edit(drawing);
    return { version: 1, drawings: [drawing] };
}

const OLD_STYLE = { color: 'neutral', width: 1, dash: 'solid', fill: 0 };
const old = (tool: string, prices: readonly number[], toolOptions: object, pane = 'price') => ({
    id: `tp-${tool}`,
    tool,
    pane,
    intervalSeconds: 60,
    anchors: prices.map((price, i) => ({ time: 1_800_000_000 + (tool === 'position' ? Math.min(i, 1) : i) * 600, price })),
    style: OLD_STYLE,
    options: toolOptions,
    locked: false,
    hidden: false
});
/** One drawing of each of the tools 0.5.0 had, with every option it wrote. */
const SAVED_BY_0_5_0 = {
    version: 1,
    drawings: [
        old('trendLine', [100, 102], { extendLeft: true, extendRight: false, measure: true }),
        old('ray', [30, 70], { measure: false }, 'pane:rsi'),
        old('horizontalLine', [101.25], { axisLabel: true }),
        old('verticalLine', [100], { axisLabel: false }),
        old('zone', [99, 101], { extendRight: true }),
        old('parallelChannel', [98, 101, 103], { extendLeft: false, extendRight: true, midline: true }),
        old('fibRetracement', [95, 105], {
            levels: [
                { ratio: 0, visible: true },
                { ratio: 0.618, visible: false }
            ],
            extendRight: false,
            labels: true,
            spacing: 'logPrice'
        }),
        old('position', [100, 98, 104], { outcome: true }),
        old('anchoredVwap', [100], { label: true }),
        old('ruler', [97, 99], {}),
        old('callout', [97, 103], { text: 'First\nsecond' })
    ]
};

function failure(document: unknown): DrawingDocumentError {
    try {
        parseDrawingDocument(document);
    } catch (error) {
        if (error instanceof DrawingDocumentError) return error;
        throw error;
    }
    throw new Error('The document parsed');
}

describe('the drawings document', () => {
    test('a document of every tool round-trips through JSON exactly', () => {
        const document = documentOf(everyTool());
        const parsed = parseDrawingDocument(json(document));
        expect(parsed).toEqual(document);
        expect(JSON.stringify(parsed)).toBe(JSON.stringify(document));
        expect(parseDrawingDocument(json(parsed))).toEqual(parsed);
    });

    test('indicator drawings round-trip with price drawings, including ids that resemble pane addresses', () => {
        expect(indicatorPane('price')).toBe('pane:price');
        expect(indicatorPane('pane:price')).toBe('pane:pane:price');
        const target = indicatorPane('x'.repeat(128));
        const originals = everyTool();
        const drawings = [...originals];
        for (const drawing of originals) {
            const { tool, id, anchors } = drawing;
            expect(drawingToolAllowed(tool, 'price')).toBe(true);
            if (tool === 'position' || tool === 'anchoredVwap' || tool === 'regressionChannel') {
                expect(drawingToolAllowed(tool, target)).toBe(false);
                expect(() => createDrawing(tool, id, anchors, MINUTE, target)).toThrow(/drawing.pane must be "price"/);
                expect(failure(documentOf([{ ...drawing, pane: target }])).path).toBe('document.drawings[0].pane');
            } else {
                expect(drawingToolAllowed(tool, target)).toBe(true);
                drawings.push(createDrawing(tool, 'indicator-' + id, anchors, MINUTE, target));
            }
        }
        const document = documentOf(drawings);
        expect(JSON.stringify(parseDrawingDocument(json(document)))).toBe(JSON.stringify(document));
    });

    test('pane ids are checked at creation and when loading untrusted JSON', () => {
        for (const id of ['', '  ', '__proto__', 'a'.repeat(129)]) {
            expect(() => indicatorPane(id)).toThrow(DrawingDocumentError);
            const error = failure(changed((d) => (d.drawings[0]!.pane = 'pane:' + id)));
            expect(error.path).toBe('document.drawings[0].pane');
        }
    });

    test('every tool is covered and the fixtures have each tool’s anchor count', () => {
        const tools = everyTool().map((drawing) => drawing.tool);
        expect(tools.toSorted()).toEqual([...DRAWING_TOOLS].toSorted());
        expect(DRAWING_TOOLS).toHaveLength(20);
        expect(new Set(Object.values(DRAWING_TOOL_NAMES)).size).toBe(20);
        for (const drawing of everyTool())
            expect(drawing.anchors.length).toBe(drawing.tool === 'polyline' ? 4 : DRAWING_ANCHOR_COUNTS[drawing.tool]);
    });

    test('a document saved by 0.5.0 loads unchanged', () => {
        // Written out by hand, as 0.5.0 saved it, and not made by the code under test.
        const saved = JSON.stringify(SAVED_BY_0_5_0);
        expect(JSON.stringify(parseDrawingDocument(JSON.parse(saved)))).toBe(saved);
    });

    test('a polyline has 2 to 500 anchors', () => {
        const points = (count: number) => Array.from({ length: count }, (_, i) => at(i, 100 + (i % 5)));
        for (const count of [2, 3, MAX_POLYLINE_ANCHORS])
            expect(createDrawing('polyline', 'p', points(count), MINUTE).anchors).toHaveLength(count);
        for (const count of [0, 1, MAX_POLYLINE_ANCHORS + 1])
            expect(() => createDrawing('polyline', 'p', points(count), MINUTE)).toThrow(
                /drawing\.anchors must be 2 to 500 anchors for a polyline/
            );
    });

    test('the newer tools start with the options the docs give', () => {
        const options = (tool: DrawingTool, count: number) =>
            createDrawing(
                tool,
                tool,
                Array.from({ length: count }, (_, i) => at(i, 100 + i)),
                MINUTE
            ).options;
        expect(options('extendedLine', 2)).toEqual({ measure: false });
        expect(options('horizontalRay', 1)).toEqual({ axisLabel: true });
        expect(options('arrow', 2)).toEqual({ measure: false });
        expect(options('polyline', 2)).toEqual({});
        expect(options('ellipse', 2)).toEqual({});
        expect(options('regressionChannel', 2)).toEqual({ deviations: 2, extendLeft: false, extendRight: false });
        expect(options('pitchfork', 3)).toEqual({ innerLines: false });
        expect(options('fibExtension', 3)).toEqual({
            levels: FIBONACCI_EXTENSION_LEVELS.map((ratio) => ({ ratio, visible: true })),
            extendRight: true,
            labels: true,
            spacing: 'price'
        });
        expect(FIBONACCI_EXTENSION_LEVELS).toEqual([0, 0.382, 0.618, 1, 1.272, 1.618, 2.618]);
        expect(options('textNote', 1)).toEqual({ text: 'Note', size: 'medium' });
    });

    test('a retracement starts with the default levels, stored in the drawing', () => {
        const fib = createDrawing('fibRetracement', 'f', [at(0, 100), at(5, 110)], MINUTE);
        if (fib.tool !== 'fibRetracement') throw new Error('Not a retracement');
        expect(fib.options.levels.map((level) => level.ratio)).toEqual([...FIBONACCI_LEVELS]);
        expect(FIBONACCI_LEVELS).toEqual([0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);
    });

    const errors: [string, unknown, string, RegExp][] = [
        ['an unknown version', changed((d) => (d.version = 2)), 'document.version', /must be 1/],
        ['an unknown tool', changed((d) => (d.drawings[0]!.tool = 'speedLines')), 'document.drawings[0].tool', /must be one of/],
        ['an unknown field', changed((d) => (d.drawings[1]!.extra = true)), 'document.drawings[1].extra', /is not a field of a drawing/],
        [
            'an unknown field at the top',
            changed((d) => ((d as unknown as Record<string, unknown>).name = 'x')),
            'document.name',
            /is not a field/
        ],
        ['an unqualified pane', changed((d) => (d.drawings[0]!.pane = 'volume')), 'document.drawings[0].pane', /pane:<id>/],
        [
            'too few anchors',
            changed((d) => (d.drawings[0]!.anchors = [{ time: 0, price: 1 }])),
            'document.drawings[0].anchors',
            /2 anchors/
        ],
        [
            'too many anchors',
            changed(
                (d) =>
                    (d.drawings[2]!.anchors = [
                        { time: 0, price: 1 },
                        { time: 60, price: 1 }
                    ])
            ),
            'document.drawings[2].anchors',
            /one anchor/
        ],
        [
            'a price that is not finite',
            changed((d) => ((d.drawings[0]!.anchors as Record<string, unknown>[])[1]!.price = '1e999')),
            'document.drawings[0].anchors[1].price',
            /finite number/
        ],
        [
            'a time of fractional seconds',
            changed((d) => ((d.drawings[0]!.anchors as Record<string, unknown>[])[0]!.time = 1.5)),
            'document.drawings[0].anchors[0].time',
            /whole number/
        ],
        ['a missing field', changed((d) => delete d.drawings[3]!.locked), 'document.drawings[3].locked', /missing|must be/],
        [
            'an empty level list',
            changed((d) => ((d.drawings[6]!.options as Record<string, unknown>).levels = [])),
            'document.drawings[6].options.levels',
            /1 to 24 levels/
        ],
        [
            'a repeated level',
            changed(
                (d) =>
                    ((d.drawings[6]!.options as Record<string, unknown>).levels = [
                        { ratio: 0.5, visible: true },
                        { ratio: 0.5, visible: false }
                    ])
            ),
            'document.drawings[6].options.levels[1].ratio',
            /earlier level/
        ],
        [
            'a blank callout',
            changed((d) => ((d.drawings[10]!.options as Record<string, unknown>).text = '  ')),
            'document.drawings[10].options.text',
            /not blank/
        ],
        [
            'an unknown color',
            changed((d) => ((d.drawings[0]!.style as Record<string, unknown>).color = 'amber')),
            'document.drawings[0].style.color',
            /#RRGGBB/
        ],
        [
            'a width off the list',
            changed((d) => ((d.drawings[0]!.style as Record<string, unknown>).width = 7)),
            'document.drawings[0].style.width',
            /one of 1, 2, 3, 4/
        ],
        [
            'a fill above 1',
            changed((d) => ((d.drawings[4]!.style as Record<string, unknown>).fill = 2)),
            'document.drawings[4].style.fill',
            /from 0 to 1/
        ],
        [
            'an option of another tool',
            changed((d) => ((d.drawings[1]!.options as Record<string, unknown>).extendLeft = true)),
            'document.drawings[1].options.extendLeft',
            /not a field/
        ],
        ['too few points of a polyline', changedTool('polyline', (d) => (d.anchors = [at(0, 1)])), 'anchors', /2 to 500 anchors/],
        ['an extended line with one end', changedTool('extendedLine', (d) => (d.anchors = [at(0, 1)])), 'anchors', /2 anchors/],
        [
            'a horizontal ray with two anchors',
            changedTool('horizontalRay', (d) => (d.anchors = [at(0, 1), at(1, 1)])),
            'anchors',
            /one anchor/
        ],
        [
            'an arrow with an option of a trend line',
            changedTool('arrow', (d) => (options(d).extendLeft = true)),
            'options.extendLeft',
            /not a field/
        ],
        ['an ellipse with an option', changedTool('ellipse', (d) => (options(d).extendRight = true)), 'options.extendRight', /not a field/],
        ['a pitchfork with two anchors', changedTool('pitchfork', (d) => (d.anchors = [at(0, 1), at(1, 2)])), 'anchors', /3 anchors/],
        [
            'a pitchfork without its switch',
            changedTool('pitchfork', (d) => delete options(d).innerLines),
            'options.innerLines',
            /missing|must be/
        ],
        ['an extension with two anchors', changedTool('fibExtension', (d) => (d.anchors = [at(0, 1), at(1, 2)])), 'anchors', /3 anchors/],
        ['an extension with no levels', changedTool('fibExtension', (d) => (options(d).levels = [])), 'options.levels', /1 to 24 levels/],
        [
            'a regression channel with no width',
            changedTool('regressionChannel', (d) => (options(d).deviations = 0)),
            'options.deviations',
            /above 0/
        ],
        [
            'a regression channel too wide',
            changedTool('regressionChannel', (d) => (options(d).deviations = 11)),
            'options.deviations',
            /at most 10/
        ],
        ['a blank note', changedTool('textNote', (d) => (options(d).text = ' \n ')), 'options.text', /not blank/],
        [
            'a note longer than 2,000 characters',
            changedTool('textNote', (d) => (options(d).text = 'x'.repeat(2001))),
            'options.text',
            /2000/
        ],
        ['a note of an unknown size', changedTool('textNote', (d) => (options(d).size = 'huge')), 'options.size', /one of/],
        ['a repeated id', changed((d) => (d.drawings[1]!.id = d.drawings[0]!.id)), 'document.drawings[1].id', /earlier drawing/],
        [
            'a position whose target is on the stop’s side',
            changed((d) => ((d.drawings[7]!.anchors as Record<string, unknown>[])[2]!.price = 99)),
            'document.drawings[7].anchors[2].price',
            /target must be above/
        ],
        [
            'a position whose stop and target do not share the right edge',
            changed((d) => ((d.drawings[7]!.anchors as Record<string, unknown>[])[2]!.time = 0)),
            'document.drawings[7].anchors[2].time',
            /share its right edge/
        ],
        ['a drawings list that is not a list', { version: 1, drawings: {} }, 'document.drawings', /array of drawings/],
        ['not an object', 'drawings', 'document', /object/]
    ];

    /** The whole path of a field, which a case on one tool's drawing gives from the drawing on. */
    const pathOf = (field: string): string => (field.startsWith('document') ? field : `document.drawings[0].${field}`);

    test('the schema of the commands refuses the same drawings, but for rules between fields', () => {
        const drawingErrors = errors.filter(([, , field]) => pathOf(field).startsWith('document.drawings'));
        const taken = drawingErrors.filter(([, document]) => {
            const { drawings } = document as { drawings: unknown };
            return schemaRefusal({ type: 'drawings', command: { type: 'replaceAll', drawings } }).length === 0;
        });
        expect(taken.map(([name]) => name)).toEqual([
            'a repeated level',
            'a repeated id',
            'a position whose target is on the stop’s side',
            'a position whose stop and target do not share the right edge'
        ]);
    });

    for (const [name, document, field, problem] of errors) {
        const path = pathOf(field);
        test(`refuses ${name}, naming ${path}`, () => {
            const error = failure(document);
            expect(error.path).toBe(path);
            expect(error.message.startsWith(`${path} `)).toBe(true);
            expect(error.message).toMatch(problem);
        });
    }

    test('createDrawing checks what it makes', () => {
        expect(() => createDrawing('trendLine', 'x', [at(0, 1)], MINUTE)).toThrow(DrawingDocumentError);
        expect(() => createDrawing('horizontalLine', '', [at(0, 1)], MINUTE)).toThrow(/id/);
        expect(() => createDrawing('ruler', 'r', [at(0, 1), at(1, 2)], 0)).toThrow(/intervalSeconds/);
        for (const tool of DRAWING_TOOLS as DrawingTool[]) {
            const anchors =
                tool === 'position'
                    ? [at(0, 100), at(5, 99), at(5, 102)]
                    : Array.from({ length: DRAWING_ANCHOR_COUNTS[tool] }, (_, i) => at(i, 100 + i));
            expect(createDrawing(tool, tool, anchors, MINUTE).tool).toBe(tool);
        }
    });
});

describe('drawing commands read from JSON', () => {
    test('each kind of command parses and round-trips', () => {
        const [line] = everyTool();
        const commands = [
            { type: 'add', drawing: line, index: 0 },
            { type: 'add', drawing: line },
            { type: 'update', id: 'ray', changes: { style: { color: 'blue' }, locked: true } },
            { type: 'remove', id: 'ray' },
            { type: 'reorder', id: 'ray', index: 2 },
            { type: 'replaceAll', drawings: everyTool() }
        ];
        for (const command of commands) {
            expect(parseDrawingCommand(json(command))).toEqual(command as never);
            expect(schemaRefusal({ type: 'drawings', command })).toEqual([]);
        }
    });

    test('refuses an unknown type or field, naming it', () => {
        const wrong: [unknown, RegExp][] = [
            [{ type: 'paint' }, /^command\.type /],
            [{ type: 'remove', id: 'a', extra: 1 }, /^command\.extra /],
            [{ type: 'update', id: 'a', changes: { color: 'blue' } }, /^command\.changes\.color /],
            [{ type: 'reorder', id: 'a', index: -1 }, /^command\.index /]
        ];
        for (const [command, message] of wrong) {
            expect(() => parseDrawingCommand(command)).toThrow(message);
            expect(schemaRefusal({ type: 'drawings', command })).not.toEqual([]);
        }
    });
});
