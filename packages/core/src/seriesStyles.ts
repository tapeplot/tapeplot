import type {
    AreaGradient,
    AreaStyle,
    HistogramStyle,
    LastValueMarks,
    LevelLine,
    LineSeriesStyle,
    LineStyle,
    PaneBand,
    RangeStyle,
    SeriesPlacement
} from './viewport';

/**
 * Checks for the styles a host hands the viewport. They run when a style is set, so a frame never
 * meets a style it cannot draw. `what` names the thing being styled in the error message.
 */

const LEVEL_STYLES: readonly string[] = ['solid', 'dashed', 'dotted', 'longDashed'];
const TITLE_PLACEMENTS: readonly string[] = ['left', 'right', 'tag'];

function assertColor(what: string, field: string, color: string): void {
    if (typeof color !== 'string' || color.trim() === '')
        throw new Error(`${what} needs a color for ${field}, got ${JSON.stringify(color)}`);
}

function assertBase(what: string, base: number | undefined): void {
    if (base !== undefined && !Number.isFinite(base)) throw new Error(`${what} has a base of ${base}; it must be a finite number`);
}

function assertWidth(what: string, width: number): void {
    if (!(width > 0 && width < Infinity)) throw new Error(`${what} needs a positive, finite line width, got ${width}`);
}

function assertLineStyle(what: string, style: LineStyle): void {
    assertColor(what, 'its line', style.color);
    assertWidth(what, style.width);
    const { dash } = style;
    if (dash === undefined) return;
    if (!dash.every((length) => length >= 0 && length < Infinity) || !dash.some((length) => length > 0)) {
        throw new Error(`${what} has dash lengths [${dash.join(', ')}]; they must be finite, none below 0, and at least one above 0`);
    }
}

/**
 * Where a series is drawn: a band must lie within its pane, top above bottom, and a series measured from its own percent
 * base is drawn on the pane's percent axis, which a series on a hidden scale of its own in a band is not.
 */
function assertPlacement(what: string, placement: SeriesPlacement): void {
    const { name } = placement;
    if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) {
        throw new Error(`${what} has name ${JSON.stringify(name)}; a name is text with something other than spaces`);
    }
    const { percentBase } = placement;
    if (percentBase !== undefined && percentBase !== 'pane' && percentBase !== 'own') {
        throw new Error(`${what} has percentBase ${JSON.stringify(percentBase)}; use pane or own`);
    }
    if (percentBase === 'own' && placement.band !== undefined) {
        throw new Error(`${what} is drawn in a band on a hidden scale of its own, so it cannot be measured from its own percent base`);
    }
    assertBand(what, placement.band);
    const { overSceneBands } = placement;
    if (overSceneBands !== undefined && typeof overSceneBands !== 'boolean') {
        throw new Error(`${what} has overSceneBands ${JSON.stringify(overSceneBands)}; use true or false`);
    }
}

/** A band must lie within its pane, top above bottom. */
function assertBand(what: string, band: PaneBand | undefined): void {
    if (band === undefined) return;
    const { top, bottom } = band;
    if (!(top >= 0 && bottom <= 1 && bottom > top)) {
        throw new Error(
            `${what} is drawn in a band from ${top} to ${bottom}; it needs 0 ≤ top < bottom ≤ 1, as fractions of the pane from its top`
        );
    }
}

function assertLastValue(what: string, marks: LastValueMarks | undefined): void {
    if (marks === undefined) return;
    for (const field of ['tag', 'line'] as const) {
        const value = marks[field];
        if (value !== undefined && typeof value !== 'boolean')
            throw new Error(`${what}: lastValue.${field} must be true or false, got ${String(value)}`);
    }
    if (marks.title !== undefined) {
        if (typeof marks.title !== 'string') throw new Error(`${what}: lastValue.title must be a string, got ${typeof marks.title}`);
        if (!marks.tag) throw new Error(`${what} has a last-value title but no tag; the title is shown with the tag, so set lastValue.tag`);
    }
}

export function assertLineSeriesStyle(what: string, style: LineSeriesStyle): void {
    assertLineStyle(what, style);
    assertPlacement(what, style);
    assertLastValue(what, style.lastValue);
    if (style.gaps !== undefined && style.gaps !== 'break' && style.gaps !== 'join') {
        throw new Error(`${what} treats gaps as ${JSON.stringify(style.gaps)}; use break or join`);
    }
    const dot = style.crosshairDot;
    if (dot !== undefined && !(dot.radius > 0 && dot.radius < Infinity)) {
        throw new Error(`${what} needs a positive, finite crosshair dot radius, got ${dot.radius}`);
    }
}

function assertFill(what: string, field: string, fill: string | AreaGradient): void {
    if (typeof fill === 'string') {
        assertColor(what, field, fill);
        return;
    }
    if (typeof fill !== 'object' || fill === null) throw new Error(`${what} needs a color or a gradient for ${field}, got ${String(fill)}`);
    assertColor(what, `the top of ${field}`, fill.top);
    assertColor(what, `the bottom of ${field}`, fill.bottom);
}

export function assertAreaStyle(what: string, style: AreaStyle): void {
    assertLineSeriesStyle(what, style);
    assertFill(what, 'its fill', style.fill);
    assertBase(what, style.base);
    const below = style.belowBase;
    if (below === undefined) return;
    if (style.base === undefined) throw new Error(`${what} has colors below its base but no base; set base as well`);
    assertColor(what, 'its line below the base', below.color);
    assertFill(what, 'its fill below the base', below.fill);
}

export function assertHistogramStyle(what: string, style: HistogramStyle): void {
    const { colors } = style;
    switch (colors.by) {
        case 'single':
            assertColor(what, 'its columns', colors.color);
            break;
        case 'sign':
            assertColor(what, 'columns above the base', colors.above);
            assertColor(what, 'columns below the base', colors.below);
            break;
        case 'barDirection':
            assertColor(what, 'columns of rising bars', colors.up);
            assertColor(what, 'columns of falling bars', colors.down);
            if (colors.flat !== undefined && colors.flat !== 'up' && colors.flat !== 'down') {
                throw new Error(`${what} colors a flat bar's column as ${JSON.stringify(colors.flat)}; use up or down`);
            }
            break;
        default:
            throw new Error(
                `${what} colors its columns by ${JSON.stringify((colors as { by: unknown }).by)}; use single, sign or barDirection`
            );
    }
    assertBase(what, style.base);
    assertPlacement(what, style);
    assertLastValue(what, style.lastValue);
}

export function assertRangeStyle(what: string, style: RangeStyle): void {
    assertColor(what, 'its fill', style.fill);
    if (style.fillBelow !== undefined) assertColor(what, 'its fill below', style.fillBelow);
    if (style.firstLine) assertLineStyle(`${what}'s first line`, style.firstLine);
    if (style.secondLine) assertLineStyle(`${what}'s second line`, style.secondLine);
    assertPlacement(what, style);
}

function assertLevelTitle(what: string, level: LevelLine): void {
    if (level.title !== undefined && typeof level.title !== 'string')
        throw new Error(`${what} has a title of type ${typeof level.title}; it must be a string`);
    const placement = level.titlePlacement;
    if (placement !== undefined && !TITLE_PLACEMENTS.includes(placement)) {
        throw new Error(`${what} places its title at ${JSON.stringify(placement)}; use left, right or tag`);
    }
    if (placement === 'tag' && level.axisLabel !== true) {
        throw new Error(`${what} sets its title with its price but shows no price; set axisLabel, or place the title at the left or right`);
    }
    if (level.titleSide !== undefined && level.titleSide !== 'above' && level.titleSide !== 'below') {
        throw new Error(`${what} has its title on side ${JSON.stringify(level.titleSide)}; use above or below`);
    }
}

function assertLevelSpan(what: string, level: LevelLine): void {
    for (const field of ['from', 'to'] as const) {
        const time = level[field];
        if (time !== undefined && !Number.isFinite(time)) throw new Error(`${what} has ${field} ${time}; it must be a finite time`);
    }
    if (level.from !== undefined && level.to !== undefined && level.to < level.from) {
        throw new Error(`${what} runs from ${level.from} to ${level.to}; it must end at or after its start`);
    }
}

export function assertLevelLine(what: string, level: LevelLine): void {
    if (!Number.isFinite(level.price)) throw new Error(`${what} has a price of ${level.price}; it must be a finite number`);
    assertColor(what, 'its line', level.color);
    if (!LEVEL_STYLES.includes(level.style)) {
        throw new Error(`${what} has style ${JSON.stringify(level.style)}; use solid, dashed, dotted or longDashed`);
    }
    if (level.width !== undefined) assertWidth(what, level.width);
    assertLevelTitle(what, level);
    if (level.autoFit !== undefined && typeof level.autoFit !== 'boolean')
        throw new Error(`${what}: autoFit must be true or false, got ${String(level.autoFit)}`);
    if (level.id !== undefined && typeof level.id !== 'string')
        throw new Error(`${what} has an id of type ${typeof level.id}; it must be a string`);
    assertLevelSpan(what, level);
}
