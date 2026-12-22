import { describe, expect, test } from 'bun:test';
import { DRAWING_ANCHOR_COUNTS, DRAWING_TOOLS, FIBONACCI_LEVELS } from '../src/drawingDocument';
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
            if (tool === 'position' || tool === 'anchoredVwap') {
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
        for (const drawing of everyTool()) expect(drawing.anchors.length).toBe(DRAWING_ANCHOR_COUNTS[drawing.tool]);
    });

    test('a retracement starts with the default levels, stored in the drawing', () => {
        const fib = createDrawing('fibRetracement', 'f', [at(0, 100), at(5, 110)], MINUTE);
        if (fib.tool !== 'fibRetracement') throw new Error('Not a retracement');
        expect(fib.options.levels.map((level) => level.ratio)).toEqual([...FIBONACCI_LEVELS]);
        expect(FIBONACCI_LEVELS).toEqual([0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);
    });

    const errors: [string, unknown, string, RegExp][] = [
        ['an unknown version', changed((d) => (d.version = 2)), 'document.version', /must be 1/],
        ['an unknown tool', changed((d) => (d.drawings[0]!.tool = 'pitchfork')), 'document.drawings[0].tool', /must be one of/],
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

    test('the schema of the commands refuses the same drawings, but for rules between fields', () => {
        const drawingErrors = errors.filter(([, , path]) => path.startsWith('document.drawings'));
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

    for (const [name, document, path, problem] of errors) {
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
