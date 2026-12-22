import {
    DRAWING_COLOR_NAMES,
    DRAWING_DASHES,
    DRAWING_TOOL_NAMES,
    DRAWING_TOOLS,
    DRAWING_WIDTHS,
    drawingAnchorLimits,
    drawingToolAllowed,
    FIBONACCI_SPACINGS,
    HEX_COLOR,
    indicatorPane,
    MAX_DEVIATIONS,
    MAX_DRAWING_TEXT,
    MAX_FIBONACCI_LEVELS,
    MAX_ID_LENGTH,
    TEXT_NOTE_SIZES,
    type DrawingAnchor,
    type DrawingOf,
    type DrawingOptionsByTool,
    type DrawingStyle,
    type DrawingTool,
    type FibonacciLevel,
    type FibonacciOptions
} from './drawingDocument';
import { DRAWING_COMMAND_TYPES, type DrawingChanges, type DrawingCommand } from './drawingCommands';
import {
    anyOf,
    changesOf,
    closed,
    flag,
    list,
    literal,
    notProto,
    number,
    oneOf,
    optional,
    ref,
    refTo,
    text,
    wholeNumber,
    type AnyFields,
    type FieldSchemas,
    type JsonSchema
} from './jsonSchema';

/** The JSON Schemas of drawings and of the commands that change them; see `chartCommandSchema`. */

/** What a schema says of one tool. The number of anchors, the panes and the tool's name come from the drawing document's own tables. */
interface ToolSchema<T extends DrawingTool> {
    /** What the drawing is, after its name. */
    readonly about: string;
    /** What each anchor marks, in order, and any rule between them. */
    readonly anchors: string;
    readonly options: FieldSchemas<DrawingOptionsByTool[T]>;
}

/** One entry for each tool: a tool without one is an error of the type check, and `drawingDefinitions` throws for it. */
function toolSchemas(): { readonly [T in DrawingTool]: ToolSchema<T> } {
    const extendLeft = flag("Whether it runs on to the pane's left edge.");
    const extendRight = flag("Whether it runs on to the pane's right edge.");
    const measure = flag('Whether its end is labeled with the change in price, in percent and in bars.');
    const priceLabel = flag("Whether the line's price shows in a chip on the price axis.");
    const words = text('The words of the note, on one or more lines.', MAX_DRAWING_TEXT);
    const fibonacci: FieldSchemas<FibonacciOptions> = {
        levels: list(
            'The levels. No two may have the same ratio.',
            closed<FibonacciLevel>('One level.', {
                ratio: number('Its place in the move as a ratio, such as 0.618.'),
                visible: flag('Whether it is drawn.')
            }),
            { minItems: 1, maxItems: MAX_FIBONACCI_LEVELS }
        ),
        extendRight,
        labels: flag("Whether each level's ratio and price are written beside it."),
        spacing: oneOf(
            FIBONACCI_SPACINGS,
            'How a level is placed: price in equal steps of price, logPrice in equal steps of its logarithm, which suits a log scale.'
        )
    };
    return {
        trendLine: {
            about: 'A straight line between two points.',
            anchors: 'The two ends of the line.',
            options: { extendLeft, extendRight, measure }
        },
        ray: {
            about: "A line from one point through another and on to the pane's edge.",
            anchors: 'Where the ray starts, then a point it passes through.',
            options: { measure }
        },
        extendedLine: {
            about: "A line through two points and on to the pane's edge both ways.",
            anchors: 'Two points it passes through.',
            options: { measure }
        },
        horizontalLine: {
            about: 'A line across the whole pane at one price.',
            anchors: 'One point: its price places the line.',
            options: { axisLabel: priceLabel }
        },
        horizontalRay: {
            about: "A line at one price from a point to the pane's right edge.",
            anchors: 'One point: where the ray starts.',
            options: { axisLabel: priceLabel }
        },
        verticalLine: {
            about: 'A line from top to bottom of the pane at one time.',
            anchors: 'One point: its time places the line.',
            options: { axisLabel: flag("Whether the line's time shows in a chip on the time axis.") }
        },
        arrow: {
            about: 'A straight line with an arrowhead at its end.',
            anchors: 'The tail of the arrow, then its tip.',
            options: { measure }
        },
        polyline: {
            about: 'A line through any number of points, one after another.',
            anchors: 'Its points, in the order the line passes through them.',
            options: {}
        },
        zone: {
            about: 'A filled rectangle, such as a supply or demand area.',
            anchors: 'Two opposite corners.',
            options: { extendRight }
        },
        ellipse: {
            about: 'A filled ellipse around a part of the chart.',
            anchors: 'Two opposite corners of the box it fills.',
            options: {}
        },
        parallelChannel: {
            about: 'Two parallel lines with the space between them filled.',
            anchors: 'The two ends of one side, then a point on the other side.',
            options: { extendLeft, extendRight, midline: flag('Whether a dashed line is drawn halfway between the sides.') }
        },
        regressionChannel: {
            about: 'The straight line that fits the closes of a run of bars best, with a line on each side and the space between them filled.',
            anchors: 'The first bar of the run and the last. Their times are used and their prices are not.',
            options: {
                deviations: number('How many standard deviations of the closes from the middle line each side stands from it. Above 0.', {
                    exclusiveMinimum: 0,
                    maximum: MAX_DEVIATIONS
                }),
                extendLeft,
                extendRight
            }
        },
        pitchfork: {
            about: "An Andrews pitchfork: a median line and a parallel line on each side of it, on to the pane's edge.",
            anchors:
                'The handle, where the median line starts, then a point on each side line. The median line passes halfway between those two.',
            options: { innerLines: flag('Whether a dashed line is drawn halfway between the median line and each side.') }
        },
        fibRetracement: {
            about: 'Horizontal levels at ratios of a price move.',
            anchors: 'The start of the move, then its end. Ratio 0 is at the end and ratio 1 at the start.',
            options: fibonacci
        },
        fibExtension: {
            about: 'Horizontal levels at ratios of a price move, measured on from where the move pulled back to.',
            anchors:
                'The start of the move, its end, then where it pulled back to. Ratio 0 is at the last and ratio 1 a whole move on from it.',
            options: fibonacci
        },
        position: {
            about: 'A planned trade: its entry, stop and target, with the reward for the risk.',
            anchors:
                'The entry, the stop, then the target. The stop and the target must have the same time, which is the right edge, and lie on opposite sides of the entry price: a stop below the entry is a long trade, one above it a short trade.',
            options: { outcome: flag('Whether the bars after the entry are read to say if the target or the stop was reached first.') }
        },
        anchoredVwap: {
            about: 'The volume-weighted average price from one bar on.',
            anchors: 'One point: its time is the first bar of the average.',
            options: { label: flag("Whether the line's latest value is written at its right end.") }
        },
        ruler: {
            about: 'A measurement of the change in price, in percent, in bars and in time between two points.',
            anchors: 'The two ends of the measurement.',
            options: {}
        },
        callout: {
            about: 'A note in a box that points at a place on the chart.',
            anchors: 'The point the note is about, then the top left corner of its box.',
            options: { text: words }
        },
        textNote: {
            about: 'A note on the chart with no pointer.',
            anchors: 'One point: the top left corner of the text.',
            options: { text: words, size: oneOf(TEXT_NOTE_SIZES, 'The size of the letters.') }
        }
    };
}

/** The `$defs` name of a tool's drawing. */
const drawingName = (tool: DrawingTool): string => `${tool}Drawing`;

const PRICE_PANE = 'price';

/** Where a tool may draw, as `drawingToolAllowed` says. */
const paneOf = (tool: DrawingTool): JsonSchema =>
    drawingToolAllowed(tool, indicatorPane('any'))
        ? refTo('drawingPane', 'The pane it is on, and stays on.')
        : literal(PRICE_PANE, 'The pane it is on. This tool works on the main pane alone, named price.');

/** The address of a pane, as `indicatorPane` writes one. */
function anyPane(): JsonSchema {
    const prefix = indicatorPane('id').slice(0, -'id'.length);
    return anyOf('A pane of the chart.', [
        literal(PRICE_PANE, 'The main pane, with the price bars.'),
        {
            description: `A lower pane: ${prefix} and the id of the pane, such as ${prefix}rsi.`,
            type: 'string',
            pattern: `^${prefix}[\\s\\S]*\\S`,
            maxLength: prefix.length + MAX_ID_LENGTH,
            ...notProto(prefix)
        }
    ]);
}

const drawingId = (description: string): JsonSchema => ({ description, type: 'string', minLength: 1 });

function drawingOf<T extends DrawingTool>(tool: T, { about, anchors, options }: ToolSchema<T>, shared: SharedFields): JsonSchema {
    const { least, most } = drawingAnchorLimits(tool);
    return closed<DrawingOf<T>>(`${DRAWING_TOOL_NAMES[tool]}. ${about}`, {
        id: { ...drawingId('A name for the drawing that no other drawing of the chart has.'), maxLength: MAX_ID_LENGTH },
        tool: literal(tool, 'Which kind of drawing it is.'),
        pane: paneOf(tool),
        anchors: list(anchors, ref('drawingAnchor'), { minItems: least, maxItems: most }),
        style: refTo('drawingStyle', 'How it looks.'),
        options: closed<DrawingOptionsByTool[T]>('The settings of this kind of drawing. Every one is needed.', options),
        ...shared
    });
}

type SharedFields = FieldSchemas<Pick<DrawingOf<DrawingTool>, 'hidden' | 'intervalSeconds' | 'locked'>>;

/** The commands a `drawings` command carries. */
function commandSchemas(changes: JsonSchema): Readonly<Record<DrawingCommand['type'], JsonSchema>> {
    type Command<T extends DrawingCommand['type']> = Extract<DrawingCommand, { type: T }>;
    const id = drawingId('The id of the drawing. The chart must have it.');
    const place = 'from 0, the bottom, which is drawn first. At most the number of drawings on the chart';
    return {
        add: closed<Command<'add'>>('Adds a drawing.', {
            type: literal('add', 'Adds a drawing.'),
            drawing: refTo('drawing', 'The drawing to add.'),
            index: optional(wholeNumber(`Its place in drawing order, ${place}. On top when left out.`, { minimum: 0 }))
        }),
        update: closed<Command<'update'>>('Changes some fields of a drawing and keeps the rest.', {
            type: literal('update', 'Changes some fields of a drawing.'),
            id,
            changes
        }),
        remove: closed<Command<'remove'>>('Removes a drawing.', { type: literal('remove', 'Removes a drawing.'), id }),
        reorder: closed<Command<'reorder'>>('Moves a drawing in front of others or behind them.', {
            type: literal('reorder', 'Moves a drawing in drawing order.'),
            id,
            index: wholeNumber(`Its new place in drawing order, ${place} less one.`, { minimum: 0 })
        }),
        replaceAll: closed<Command<'replaceAll'>>('Replaces every drawing on the chart.', {
            type: literal('replaceAll', 'Replaces every drawing.'),
            drawings: list(
                'The drawings, the first at the bottom. Their ids must differ. An empty list removes every drawing.',
                ref('drawing')
            )
        })
    };
}

/** The `$defs` of `drawingCommand` and everything under it. Throws for a tool the document knows and `toolSchemas` does not. */
export function drawingDefinitions(): Record<string, JsonSchema> {
    const tools = toolSchemas();
    for (const tool of DRAWING_TOOLS) {
        if (!Object.hasOwn(tools, tool)) throw new Error(`The drawing tool ${tool} has no JSON Schema; describe it in toolSchemas`);
    }
    const style: FieldSchemas<DrawingStyle> = {
        color: refTo('drawingColor', 'The color of its lines, its fill and its labels.'),
        width: { description: 'The width of its lines in CSS pixels.', type: 'number', enum: [...DRAWING_WIDTHS] },
        dash: oneOf(DRAWING_DASHES, 'How its lines are drawn.'),
        fill: number('How strong its fill is, from 0 for none to 1 for solid. It has no effect on a tool without a fill.', {
            minimum: 0,
            maximum: 1
        })
    };
    const shared: SharedFields = {
        intervalSeconds: wholeNumber('The length of one bar of the chart it is drawn on, in seconds: 60 for one-minute bars.', {
            minimum: 1
        }),
        locked: flag('Whether it is kept from being moved or reshaped by hand.'),
        hidden: flag('Whether it is kept but not drawn.')
    };
    const anchorLimits = DRAWING_TOOLS.map(drawingAnchorLimits);
    const changes = closed<DrawingChanges>('The fields to change. Fields left out stay as they are, and none can be null.', {
        anchors: optional(
            list('All of its points, as many as its tool has, replacing those it had.', ref('drawingAnchor'), {
                minItems: Math.min(...anchorLimits.map(({ least }) => least)),
                maxItems: Math.max(...anchorLimits.map(({ most }) => most))
            })
        ),
        style: optional(changesOf('The parts of its look to change.', [style])),
        options: optional(
            changesOf(
                'The settings to change. They must be ones its tool has.',
                DRAWING_TOOLS.map((tool) => tools[tool].options as AnyFields)
            )
        ),
        intervalSeconds: optional(shared.intervalSeconds),
        locked: optional(shared.locked),
        hidden: optional(shared.hidden)
    });
    const commands = commandSchemas(changes);
    return {
        drawingCommand: anyOf(
            'One change to the drawings.',
            DRAWING_COMMAND_TYPES.map((type) => commands[type])
        ),
        drawing: anyOf(
            'A drawing on a pane of the chart. Its tool decides how many anchors it has and which options.',
            DRAWING_TOOLS.map((tool) => ref(drawingName(tool)))
        ),
        ...Object.fromEntries(DRAWING_TOOLS.map((tool) => [drawingName(tool), drawingOf(tool, tools[tool], shared)])),
        drawingPane: anyPane(),
        drawingAnchor: closed<DrawingAnchor>('A point of a drawing: a time and a price.', {
            time: wholeNumber('The time a bar opens, in whole Unix seconds (since 1970-01-01 UTC). It may lie past the last bar.'),
            price: number("A price on the main pane, or a value on the lower pane's own scale.")
        }),
        drawingStyle: closed<DrawingStyle>('How a drawing looks.', style),
        drawingColor: anyOf('A color. A named one is drawn in a shade that suits the theme of the chart.', [
            oneOf(DRAWING_COLOR_NAMES, 'A named color: neutral is a quiet gray and ink the color of text.'),
            { description: 'Six-digit hex, such as #3366FF, the same in every theme.', type: 'string', pattern: HEX_COLOR.source }
        ])
    };
}
