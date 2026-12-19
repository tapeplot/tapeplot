import { drawingsInPane } from '../drawings/drawDrawings';
import type { DrawContext } from '../scene/renderScene';
import { CHROME, inkOn } from '../theme/tokens';
import type { Frame, FramePane } from './frame';
import { spreadTags } from './tagLayout';

export const AXIS_FONT_SIZE = 11;
export const TAG_HEIGHT = CHROME.chipHeight;

/**
 * What a tag on the price axis is: the last price (a tag filled in the bar's color whose notched end points at its
 * line), a series' last value (an outline chip in the series' color with a dot), a level's price (a quiet outline
 * chip in the level's color), a horizontal line drawing's price (an outline chip in the drawing's color), or the
 * crosshair's price (an inverted chip).
 */
type PriceTagKind = 'lastPrice' | 'series' | 'level' | 'drawing' | 'crosshair';

/** One tag on the price axis, placed: its top and height in CSS pixels on device-pixel edges. */
export interface PriceTag {
    kind: PriceTagKind;
    top: number;
    height: number;
    text: string;
    /** The fill of the last price and of the crosshair's chip; the outline and dot of a series' or a level's chip. */
    color: string;
    /** The color of the text. */
    ink: string;
    /** The last price's second line, under the price; null for none and for every other tag. */
    detail: string | null;
    /** The y the last price's notch points at, from the frame's top: the center of its line's pixel row; null for every other tag. */
    point: number | null;
    /** A series' title, shown in a chip of its own just inside the pane beside the tag; null for none. */
    title: string | null;
    /** The id of the level line the tag belongs to, so a point on it can name the level; null for any other tag. */
    item: string | null;
}

/** Which tags are kept first when a side of a pane's axis cannot hold them all: level lines, then drawings, then series. */
const TAG_RANK = { level: 1, drawing: 2, series: 3 } as const;

/** A tag of a pane before it is placed: what it shows, where its price is, and how much it matters. */
interface TagCandidate {
    kind: 'series' | 'level' | 'drawing';
    y: number;
    rank: number;
    text: string;
    color: string;
    title: string | null;
    item: string | null;
}

/** The last-price tag of a pane, placed on device pixels: its top, height and point, in CSS pixels from the pane's top. */
interface PlacedLastPrice {
    top: number;
    height: number;
    point: number;
}

/**
 * Where the last-price tag goes: centered on the pixel row its line is drawn on, an odd number of device pixels tall so
 * its notch is symmetric about that row, and kept inside the pane. A tag that would leave the pane is moved in, and
 * its point stays on the line (see `drawLastPriceTag`), so the notch always points true.
 */
export function placeLastPrice(y: number, paneHeight: number, hasDetail: boolean, ratio: number): PlacedLastPrice {
    const row = Math.round(y * ratio);
    let rows = Math.round((hasDetail ? CHROME.tagHeightWithChange : CHROME.tagHeight) * ratio);
    if (rows % 2 === 0) rows++;
    const half = (rows - 1) / 2;
    const paneRows = Math.round(paneHeight * ratio);
    const top = Math.max(0, Math.min(paneRows - rows, row - half));
    return { top: top / ratio, height: rows / ratio, point: (row + 0.5) / ratio };
}

/**
 * Every tag on the price axis, by pane, in the order they are drawn: level lines, series' last values, the last
 * price, and the crosshair. A tag is kept inside its pane and its edges fall on whole device pixels at any pixel
 * ratio. Drawing and hit testing both place tags here, so a tag is found where it is drawn.
 *
 * The last-price tag never moves off its line, so its notch points true. The other tags of a pane never cover it or
 * each other: those whose price is above the last price are spread apart in the room above its tag, and the others in
 * the room below it (see `spreadTags`), each as near its price as it can be and in the order of their prices; tags
 * already apart stay at their prices. Where a side has too little room for its tags, level lines are kept before
 * series, each in the order they are drawn, and the rest are left out. A pane without a last price spreads its tags
 * over its whole height by the same rule. The crosshair's tag is the exception: it always sits at the pointer, over
 * whatever tag is there.
 */
export function placePriceTags(frame: Frame, converters: readonly (((price: number) => number) | null)[]): PriceTag[][] {
    const { pixelRatio: ratio, theme, panes, crosshair } = frame;
    const snap = (value: number): number => Math.round(value * ratio) / ratio;
    const priceTags: PriceTag[][] = panes.map(() => []);
    const paneOf = (index: number): FramePane => {
        const box = panes[index];
        if (!box) throw new Error(`A price tag is for pane ${index}, but the frame has ${panes.length} panes`);
        return box;
    };
    /** The top and height of a chip whose top is `top` CSS pixels below its pane's top, a whole number. */
    const chipAt = (pane: number, top: number): { top: number; height: number } => {
        const edge = snap(paneOf(pane).top + top);
        return { top: edge, height: snap(edge + TAG_HEIGHT) - edge };
    };
    /** The top a chip at `y` has on its own: centered on `y`, kept inside a pane `height` tall. */
    const wantedTop = (y: number, height: number): number => Math.round(Math.min(height - TAG_HEIGHT, Math.max(0, y - TAG_HEIGHT / 2)));
    const inside = (y: number, paneHeight: number): boolean => y >= 0 && y <= paneHeight;
    for (const [index, pane] of panes.entries()) {
        const toY = converters[index];
        const tags = priceTags[index];
        if (!toY || !tags) continue;
        // In the order they are drawn, which is also the order of precedence within a rank.
        const candidates: TagCandidate[] = [];
        for (const level of pane.levels) {
            const y = toY(level.price);
            if (level.label !== null && inside(y, pane.height)) {
                const item = level.id ?? null;
                candidates.push({ kind: 'level', y, rank: TAG_RANK.level, text: level.label, color: level.color, title: null, item });
            }
        }
        const drawings = drawingsInPane(frame.drawings, index);
        if (drawings) {
            for (const chip of drawings.priceChips) {
                const y = toY(chip.price);
                if (inside(y, pane.height)) {
                    candidates.push({
                        kind: 'drawing',
                        y,
                        rank: TAG_RANK.drawing,
                        text: chip.text,
                        color: chip.color,
                        title: null,
                        item: null
                    });
                }
            }
        }
        for (const tag of pane.seriesTags) {
            if (tag.tag && inside(tag.y, pane.height)) {
                const { y, text, color, title } = tag;
                candidates.push({ kind: 'series', y, rank: TAG_RANK.series, text, color, title, item: null });
            }
        }
        const { lastPrice } = pane;
        const lastY = lastPrice ? toY(lastPrice.price) : Number.NaN;
        const last = lastPrice && inside(lastY, pane.height) ? placeLastPrice(lastY, pane.height, lastPrice.change !== null, ratio) : null;

        const count = candidates.length;
        const precedence = (drawn: number): number => candidates[drawn]!.rank * count + drawn;
        const placed: (number | null)[] = new Array<number | null>(count).fill(null);
        /** Spreads the candidates of `group`, top to bottom by price (precedence breaking ties), over tops from `lowest` to `highest`. */
        const spread = (group: number[], lowest: number, highest: number): void => {
            if (group.length === 0) return;
            group.sort((a, b) => candidates[a]!.y - candidates[b]!.y || precedence(a) - precedence(b));
            const tops = spreadTags(
                group.map((drawn) => ({ want: wantedTop(candidates[drawn]!.y, pane.height), priority: precedence(drawn) })),
                TAG_HEIGHT,
                lowest,
                highest
            );
            for (const [position, drawn] of group.entries()) placed[drawn] = tops[position] ?? null;
        };
        const all = candidates.map((_, drawn) => drawn);
        if (last) {
            // Each side of the last price holds only the tags that fit there whole; a side with no room shows none.
            const roomAbove = Math.floor(last.top) - TAG_HEIGHT;
            const roomBelow = Math.ceil(last.top + last.height);
            const highest = Math.round(pane.height - TAG_HEIGHT);
            if (roomAbove >= 0)
                spread(
                    all.filter((drawn) => candidates[drawn]!.y < lastY),
                    0,
                    roomAbove
                );
            if (highest >= roomBelow)
                spread(
                    all.filter((drawn) => candidates[drawn]!.y >= lastY),
                    roomBelow,
                    highest
                );
        } else {
            // A pane too short for one tag still shows one.
            spread(all, 0, Math.round(pane.height - TAG_HEIGHT));
        }
        for (const [drawn, candidate] of candidates.entries()) {
            const top = placed[drawn];
            if (top === null || top === undefined) continue;
            const { kind, text, color, title, item } = candidate;
            // A level's price is quiet beside the series' values: muted, in an outline of the level's color. A drawing's
            // and a series' are in the theme's text color, in an outline of theirs.
            const ink = kind === 'level' ? theme.muted : theme.text;
            tags.push({ kind, ...chipAt(index, top), text, color, ink, detail: null, point: null, title, item });
        }
        if (lastPrice && last) {
            const color = lastPrice.rising ? theme.up : theme.down;
            tags.push({
                kind: 'lastPrice',
                top: snap(pane.top) + last.top,
                height: last.height,
                text: lastPrice.text,
                color,
                ink: inkOn(color, theme),
                detail: lastPrice.change,
                point: snap(pane.top) + last.point,
                title: null,
                item: null
            });
        }
    }
    // The crosshair's tag comes last, over every other tag.
    const level = crosshair?.level;
    if (level && level.priceText !== null) {
        const box = paneOf(level.pane);
        const tags = priceTags[level.pane];
        if (!tags) throw new Error(`A price tag is for pane ${level.pane}, but the frame has ${panes.length} panes`);
        tags.push({
            kind: 'crosshair',
            ...chipAt(level.pane, wantedTop(level.y, box.height)),
            text: level.priceText,
            color: theme.text,
            ink: theme.bg,
            detail: null,
            point: null,
            title: null,
            item: null
        });
    }
    return priceTags;
}

/** The left and right edges of a chip, on device pixels, and one device pixel in CSS pixels: the width of an outline. */
interface ChipEdges {
    left: number;
    right: number;
    hairline: number;
}

/**
 * A chip as a rounded rectangle: filled, and when `outline` is given outlined one device pixel wide just inside its
 * edges, so its edges stay on device pixels at any pixel ratio.
 */
function drawChip(ctx: DrawContext, edges: ChipEdges, top: number, height: number, fill: string, outline: string | null): void {
    const { left, right, hairline } = edges;
    const box = new Path2D();
    box.roundRect(left, top, right - left, height, CHROME.chipRadius);
    ctx.fillStyle = fill;
    ctx.fill(box);
    if (outline === null) return;
    const edge = new Path2D();
    edge.roundRect(left + hairline / 2, top + hairline / 2, right - left - hairline, height - hairline, CHROME.chipRadius);
    ctx.strokeStyle = outline;
    ctx.lineWidth = hairline;
    ctx.stroke(edge);
}

/**
 * The last-price tag: a block from just past the notch to the chart's right edge, and a notch whose point lies on the
 * center of the price line's pixel row, symmetric about it. When the tag was moved in from the pane's edge, the notch
 * keeps its point on the line and narrows to stay inside the block.
 */
function drawLastPriceTag(ctx: DrawContext, frame: Frame, tag: PriceTag): void {
    const { pixelRatio: ratio, width, paneWidth, fontFamily } = frame;
    const point = tag.point;
    if (point === null) throw new Error('A last-price tag has no point to aim its notch at');
    const tip = Math.round(paneWidth * ratio + 1) / ratio;
    const base = Math.round((tip + CHROME.tagNotch) * ratio) / ratio;
    const bottom = tag.top + tag.height;
    const reach = Math.min(point - tag.top, bottom - point);
    const shape = new Path2D();
    shape.moveTo(tip, point);
    shape.lineTo(base, point - reach);
    shape.lineTo(base, tag.top);
    shape.lineTo(width, tag.top);
    shape.lineTo(width, bottom);
    shape.lineTo(base, bottom);
    shape.lineTo(base, point + reach);
    shape.closePath();
    ctx.fillStyle = tag.color;
    ctx.fill(shape);
    ctx.fillStyle = tag.ink;
    ctx.textAlign = 'left';
    const textX = paneWidth + CHROME.tagTextInset;
    ctx.font = `700 ${CHROME.tagFontSize}px ${fontFamily}`;
    // Text is set on its alphabetic baseline at whole device pixels, where every engine puts it on the same row.
    ctx.textBaseline = 'alphabetic';
    if (tag.detail === null) {
        // The figures' cap height is about 0.73 em, so a baseline 4.5px below the point centers them on it.
        ctx.fillText(tag.text, textX, Math.round((point + 4.5) * ratio) / ratio);
        return;
    }
    ctx.fillText(tag.text, textX, point - 2);
    ctx.font = `500 ${CHROME.tagChangeFontSize}px ${fontFamily}`;
    ctx.fillText(tag.detail, textX, point + 10);
}

/**
 * Draws the price labels of every pane in the one price axis column on the right, the time labels along the bottom,
 * and the tags: level lines, series' last values with their titles, the last price, and the crosshair. Later tags
 * cover earlier ones where they overlap. There are no rules between the panes and the axes: gaps of the background color
 * set the panes apart. `converters` places a price in each pane, or is null for a pane without a scale.
 */
export function drawAxes(ctx: DrawContext, frame: Frame, converters: readonly (((price: number) => number) | null)[]): void {
    const { width, height, pixelRatio: ratio, paneWidth, timeAxisTop, theme, panes, crosshair } = frame;
    const snap = (value: number): number => Math.round(value * ratio) / ratio;
    const hairline = 1 / ratio;
    const priceTextX = paneWidth + 8;
    const timeTextY = timeAxisTop + (height - timeAxisTop) / 2 + 1;

    // Every tag on the price axis is placed before any label is drawn, so that a label a tag would only
    // partly cover is left out instead of showing as a sliver beside it.
    const priceTags = placePriceTags(frame, converters);

    ctx.font = `${AXIS_FONT_SIZE}px ${frame.fontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = theme.muted;
    const halfText = AXIS_FONT_SIZE / 2;
    for (const [index, pane] of panes.entries()) {
        const tags = priceTags[index] ?? [];
        for (const label of pane.priceLabels) {
            if (label.at <= halfText || label.at >= pane.height - halfText) continue;
            const y = pane.top + Math.round(label.at);
            if (tags.some((tag) => y + halfText > tag.top && y - halfText < tag.top + tag.height)) continue;
            ctx.fillText(label.text, priceTextX, y);
        }
    }

    // The time chips, of vertical line drawings and of the crosshair, placed before the time labels for the same reason
    // as the price tags.
    const timeChipAt = (x: number, text: string): { left: number; width: number; text: string } => {
        const chipWidth = snap(ctx.measureText(text).width + CHROME.timeChipPadding * 2);
        return { left: snap(Math.min(paneWidth - chipWidth, Math.max(0, x - chipWidth / 2))), width: chipWidth, text };
    };
    ctx.font = `500 ${AXIS_FONT_SIZE}px ${frame.fontFamily}`;
    // A drawing's chip that would cover one kept is left out, the topmost drawing's kept first, as the axis has one row.
    const drawingChips: { left: number; width: number; text: string; color: string }[] = [];
    const requested = frame.drawings?.additionalPanes
        ? [frame.drawings, ...frame.drawings.additionalPanes].flatMap((pane) => pane.timeChips)
        : (frame.drawings?.timeChips ?? []);
    for (let i = requested.length - 1; i >= 0; i--) {
        const chip = requested[i]!;
        const placed = timeChipAt(chip.x, chip.text);
        if (drawingChips.some((kept) => placed.left < kept.left + kept.width && placed.left + placed.width > kept.left)) continue;
        drawingChips.push({ ...placed, color: chip.color });
    }
    const timeChip = crosshair ? timeChipAt(crosshair.x, crosshair.timeText) : null;
    const chips = timeChip ? [...drawingChips, timeChip] : drawingChips;
    ctx.font = `${AXIS_FONT_SIZE}px ${frame.fontFamily}`;

    ctx.textAlign = 'center';
    for (const tick of frame.timeTicks) {
        // A label is centered on its bar, but moved in from an edge of the pane it would cross.
        const half = ctx.measureText(tick.label).width / 2 + 4;
        const x = Math.round(Math.min(paneWidth - half, Math.max(half, tick.x)));
        if (chips.some((chip) => x + half > chip.left && x - half < chip.left + chip.width)) continue;
        ctx.fillStyle = tick.major ? theme.text : theme.muted;
        ctx.fillText(tick.label, x, timeTextY);
    }

    const column: ChipEdges = { left: snap(paneWidth + CHROME.chipInset), right: snap(width - CHROME.chipInset), hairline };
    for (const tags of priceTags) {
        for (const tag of tags) {
            if (tag.kind === 'lastPrice') {
                drawLastPriceTag(ctx, frame, tag);
                continue;
            }
            // A middle-baseline text on a whole device pixel, a pixel below the chip's center to center the figures:
            // on a half pixel, engines round it to different rows.
            const middle = snap(tag.top + tag.height / 2 + 1);
            const filled = tag.kind === 'crosshair';
            drawChip(ctx, column, tag.top, tag.height, filled ? tag.color : theme.bg, filled ? null : tag.color);
            let textX = column.left + CHROME.plainChipTextInset;
            if (tag.kind === 'series') {
                ctx.beginPath();
                ctx.arc(column.left + CHROME.chipDotInset, tag.top + tag.height / 2, CHROME.chipDotRadius, 0, Math.PI * 2);
                ctx.fillStyle = tag.color;
                ctx.fill();
                textX = column.left + CHROME.chipTextInset;
            }
            ctx.font = `${filled ? '500 ' : ''}${AXIS_FONT_SIZE}px ${frame.fontFamily}`;
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillStyle = tag.ink;
            ctx.fillText(tag.text, textX, middle);
            if (tag.title !== null && tag.title !== '') drawSeriesTitle(ctx, frame, tag, tag.title, middle);
        }
    }
    const chipHeight = snap(CHROME.chipHeight);
    const chipTop = snap(timeAxisTop + (height - timeAxisTop - chipHeight) / 2);
    for (const chip of drawingChips) {
        drawChip(ctx, { left: chip.left, right: chip.left + chip.width, hairline }, chipTop, chipHeight, theme.bg, chip.color);
        ctx.font = `${AXIS_FONT_SIZE}px ${frame.fontFamily}`;
        ctx.fillStyle = theme.text;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(chip.text, chip.left + chip.width / 2, snap(chipTop + chipHeight / 2 + 1));
    }
    if (timeChip) {
        const top = chipTop;
        drawChip(ctx, { left: timeChip.left, right: timeChip.left + timeChip.width, hairline }, top, chipHeight, theme.text, null);
        ctx.font = `500 ${AXIS_FONT_SIZE}px ${frame.fontFamily}`;
        ctx.fillStyle = theme.bg;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(timeChip.text, timeChip.left + timeChip.width / 2, snap(top + chipHeight / 2 + 1));
    }
}

/** A series' title in an outline chip of the series' color just inside the pane, level with its tag. */
function drawSeriesTitle(ctx: DrawContext, frame: Frame, tag: PriceTag, title: string, middle: number): void {
    const { pixelRatio: ratio, paneWidth, theme } = frame;
    const snap = (value: number): number => Math.round(value * ratio) / ratio;
    ctx.font = `${AXIS_FONT_SIZE}px ${frame.fontFamily}`;
    const right = snap(paneWidth - CHROME.chipInset);
    const left = snap(right - ctx.measureText(title).width - CHROME.plainChipTextInset * 2);
    drawChip(ctx, { left, right, hairline: 1 / ratio }, tag.top, tag.height, theme.bg, tag.color);
    ctx.fillStyle = theme.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, left + CHROME.plainChipTextInset, middle);
}
