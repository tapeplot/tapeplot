import { deepFreeze } from './deepFreeze';
import { TEXT_NOTE_SIZES, type Drawing, type DrawingColorName, type DrawingDash, type DrawingTool } from './drawingDocument';
import type { DrawingChanges } from './drawingCommands';
import type { Gesture } from './drawingInteraction';

/*
 * What the drawing controls of every package offer and say, so that the web toolbar and a phone's native one have the same options
 * for a tool under the same names.
 */

/** An on-and-off option of a drawing. */
export interface DrawingSwitch {
    /** What the option is, which names its glyph. */
    glyph: 'extendLeft' | 'extendRight' | 'measure' | 'axisLabel' | 'midline' | 'text' | 'logSpacing';
    label: string;
    /** The words shown beside the glyph where they are shown, when `label` is too long for that. */
    short?: string;
    on: boolean;
    changes: DrawingChanges;
}

function flipSwitch(glyph: DrawingSwitch['glyph'], label: string, key: string, on: boolean): DrawingSwitch {
    return { glyph, label, on, changes: { options: { [key]: !on } } };
}

function fibSwitches(options: { extendRight: boolean; labels: boolean; spacing: 'price' | 'logPrice' }): DrawingSwitch[] {
    const log = options.spacing === 'logPrice';
    return [
        flipSwitch('extendRight', 'Extend right', 'extendRight', options.extendRight),
        flipSwitch('text', 'Level labels', 'labels', options.labels),
        {
            glyph: 'logSpacing',
            label: 'Levels in equal steps of log price',
            short: 'Log price steps',
            on: log,
            changes: { options: { spacing: log ? 'price' : 'logPrice' } }
        }
    ];
}

const SWITCH_BUILDERS: Record<DrawingTool, (drawing: Drawing) => DrawingSwitch[]> = {
    trendLine: (d) => {
        const opts = (d as Extract<Drawing, { tool: 'trendLine' }>).options;
        return [
            flipSwitch('extendLeft', 'Extend left', 'extendLeft', opts.extendLeft),
            flipSwitch('extendRight', 'Extend right', 'extendRight', opts.extendRight),
            flipSwitch('measure', 'Show the change', 'measure', opts.measure)
        ];
    },
    ray: (d) => [flipSwitch('measure', 'Show the change', 'measure', (d as Extract<Drawing, { tool: 'ray' }>).options.measure)],
    extendedLine: (d) => [
        flipSwitch('measure', 'Show the change', 'measure', (d as Extract<Drawing, { tool: 'extendedLine' }>).options.measure)
    ],
    arrow: (d) => [flipSwitch('measure', 'Show the change', 'measure', (d as Extract<Drawing, { tool: 'arrow' }>).options.measure)],
    horizontalLine: (d) => [
        flipSwitch('axisLabel', 'Price on the axis', 'axisLabel', (d as Extract<Drawing, { tool: 'horizontalLine' }>).options.axisLabel)
    ],
    horizontalRay: (d) => [
        flipSwitch('axisLabel', 'Price on the axis', 'axisLabel', (d as Extract<Drawing, { tool: 'horizontalRay' }>).options.axisLabel)
    ],
    verticalLine: (d) => [
        flipSwitch('axisLabel', 'Time on the axis', 'axisLabel', (d as Extract<Drawing, { tool: 'verticalLine' }>).options.axisLabel)
    ],
    zone: (d) => [flipSwitch('extendRight', 'Extend right', 'extendRight', (d as Extract<Drawing, { tool: 'zone' }>).options.extendRight)],
    parallelChannel: (d) => {
        const opts = (d as Extract<Drawing, { tool: 'parallelChannel' }>).options;
        return [
            flipSwitch('extendLeft', 'Extend left', 'extendLeft', opts.extendLeft),
            flipSwitch('extendRight', 'Extend right', 'extendRight', opts.extendRight),
            flipSwitch('midline', 'Midline', 'midline', opts.midline)
        ];
    },
    regressionChannel: (d) => {
        const opts = (d as Extract<Drawing, { tool: 'regressionChannel' }>).options;
        return [
            flipSwitch('extendLeft', 'Extend left', 'extendLeft', opts.extendLeft),
            flipSwitch('extendRight', 'Extend right', 'extendRight', opts.extendRight)
        ];
    },
    pitchfork: (d) => [
        flipSwitch('midline', 'Inner lines', 'innerLines', (d as Extract<Drawing, { tool: 'pitchfork' }>).options.innerLines)
    ],
    fibRetracement: (d) => fibSwitches((d as Extract<Drawing, { tool: 'fibRetracement' }>).options),
    fibExtension: (d) => fibSwitches((d as Extract<Drawing, { tool: 'fibExtension' }>).options),
    position: (d) => [flipSwitch('measure', 'Show the outcome', 'outcome', (d as Extract<Drawing, { tool: 'position' }>).options.outcome)],
    anchoredVwap: (d) => [flipSwitch('text', 'Value label', 'label', (d as Extract<Drawing, { tool: 'anchoredVwap' }>).options.label)],
    polyline: () => [],
    ellipse: () => [],
    ruler: () => [],
    callout: () => [],
    textNote: () => []
};

/** The on-and-off options of a drawing's tool. */
export function drawingSwitches(drawing: Drawing): DrawingSwitch[] {
    return SWITCH_BUILDERS[drawing.tool](drawing);
}

/** One of a few values an option can take, written on its button. */
export interface DrawingChoice {
    text: string;
    label: string;
    on: boolean;
    changes: DrawingChanges;
}

const SIZE_LETTERS: Readonly<Record<(typeof TEXT_NOTE_SIZES)[number], string>> = { small: 'S', medium: 'M', large: 'L' };

/** The option of a drawing's tool that takes one of a few values, with its name; null for a tool with none. */
export function drawingChoices(drawing: Drawing): { name: string; choices: DrawingChoice[] } | null {
    if (drawing.tool === 'textNote')
        return {
            name: 'Size',
            choices: TEXT_NOTE_SIZES.map((size) => ({
                text: SIZE_LETTERS[size],
                label: `Size: ${size}`,
                on: drawing.options.size === size,
                changes: { options: { size } }
            }))
        };
    if (drawing.tool === 'regressionChannel')
        return {
            name: 'Deviations',
            choices: [1, 2, 3].map((deviations) => ({
                text: `${deviations}σ`,
                label: `${deviations} standard deviation${deviations === 1 ? '' : 's'}`,
                on: drawing.options.deviations === deviations,
                changes: { options: { deviations } }
            }))
        };
    return null;
}

/** The drawings with a list of levels: a Fibonacci retracement and an extension. */
export type LeveledDrawing = Extract<Drawing, { tool: 'fibRetracement' | 'fibExtension' }>;

export const hasLevels = (drawing: Drawing): drawing is LeveledDrawing =>
    drawing.tool === 'fibRetracement' || drawing.tool === 'fibExtension';

/** The changes that show a level of a drawing, or hide it where it shows. */
export const levelToggled = (drawing: LeveledDrawing, index: number): DrawingChanges => ({
    options: { levels: drawing.options.levels.map((each, at) => (at === index ? { ...each, visible: !each.visible } : each)) }
});

/** The names of a line's dashes and of the named colors, as the controls write them. */
export const DRAWING_DASH_NAMES: Readonly<Record<DrawingDash, string>> = /* @__PURE__ */ deepFreeze({
    solid: 'Solid',
    dashed: 'Dashed',
    dotted: 'Dotted'
});
export const DRAWING_COLOR_LABELS: Readonly<Record<DrawingColorName, string>> = /* @__PURE__ */ deepFreeze({
    neutral: 'Pencil',
    ink: 'Ink',
    blue: 'Blue',
    violet: 'Violet',
    pink: 'Pink'
});

/** What to do for each point a tool takes, in order, in the words of touch: a drag places a tool's first two points. */
const PROMPTS: Readonly<Record<DrawingTool, readonly [string, ...string[]]>> = {
    trendLine: ['Drag to draw a trend line', 'Tap the other end'],
    ray: ['Drag to draw a ray', 'Tap a point it passes through'],
    extendedLine: ['Drag to draw an extended line', 'Tap a point it passes through'],
    horizontalLine: ['Tap where the line goes'],
    horizontalRay: ['Tap where the horizontal ray starts'],
    verticalLine: ['Tap where the line goes'],
    arrow: ['Drag to draw an arrow', 'Tap where it points'],
    polyline: ['Drag to draw a polyline', 'Tap the next point', 'Tap the next point, or the last one again to finish'],
    zone: ['Drag to draw a zone', 'Tap the opposite corner'],
    ellipse: ['Drag to draw an ellipse', 'Tap the opposite corner'],
    parallelChannel: ['Drag to draw a parallel channel', 'Tap the other end', 'Tap to set the width'],
    regressionChannel: ['Drag a regression channel across the bars to fit', 'Tap the last bar to fit'],
    pitchfork: ['Drag an Andrews pitchfork from its handle to one side', 'Tap one side', 'Tap the other side'],
    fibRetracement: ['Drag to draw a Fibonacci retracement', 'Tap the end of the move'],
    fibExtension: ['Drag a Fibonacci extension along the move', 'Tap the end of the move', 'Tap where the move pulled back to'],
    position: ['Drag a position from entry to target', 'Tap the target'],
    anchoredVwap: ['Tap where the anchored VWAP starts'],
    ruler: ['Drag the ruler to measure', 'Tap the other end'],
    callout: ['Drag a callout from what it names', 'Tap where the text goes'],
    textNote: ['Tap where the text note goes']
};

/** The instruction for a tool with `placed` points down. A polyline's last one stands for every point after. */
export function promptText(tool: DrawingTool, placed: number): string {
    const steps = PROMPTS[tool];
    const text = steps[tool === 'polyline' ? Math.min(placed, steps.length - 1) : placed];
    if (text === undefined) throw new Error(`The ${tool} tool has ${steps.length} points to place, and ${placed} are placed`);
    return text;
}

/** How many points of a tool are placed. While the press that placed one is still down, its drag may place the next, so that step is not over. */
export const placedPoints = (gesture: Gesture): number =>
    gesture.kind === 'placing' ? Math.max(0, gesture.points.length - (gesture.pressed ? 1 : 0)) : 0;
