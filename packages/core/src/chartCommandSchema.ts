import { BAR_STYLES } from './behavior';
import {
    BATCHED_COMMAND_TYPES,
    CHART_COMMAND_TYPES,
    type BatchCommand,
    type ChartAction,
    type ChartCommand,
    type ChartCommandType,
    type DrawingsCommand,
    type StudyPlace
} from './chartCommands';
import {
    CHART_COLOR_NAMES,
    CHART_LAYOUT_LIMITS,
    DASHES,
    FLAT_BARS,
    GAP_MODES,
    MAX_DECIMALS,
    MAX_LINE_WIDTH,
    MAX_PANE_SIZE,
    MAX_PARAMS_DEPTH,
    MAX_PRICE,
    PERCENT_BASES,
    PRICE_SCALE_MODES,
    SERIES_KINDS,
    TITLE_PLACEMENTS,
    TITLE_SIDES,
    type ChartFill,
    type ChartLayout,
    type ChartPaint,
    type ChartPane,
    type ChartPaneFormat,
    type ChartPaneScale,
    type ChartPaneSize,
    type ChartStroke,
    type Study,
    type StudyArea,
    type StudyColumnColors,
    type StudyLevel,
    type StudyLineBase,
    type StudySeries,
    type StudySeriesBase
} from './chartLayout';
import type { ChartTimeView } from './chartState';
import { DRAWING_TOOLS, HEX_COLOR } from './drawingDocument';
import { drawingDefinitions } from './drawingSchema';
import {
    anyOf,
    changesOf,
    closed,
    definitionsOf,
    flag,
    list,
    literal,
    needsTrue,
    notProto,
    number,
    oneOf,
    optional,
    ref,
    refTo,
    text,
    wholeNumber,
    withoutRules,
    type AnyFields,
    type FieldSchemas,
    type JsonSchema
} from './jsonSchema';
import type { ScalePadding } from './priceScale';
import type { LastValueMarks, PaneBand, PriceRange } from './viewport';

/**
 * The JSON Schema of every chart command and action, made from what the parsers are made from: the types they return, the
 * lists of names they accept and the limits they keep. `chartCommandSchema.test.ts` holds the two to the same verdict.
 */

const id = (description: string): JsonSchema => ({ ...text(description, CHART_LAYOUT_LIMITS.idLength), ...notProto() });
const title = (description: string): JsonSchema => text(description, CHART_LAYOUT_LIMITS.textLength);
const price = (description: string): JsonSchema => number(description, { minimum: -MAX_PRICE, maximum: MAX_PRICE });
const fraction = (description: string): JsonSchema => number(description, { minimum: 0, maximum: 1 });
const width = (description: string): JsonSchema => number(description, { exclusiveMinimum: 0, maximum: MAX_LINE_WIDTH });
const paneSize = (description: string): JsonSchema => number(description, { exclusiveMinimum: 0, maximum: MAX_PANE_SIZE });
const decimals = (description: string): JsonSchema => wholeNumber(description, { minimum: 0, maximum: MAX_DECIMALS });
const place = (description: string): JsonSchema => wholeNumber(description, { minimum: 0 });
const paint = (description: string): JsonSchema => refTo('paint', description);
const output = (): JsonSchema => id('Which of the values worked out for the study it draws, by name.');
const UNIX_SECONDS = 'in Unix seconds (since 1970-01-01 UTC)';

/** The variant of a union whose field `K` is `V`. */
type Variant<T, K extends keyof T, V extends T[K]> = Extract<T, { readonly [P in K]: V }>;

const strokeFields = (): FieldSchemas<ChartStroke> => ({
    color: refTo('color', 'The color of the line.'),
    width: width('The width of the line in CSS pixels.'),
    dash: optional(oneOf(DASHES, 'The dash of the line. Solid when left out.'))
});

const seriesFields = (): FieldSchemas<StudySeriesBase> => ({
    id: id('A name for the series that no other series of the study has.'),
    name: optional(title('What the description for screen readers calls the series, such as Signal.')),
    described: optional(flag('False leaves the series out of the description for screen readers. True when left out.')),
    band: optional(refTo('band', 'Draws the series in part of the pane, on a hidden scale of its own, as volume under the prices.')),
    overSceneBands: optional(flag('Draws the series over the bands the app shades the pane with. False when left out.'))
});

const lineFields = (): FieldSchemas<StudyLineBase> => ({
    ...seriesFields(),
    output: output(),
    ...strokeFields(),
    gaps: optional(
        oneOf(GAP_MODES, 'What the line does at missing values: break, which is the default, leaves a hole and join draws across.')
    ),
    lastValue: optional(refTo('lastValue', 'What marks its last value.')),
    crosshairDot: optional(
        closed<NonNullable<StudyLineBase['crosshairDot']>>("A dot on the line at the crosshair's bar.", {
            radius: width('The radius of the dot in CSS pixels.')
        })
    ),
    percentBase: optional(
        oneOf(
            PERCENT_BASES,
            'On a pane whose scale is percent, own starts this series at 0% at its own first value in view, to compare instruments. Cannot be set with band.'
        )
    )
});

/** `percentBase` is refused on a series with a `band`. */
const lineRules = (): JsonSchema => ({ not: { required: ['percentBase', 'band'] } });

function seriesVariants(): { readonly [K in StudySeries['kind']]: FieldSchemas<Variant<StudySeries, 'kind', K>> } {
    return {
        line: { kind: literal('line', 'A line through one output.'), ...lineFields() },
        area: {
            kind: literal('area', 'A line with the space under it filled.'),
            ...lineFields(),
            fill: refTo('fill', 'The fill between the line and the base.'),
            base: optional(price('The value the fill reaches to. The bottom of the pane when left out.')),
            belowBase: optional(
                closed<NonNullable<StudyArea['belowBase']>>('How it looks where its values are below base. Needs base.', {
                    color: refTo('color', 'The color of the line there.'),
                    fill: refTo('fill', 'The fill there.')
                })
            )
        },
        histogram: {
            kind: literal('histogram', 'Columns from a base to one output.'),
            ...seriesFields(),
            output: output(),
            colors: refTo('columnColors', 'How the columns are colored.'),
            base: optional(price('The value the columns start from. 0 when left out.')),
            lastValue: optional(refTo('lastValue', 'What marks its last value.'))
        },
        range: {
            kind: literal('range', 'The space between two outputs, as between the bands of a channel.'),
            ...seriesFields(),
            outputs: list('The two outputs it lies between, by name.', id('The name of an output.'), { minItems: 2, maxItems: 2 }),
            fill: paint('The fill where the first output is at or above the second.'),
            fillBelow: optional(paint('The fill where the first output is below the second. The same as fill when left out.')),
            firstLine: optional(refTo('stroke', 'Draws the first output as a line too.')),
            secondLine: optional(refTo('stroke', 'Draws the second output as a line too.'))
        }
    };
}

const studyFields = (): FieldSchemas<Study> => ({
    id: id('A name for the study that no other study of the chart has. Commands name the study by it.'),
    name: title('What a legend calls the study, such as SMA 20.'),
    source: id("Which indicator it is, in the app's own words. The chart works out no indicators, so only names the app knows are of use."),
    params: {
        description: `The settings of the indicator, in the app's own words, such as {"length": 20}. At most ${CHART_LAYOUT_LIMITS.paramsLength} characters as JSON and nested at most ${MAX_PARAMS_DEPTH} deep.`,
        type: 'object',
        additionalProperties: true,
        propertyNames: notProto()
    },
    hidden: flag('Whether it is kept but not drawn.'),
    series: list('What it draws, the first at the bottom. Their ids must differ.', ref('series'), {
        maxItems: CHART_LAYOUT_LIMITS.series
    }),
    levels: list('Its fixed horizontal lines, such as the 30 and 70 of an RSI. Their ids must differ.', ref('level'), {
        maxItems: CHART_LAYOUT_LIMITS.levels
    })
});

const scaleFields = (): FieldSchemas<ChartPaneScale> => ({
    mode: oneOf(
        PRICE_SCALE_MODES,
        'How values are spaced: linear evenly, log by ratio, percent as the change from the first value in view.'
    ),
    range: anyOf('The values the pane shows.', [literal('auto', 'Fits what is in view.'), ref('priceRange')]),
    decimals: optional(decimals("The fewest decimal places its labels show. The chart's own number when left out.")),
    format: optional(refTo('format', 'How its values are written, when plain decimals are not enough.')),
    padding: optional(
        closed<ScalePadding>('The empty space around the values in view. The two must add up to less than 1. 0.1 each when left out.', {
            above: fraction('The space above the highest value, as a fraction of the height of the pane.'),
            below: fraction('The space below the lowest value, as a fraction of the height of the pane.')
        })
    ),
    floor: optional(price('The lowest value that can occur, usually 0. The axis has no labels below it.')),
    fitScene: optional(flag("Whether the range auto also fits what the app draws over the pane's bars. True when left out."))
});

function timeVariants(): { readonly [K in ChartTimeView['kind']]: JsonSchema } {
    return {
        all: closed<Variant<ChartTimeView, 'kind', 'all'>>('Every bar.', { kind: literal('all', 'Shows every bar.') }),
        latest: closed<Variant<ChartTimeView, 'kind', 'latest'>>('The newest bars, following new ones as they come.', {
            kind: literal('latest', 'Shows the newest bars.'),
            bars: optional(number('How many bars to show. As many as are in view now when left out.', { exclusiveMinimum: 0 }))
        }),
        range: closed<Variant<ChartTimeView, 'kind', 'range'>>('From one time to another. Either may lie outside the data.', {
            kind: literal('range', 'Shows a stretch of time.'),
            from: number(`The start, ${UNIX_SECONDS}.`),
            to: number(`The end, ${UNIX_SECONDS}. Must be after from.`)
        })
    };
}

function columnColorVariants(): { readonly [K in StudyColumnColors['by']]: JsonSchema } {
    return {
        single: closed<Variant<StudyColumnColors, 'by', 'single'>>('One color for every column.', {
            by: literal('single', 'One color.'),
            color: paint('The color of the columns.')
        }),
        sign: closed<Variant<StudyColumnColors, 'by', 'sign'>>('A color above the base and another below it, as for a MACD.', {
            by: literal('sign', 'By the side of the base a column is on.'),
            above: paint('The color of columns at or above the base.'),
            below: paint('The color of columns below the base.')
        }),
        barDirection: closed<Variant<StudyColumnColors, 'by', 'barDirection'>>(
            'The direction of the price bar at the same time, as for volume.',
            {
                by: literal('barDirection', 'By the direction of the price bar.'),
                up: paint('The color under a bar that closed above its open.'),
                down: paint('The color under a bar that closed below its open.'),
                flat: optional(oneOf(FLAT_BARS, 'Which of the two a bar that closed at its open takes.'))
            }
        )
    };
}

function formatVariants(): { readonly [K in ChartPaneFormat['kind']]: JsonSchema } {
    return {
        compact: closed<Variant<ChartPaneFormat, 'kind', 'compact'>>('Abbreviated, such as 1.2K.', {
            kind: literal('compact', 'Abbreviates large values.'),
            decimals: optional(decimals('How many decimal places it shows.'))
        }),
        percent: closed<Variant<ChartPaneFormat, 'kind', 'percent'>>('With a percent sign. The values are percentages already.', {
            kind: literal('percent', 'Adds a percent sign.'),
            decimals: decimals('How many decimal places it shows.')
        })
    };
}

/** The `$defs` of a layout, a view and everything else a command carries but drawings. */
function layoutDefinitions(): Record<string, JsonSchema> {
    const series = seriesVariants();
    const kinds: Readonly<Record<StudySeries['kind'], JsonSchema>> = {
        line: closed<Variant<StudySeries, 'kind', 'line'>>('A line through one output of the study.', series.line, lineRules()),
        area: closed<Variant<StudySeries, 'kind', 'area'>>(
            'A line through one output of the study, with the space between it and a base filled.',
            series.area,
            { ...lineRules(), dependentRequired: { belowBase: ['base'] } }
        ),
        histogram: closed<Variant<StudySeries, 'kind', 'histogram'>>('Columns that show one output of the study.', series.histogram),
        range: closed<Variant<StudySeries, 'kind', 'range'>>('A fill between two outputs of the study.', series.range)
    };
    return {
        layout: closed<ChartLayout>('Everything the chart shows but its data, its drawings and where it is looking.', {
            version: literal(1, 'The version of the format.'),
            panes: list(
                `The panes from top to bottom. The first is the main pane, with the price bars. No two panes may have the same id, and no two studies, and all of them together hold at most ${CHART_LAYOUT_LIMITS.studies} studies.`,
                ref('pane'),
                { minItems: 1, maxItems: CHART_LAYOUT_LIMITS.panes }
            ),
            barStyle: optional(oneOf(BAR_STYLES, 'How the price bars are drawn. candles when left out.'))
        }),
        pane: closed<ChartPane>('A pane: a strip of the chart with a price scale of its own.', {
            ...newPaneFields(),
            studies: list('Its studies, the first at the bottom. Their ids must differ.', ref('study'), {
                maxItems: CHART_LAYOUT_LIMITS.studies
            })
        }),
        newPane: closed<Omit<ChartPane, 'studies'>>('A pane to make for one study.', newPaneFields()),
        paneSize: anyOf('The height of a pane: a weight or a height, not both.', [
            closed<Extract<ChartPaneSize, { weight: number }>>('A share of the chart.', {
                weight: paneSize('Its share of the height the panes with a fixed height leave, beside the weights of the others.')
            }),
            closed<Extract<ChartPaneSize, { height: number }>>('A fixed height.', { height: paneSize('Its height in CSS pixels.') })
        ]),
        paneScale: closed<ChartPaneScale>('The price scale of a pane.', scaleFields()),
        paneScaleChanges: changesOf('The fields of the price scale to change. Fields left out stay as they are.', [scaleFields()]),
        format: anyOf('How values are written on the price scale.', Object.values(formatVariants())),
        timeView: anyOf('What stretch of time the chart shows.', Object.values(timeVariants())),
        priceRange: closed<PriceRange>('A fixed range of values.', {
            min: price('The value at the bottom.'),
            max: price('The value at the top. Must be above min.')
        }),
        study: closed<Study>(
            'An indicator or anything else added to a pane: the values it stands for and how they are drawn.',
            studyFields()
        ),
        studyChanges: changesOf(
            'The fields to change. Fields left out stay as they are. params, series and levels are each replaced whole.',
            [studyFields()],
            ['id']
        ),
        series: anyOf(
            'One thing a study draws.',
            SERIES_KINDS.map((kind) => kinds[kind])
        ),
        seriesChanges: changesOf(
            'The fields to change. They must be ones the kind of series has. Fields left out stay as they are.',
            SERIES_KINDS.map((kind) => series[kind] as AnyFields),
            ['id', 'kind']
        ),
        level: closed<StudyLevel>(
            'A horizontal line at one value.',
            {
                id: id('A name for the level that no other level of the study has.'),
                value: price('Where the line is, as a value on the scale of the pane.'),
                color: refTo('color', 'The color of the line.'),
                style: oneOf(DASHES, 'The dash of the line.'),
                opacity: optional(fraction('The opacity of the line, from 0 to 1. 1 when left out.')),
                width: optional(width('The width of the line in CSS pixels. As thin as the screen can draw when left out.')),
                title: optional(title('A short name written beside the line.')),
                titlePlacement: optional(
                    oneOf(
                        TITLE_PLACEMENTS,
                        'Where the title is: at the left end, which is the default, at the right end, or tag for the right end with the value after it. tag needs axisLabel to be true.'
                    )
                ),
                titleSide: optional(oneOf(TITLE_SIDES, 'Which side of the line the title is on. above when left out.')),
                axisLabel: optional(flag('Whether the value is shown on the price axis. False when left out.')),
                autoFit: optional(flag('Whether the range auto makes room for the line. False when left out.'))
            },
            needsTrue('titlePlacement', 'axisLabel', 'tag')
        ),
        band: closed<PaneBand>('Part of the height of a pane. 0 is the top edge of the pane and 1 its bottom edge.', {
            top: fraction('The top of the band.'),
            bottom: fraction('The bottom of the band. Must be more than top.')
        }),
        lastValue: closed<LastValueMarks>(
            'Marks for the last value of a series.',
            {
                tag: optional(flag('Whether the value is shown in a tag on the price axis. False when left out.')),
                line: optional(flag('Whether a dotted line crosses the pane at the value. False when left out.')),
                title: optional(title('A short name beside the tag. Needs tag to be true.'))
            },
            needsTrue('title', 'tag')
        ),
        columnColors: anyOf('How the columns of a histogram are colored.', Object.values(columnColorVariants())),
        fill: anyOf('One color, or a gradient from top to bottom.', [
            ref('paint'),
            closed<Exclude<ChartFill, ChartPaint>>('A vertical gradient.', {
                top: paint('The color at the top.'),
                bottom: paint('The color at the bottom.')
            })
        ]),
        paint: closed<ChartPaint>('A color and how strong it is.', {
            color: refTo('color', 'The color.'),
            opacity: fraction('From 0 for clear to 1 for solid.')
        }),
        stroke: closed<ChartStroke>('How a line is drawn.', strokeFields()),
        color: anyOf('A color. A named one is drawn in the shade the theme of the chart gives it.', [
            oneOf(
                CHART_COLOR_NAMES,
                'A named color. ink is the color of text, neutral a quiet gray, up and down the colors of the bars, pos and neg those of gain and loss.'
            ),
            { description: 'Six-digit hex, such as #3366FF, the same in every theme.', type: 'string', pattern: HEX_COLOR.source }
        ])
    };
}

const newPaneFields = (): FieldSchemas<Omit<ChartPane, 'studies'>> => ({
    id: id('A name for the pane that no other pane of the chart has. Commands and drawings name the pane by it.'),
    size: refTo('paneSize', 'Its height.'),
    scale: refTo('paneScale', 'Its price scale.')
});

const inPane = (): FieldSchemas<Placed<'pane'>> => ({
    pane: id('The id of the pane.'),
    index: optional(place('Its place among the studies of the pane, from 0, the bottom. On top when left out.'))
});

const inNewPane = (): FieldSchemas<Placed<'newPane'>> => ({
    newPane: refTo('newPane', 'The pane to make. It starts with this study alone.'),
    paneIndex: optional(place('The place of the new pane from the top, where 1 is just under the main pane. At the bottom when left out.'))
});

/** Where a study goes, in one of its two forms, without the fields of the other. */
type Placed<K extends 'newPane' | 'pane'> = K extends 'pane'
    ? Pick<Extract<StudyPlace, { readonly pane: string }>, 'index' | 'pane'>
    : Pick<Exclude<StudyPlace, { readonly pane: string }>, 'newPane' | 'paneIndex'>;

type Command<T extends ChartCommandType> = Variant<ChartAction | ChartCommand, 'type', T>;

/** One schema for each type of command and action, naming the definitions it needs. `batched` are the types a batch may hold. */
function commandSchemas(batched: readonly ChartCommandType[]): Readonly<Record<ChartCommandType, JsonSchema>> {
    const type = <T extends ChartCommandType>(name: T): JsonSchema => literal(name, 'Names the command.');
    const pane = id('The id of the pane. The chart must have it.');
    const study = id('The id of the study. The chart must have it.');
    const added: FieldSchemas<Pick<Command<'addStudy'>, 'study' | 'type'>> = {
        type: type('addStudy'),
        study: refTo('study', 'The study to add.')
    };
    const moved: FieldSchemas<Pick<Command<'moveStudy'>, 'id' | 'type'>> = { type: type('moveStudy'), id: study };
    return {
        setBarStyle: closed<Command<'setBarStyle'>>('Changes how the price bars are drawn.', {
            type: type('setBarStyle'),
            style: oneOf(
                BAR_STYLES,
                'Filled candles, candles that are hollow when they close above their open, or open-high-low-close bars.'
            )
        }),
        addPane: closed<Command<'addPane'>>('Adds a pane under the main pane.', {
            type: type('addPane'),
            pane: refTo('pane', 'The pane to add.'),
            index: optional(place('Its place from the top, where 1 is just under the main pane. At the bottom when left out.'))
        }),
        updatePane: closed<Command<'updatePane'>>('Changes the height or the price scale of a pane.', {
            type: type('updatePane'),
            id: pane,
            changes: closed<Command<'updatePane'>['changes']>('What to change. Fields left out stay as they are.', {
                size: optional(refTo('paneSize', 'Its new height.')),
                scale: optional(refTo('paneScaleChanges', 'What to change of its price scale.'))
            })
        }),
        movePane: closed<Command<'movePane'>>('Moves a pane up or down. The main pane stays at the top.', {
            type: type('movePane'),
            id: pane,
            index: place('Its new place from the top, where 1 is just under the main pane.')
        }),
        removePane: closed<Command<'removePane'>>('Removes a pane and its studies. The main pane cannot be removed.', {
            type: type('removePane'),
            id: pane
        }),
        addStudy: anyOf('Adds a study, to a pane the chart has or in a new one.', [
            closed<Pick<Command<'addStudy'>, 'study' | 'type'> & Placed<'pane'>>('Adds a study to a pane the chart has.', {
                ...added,
                ...inPane()
            }),
            closed<Pick<Command<'addStudy'>, 'study' | 'type'> & Placed<'newPane'>>('Adds a study in a new pane.', {
                ...added,
                ...inNewPane()
            })
        ]),
        updateStudy: closed<Command<'updateStudy'>>('Changes some fields of a study.', {
            type: type('updateStudy'),
            id: study,
            changes: refTo('studyChanges', 'What to change.')
        }),
        updateSeries: closed<Command<'updateSeries'>>('Changes some fields of one series of a study.', {
            type: type('updateSeries'),
            study,
            id: id('The id of the series. The study must have it.'),
            changes: refTo('seriesChanges', 'What to change.')
        }),
        moveStudy: anyOf('Moves a study, to a pane the chart has or to a new one. A pane under the main one goes when this empties it.', [
            closed<Pick<Command<'moveStudy'>, 'id' | 'type'> & Placed<'pane'>>('Moves a study within its pane or to another.', {
                ...moved,
                ...inPane()
            }),
            closed<Pick<Command<'moveStudy'>, 'id' | 'type'> & Placed<'newPane'>>('Moves a study to a new pane.', {
                ...moved,
                ...inNewPane()
            })
        ]),
        removeStudy: closed<Command<'removeStudy'>>('Removes a study. A pane under the main one goes when this empties it.', {
            type: type('removeStudy'),
            id: study
        }),
        replaceLayout: closed<Command<'replaceLayout'>>('Replaces every pane and study and the bar style, as opening a template does.', {
            type: type('replaceLayout'),
            layout: refTo('layout', 'What replaces them.')
        }),
        drawings: closed<DrawingsCommand>('Makes one change to the drawings on the chart: lines, zones, levels and notes.', {
            type: type('drawings'),
            command: refTo('drawingCommand', 'The change.')
        }),
        batch: closed<BatchCommand>('Makes several changes as one step of undo. When one cannot be made, none is.', {
            type: type('batch'),
            commands: list('The changes, made in order.', anyOf('One change.', batched.map(ref)), {
                maxItems: CHART_LAYOUT_LIMITS.batch
            })
        }),
        undo: closed<Command<'undo'>>('Takes back the last change to the layout or the drawings.', { type: type('undo') }),
        redo: closed<Command<'redo'>>('Makes the change last taken back again.', { type: type('redo') }),
        setView: closed<Command<'setView'>>('Moves the chart to a stretch of time, sets the price ranges of panes, or both.', {
            type: type('setView'),
            time: optional(refTo('timeView', 'The stretch of time to show. It stays as it is when left out.')),
            priceRanges: optional({
                description:
                    'The price ranges to hold panes at, by the id of the pane. They replace every range set before, and a pane not named goes back to the range of its scale. They stay as they are when left out.',
                type: 'object',
                additionalProperties: ref('priceRange'),
                propertyNames: notProto()
            })
        }),
        selectDrawing: closed<Command<'selectDrawing'>>('Selects a drawing, or none.', {
            type: type('selectDrawing'),
            id: orNull('The id of the drawing, or null to select none.', id('The id of the drawing.'))
        }),
        armTool: closed<Command<'armTool'>>('Arms a drawing tool, so that the next clicks on the chart draw with it.', {
            type: type('armTool'),
            tool: orNull('The tool, or null for the pointer.', oneOf(DRAWING_TOOLS, 'The tool.'))
        }),
        showCrosshair: closed<Command<'showCrosshair'>>('Shows a crosshair at a time, or takes it away.', {
            type: type('showCrosshair'),
            time: orNull('The time, or null to take the crosshair away.', number(`The time, ${UNIX_SECONDS}.`))
        })
    };
}

const orNull = (description: string, schema: JsonSchema): JsonSchema => anyOf(description, [schema, { type: 'null' }]);

/** The schema of a list of command types with the definitions they need, or an error for a list nothing can be made of. */
function schemaOf(types: readonly ChartCommandType[], wrap: (command: JsonSchema) => JsonSchema): JsonSchema {
    const unknown = types.find((type) => !CHART_COMMAND_TYPES.includes(type));
    if (unknown !== undefined) throw new Error(`There is no chart command "${unknown}"; the types are ${CHART_COMMAND_TYPES.join(', ')}`);
    const chosen = CHART_COMMAND_TYPES.filter((type) => types.includes(type));
    if (chosen.length === 0) throw new Error('A schema needs at least one type of command');
    const batched = chosen.filter((type) => BATCHED_COMMAND_TYPES.includes(type));
    if (chosen.includes('batch') && batched.length === 0) throw new Error('A batch needs another type of command to hold');
    const command = anyOf('One command or action for the chart.', chosen.map(ref));
    const $defs = definitionsOf(command, { ...commandSchemas(batched), ...layoutDefinitions(), ...drawingDefinitions() });
    // Copied, since definitions share parts: whoever is given a schema may change one place in it and no other.
    return JSON.parse(JSON.stringify({ ...wrap(command), $defs })) as JsonSchema;
}

/**
 * The JSON Schema (draft 2020-12) of the commands and actions `parseChartCommand` reads and `ChartEditor.dispatch` takes,
 * with a description of every field. Give `types` to describe only some of them; a batch then holds only those too. What
 * the schema refuses, the chart refuses. The chart also keeps a few rules no schema can say (docs/editor.md lists them), so
 * parse what you receive as well. Each call makes a new object, which is yours to change. Throws for a list of types that
 * is empty, names one there is not, or has `batch` and nothing for it to hold.
 */
export function chartCommandSchema(types: readonly ChartCommandType[] = CHART_COMMAND_TYPES): JsonSchema {
    return schemaOf(types, (command) => ({ $schema: 'https://json-schema.org/draft/2020-12/schema', title: 'Chart command', ...command }));
}

/** An object that holds one command in its field `command`; see `chartCommandToolSchema`. */
export type ChartCommandToolSchema = JsonSchema & { type: 'object'; properties: { command: JsonSchema }; required: string[] };

/**
 * `chartCommandSchema` in the shape definitions of tools for language models take: an object at the top, with the command
 * in its one field, `command`. It uses only the common keywords, so the rules that tie one field to another are in the
 * descriptions alone. Give the `command` of what the model answers to `ChartEditor.dispatch`, and the message of a
 * `ChartStateError` back to the model. `types` and what it throws are as for `chartCommandSchema`.
 */
export function chartCommandToolSchema(types: readonly ChartCommandType[] = CHART_COMMAND_TYPES): ChartCommandToolSchema {
    const { $defs = {}, ...command } = schemaOf(types, withoutRules);
    return {
        type: 'object',
        properties: { command },
        required: ['command'],
        additionalProperties: false,
        $defs: Object.fromEntries(Object.entries($defs).map(([name, schema]) => [name, withoutRules(schema)]))
    };
}
