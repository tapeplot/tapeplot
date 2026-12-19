import { beforeAll, describe, expect, test } from 'bun:test';
import { MINUS, PaneStack, SlotAxis } from '@tapeplot/core/internal';
import { TimeIndex, type Bar, type PriceScale } from '@tapeplot/core';
import type { DrawContext } from '../src/scene/renderScene';
import { placeLastPrice, placePriceTags, TAG_HEIGHT, type PriceTag } from '../src/renderer/drawAxes';
import { levelTitlePlace, placeLevelLabels } from '../src/renderer/drawPriceLines';
import { paneToY, renderFrame, type Frame, type FrameLevel, type FramePane, type FrameSeriesTag } from '../src/renderer/frame';
import { paneItemAt, tagItemAt } from '../src/renderer/itemHit';
import { frameLevels, lastPriceChangeText } from '../src/renderer/paneOverlays';
import { lastPriceOf, measuredTexts, SettledLayout } from '../src/renderer/settledLayout';
import {
    blueOrangeDark,
    blueOrangeLight,
    CHROME,
    contrastRatio,
    darkTheme,
    inkOn,
    lightTheme,
    MIN_TEXT_CONTRAST
} from '../src/theme/tokens';
import { installRecordingPath, RecordingContext } from './recordingContext';

beforeAll(installRecordingPath);

/** Prices 0 to 100 over a pane 200 pixels tall: a price's y is twice its distance below 100. */
const SCALE: PriceScale = { mode: 'linear', min: 0, max: 100, base: 0 };
const yOf = (price: number): number => (100 - price) * 2;

function level(price: number, label: string | null, changes: Partial<FrameLevel> = {}): FrameLevel {
    return {
        price,
        color: '#5B9CF6',
        style: 'dashed',
        width: null,
        left: null,
        right: null,
        title: null,
        titleEnd: 'left',
        titleSide: 'above',
        titlePrice: null,
        label,
        ...changes
    };
}

function seriesTag(price: number, text: string): FrameSeriesTag {
    return { y: yOf(price), color: '#E8A33D', text, title: null, tag: true, line: false };
}

function pane(changes: Partial<FramePane> = {}): FramePane {
    return {
        top: 0,
        height: 200,
        scale: SCALE,
        priceLabels: [],
        bars: null,
        series: [],
        levels: [],
        lastPrice: null,
        seriesTags: [],
        crosshairDots: [],
        scene: null,
        ...changes
    };
}

function frame(panes: FramePane[], changes: Partial<Frame> = {}): Frame {
    return {
        width: 300,
        height: 240,
        pixelRatio: 1,
        paneWidth: 240,
        timeAxisTop: 210,
        theme: darkTheme,
        fontFamily: 'monospace',
        view: { from: 0, slotWidth: 10 },
        lastIndex: -1,
        timeTicks: [],
        panes,
        maxMarkers: 100,
        sessions: null,
        periods: null,
        crosshair: null,
        ...changes
    };
}

const lastPrice = (price: number, change: string | null = null): FramePane['lastPrice'] => ({
    price,
    text: price.toFixed(2),
    change,
    rising: true,
    line: false
});

const tagsOf = (drawn: Frame) => placePriceTags(drawn, drawn.panes.map(paneToY));
const find = (tags: readonly PriceTag[], kind: PriceTag['kind']): PriceTag => {
    const tag = tags.find((each) => each.kind === kind);
    if (!tag) throw new Error(`No ${kind} tag was placed`);
    return tag;
};

/** Where a tag at `y` alone has its top in a pane `height` tall. */
const alone = (y: number, height = 200): number => Math.round(Math.min(height - TAG_HEIGHT, Math.max(0, y - TAG_HEIGHT / 2)));
/** Whether two placed tags cover one another. */
const cover = (a: PriceTag, b: PriceTag): boolean => a.top < b.top + b.height && b.top < a.top + a.height;

describe('the last-price tag', () => {
    test("points at the center of its line's pixel row, symmetric about it, an odd number of device pixels tall, at any ratio", () => {
        for (const ratio of [1, 1.5, 2, 3]) {
            for (const hasChange of [false, true]) {
                const placed = placeLastPrice(97.3, 200, hasChange, ratio);
                const rows = Math.round(placed.height * ratio);
                expect(rows % 2).toBe(1);
                expect(rows).toBeGreaterThanOrEqual(Math.round((hasChange ? CHROME.tagHeightWithChange : CHROME.tagHeight) * ratio));
                expect(Math.round(placed.top * ratio) / ratio).toBeCloseTo(placed.top, 9);
                expect(placed.point).toBeCloseTo((Math.round(97.3 * ratio) + 0.5) / ratio, 9);
                expect(placed.point - placed.top).toBeCloseTo(placed.top + placed.height - placed.point, 9);
            }
        }
    });

    test('is moved in from the edge of the pane, and its point stays on the line', () => {
        const high = placeLastPrice(3, 200, true, 1);
        expect(high.top).toBe(0);
        expect(high.point).toBe(3.5);
        const low = placeLastPrice(199, 200, false, 2);
        expect(low.top + low.height).toBe(200);
        expect(low.point).toBe(199.25);
    });

    test('never leaves its line; the other tags step aside above and below it, in price order, none covering another', () => {
        const drawn = frame([
            pane({
                levels: [level(52, '52.00', { id: 'above' }), level(50, '50.00', { id: 'below' })],
                seriesTags: [seriesTag(49, '49.00')],
                lastPrice: lastPrice(51, `${MINUS}0.14 ${MINUS}0.07%`)
            })
        ]);
        const tags = tagsOf(drawn)[0]!;
        // Drawn in the usual order: levels, series, last price.
        expect(tags.map((tag) => tag.text)).toEqual(['52.00', '50.00', '49.00', '51.00']);
        const last = find(tags, 'lastPrice');
        expect(last.point).toBe(yOf(51) + 0.5);
        expect(last.detail).toBe(`${MINUS}0.14 ${MINUS}0.07%`);
        expect(last.height).toBe(33);
        const byTop = [...tags].sort((a, b) => a.top - b.top).map((tag) => tag.text);
        expect(byTop).toEqual(['52.00', '51.00', '50.00', '49.00']);
        for (const [i, a] of tags.entries()) for (const b of tags.slice(i + 1)) expect(cover(a, b)).toBe(false);
        for (const tag of tags) if (tag.kind !== 'lastPrice') expect(tag.height).toBe(TAG_HEIGHT);
    });

    test('tags far from it and from each other stay centered on their prices', () => {
        const drawn = frame(
            [pane({ levels: [level(90, '90.00'), level(10, '10.00')], seriesTags: [seriesTag(60, '60.00')], lastPrice: lastPrice(30) })],
            { pixelRatio: 1.5 }
        );
        const snap = (value: number): number => Math.round(value * 1.5) / 1.5;
        const tags = tagsOf(drawn)[0]!;
        const others = tags.filter((tag) => tag.kind !== 'lastPrice').map((tag) => tag.top);
        expect(others).toEqual([90, 10, 60].map((price) => snap(alone(yOf(price)))));
    });

    test('a side with no room for every tag keeps levels before series, each in drawing order; the rest are left out', () => {
        const drawn = frame([
            pane({
                height: 100,
                scale: { mode: 'linear', min: 0, max: 50, base: 0 },
                levels: [level(20, 'L1'), level(20.5, 'L2')],
                seriesTags: [
                    { ...seriesTag(0, 'S1'), y: 60 },
                    { ...seriesTag(0, 'S2'), y: 61 },
                    { ...seriesTag(0, 'S3'), y: 62 }
                ],
                // At y = 80: room above it for three tags.
                lastPrice: lastPrice(10)
            })
        ]);
        const tags = tagsOf(drawn)[0]!;
        expect(tags.map((tag) => tag.text)).toEqual(['L1', 'L2', 'S1', '10.00']);
        for (const [i, a] of tags.entries()) for (const b of tags.slice(i + 1)) expect(cover(a, b)).toBe(false);
    });

    test('takes an ink that reads on its fill at 4.5:1 or better, in both themes and with the blue-orange preset', () => {
        const themes = [darkTheme, lightTheme, { ...darkTheme, ...blueOrangeDark }, { ...lightTheme, ...blueOrangeLight }];
        for (const theme of themes) {
            for (const fill of [theme.up, theme.down, theme.pos, theme.neg, theme.accent]) {
                expect(contrastRatio(inkOn(fill, theme), fill)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
            }
        }
        // The theme's own ground or text where either reads, as on the dark theme's teal.
        expect(inkOn(darkTheme.up, darkTheme)).toBe(darkTheme.bg);
        expect(inkOn(lightTheme.up, lightTheme)).toBe(lightTheme.text);
        expect(inkOn(blueOrangeLight.up, { ...lightTheme, ...blueOrangeLight })).toBe(lightTheme.bg);
    });
});

describe('chips on the price axis', () => {
    test('each pane gets its own drawing values, while both panes share the time axis', () => {
        const layer = (index: number) => ({
            pane: index,
            drawn: [],
            priceChips: [{ price: 50, text: index ? 'RSI' : 'Price', color: '#A8BEF0' }],
            timeChips: [{ x: index ? 180 : 50, text: index ? 'Later' : 'Earlier', color: '#A8BEF0' }]
        });
        const drawn = frame([pane(), pane({ top: 201 })], {
            timeAxisTop: 401,
            height: 431,
            drawings: { ...layer(0), additionalPanes: [layer(1)] }
        });
        expect(tagsOf(drawn).map((tags) => tags.map((tag) => tag.text))).toEqual([['Price'], ['RSI']]);
        const ctx = new RecordingContext();
        renderFrame(ctx as unknown as DrawContext, drawn);
        const labels = ctx.log.filter(([name]) => name === 'fillText').map(([, text]) => text);
        expect(labels).toContain('Earlier');
        expect(labels).toContain('Later');
    });

    test("the crosshair's chip stays at the pointer, over the others, which are not moved for it, inverted", () => {
        const drawn = frame([pane({ levels: [level(50, '50.00')] })], {
            crosshair: { x: 20, timeText: '10:00', level: { pane: 0, y: yOf(50) + 3, priceText: '48.50' } }
        });
        const tags = tagsOf(drawn)[0]!;
        expect(tags.map((tag) => [tag.kind, tag.text, tag.top, tag.color, tag.ink])).toEqual([
            ['level', '50.00', alone(yOf(50)), '#5B9CF6', darkTheme.muted],
            ['crosshair', '48.50', alone(yOf(50) + 3), darkTheme.text, darkTheme.bg]
        ]);
    });

    test('a series chip is outlined in its color on the ground, with a dot, and never filled', () => {
        const ctx = new RecordingContext();
        renderFrame(ctx as unknown as DrawContext, frame([pane({ seriesTags: [seriesTag(60, '60.00')] })]));
        const at = ctx.log.findIndex((call) => call[0] === 'fillText' && call[1] === '60.00');
        const before = ctx.log.slice(0, at);
        const fills = before.filter((call) => call[0] === 'fill').map((call) => call[1]);
        // The chip's ground, then the dot in the series' color.
        expect(fills.slice(-2)).toEqual([darkTheme.bg, '#E8A33D']);
        expect(before.filter((call) => call[0] === 'stroke').at(-1)).toEqual(['stroke', '#E8A33D', 1]);
        const textX = 240 + CHROME.chipInset + CHROME.chipTextInset;
        expect(ctx.log[at]).toEqual(['fillText', '60.00', textX, Math.round(alone(yOf(60)) + TAG_HEIGHT / 2 + 1)]);
    });

    test('a level is found by its tag where the tag was moved to, not where its price is', () => {
        const drawn = frame([pane({ levels: [level(50, '50.00', { id: 'upper' }), level(49, '49.00', { id: 'lower' })] })]);
        const tags = tagsOf(drawn)[0]!;
        const upper = tags.find((tag) => tag.item === 'upper')!;
        const lower = tags.find((tag) => tag.item === 'lower')!;
        expect(lower.top - upper.top).toBe(TAG_HEIGHT);
        // The lower price's own y is now under the upper tag, and the lower tag sits below it.
        expect(tagItemAt(drawn, 0, yOf(49) - 6)).toBe('upper');
        expect(tagItemAt(drawn, 0, lower.top + TAG_HEIGHT - 1)).toBe('lower');
    });
});

describe("a level's label inside the pane", () => {
    test('goes at the end asked for when it fits there, else at the other end when it fits there', () => {
        const inset = CHROME.levelLabelInset;
        expect(levelTitlePlace('left', 0, 240, 50, 240)).toEqual({ x: inset, align: 'left' });
        expect(levelTitlePlace('right', 0, 240, 50, 240)).toEqual({ x: 240 - inset, align: 'right' });
        // A bounded line starting near the right edge: its title would run out of the pane on the left end, so it ends at the line's right end.
        expect(levelTitlePlace('left', 220, 240, 50, 240)).toEqual({ x: 240 - inset, align: 'right' });
        // Ending near the left edge: the right end has no room, so the title starts at the left end.
        expect(levelTitlePlace('right', 0, 20, 50, 240)).toEqual({ x: inset, align: 'left' });
        // Too long for either side: it stays where it was asked to be.
        expect(levelTitlePlace('left', 100, 140, 400, 240)).toEqual({ x: 100 + inset, align: 'left' });
    });

    const measure = (_font: string, text: string): number => text.length * 6;

    test('sits above its line by default and below when asked, in small capitals with its price after it', () => {
        const drawn = frame([
            pane({
                levels: [
                    level(80, null, { title: 'pdh', titleEnd: 'right', titlePrice: '80.00' }),
                    level(40, null, { title: 'pdl', titleEnd: 'right', titleSide: 'below', titlePrice: '40.00' })
                ]
            })
        ]);
        const p = drawn.panes[0]!;
        const labels = placeLevelLabels(drawn, p, paneToY(p)!, measure);
        const offset = CHROME.levelLabelOffset;
        const height = CHROME.levelLabelHeight;
        const right = 240 - CHROME.levelLabelInset;
        expect(labels.map((label) => [label.title, label.price, label.right, label.top, label.bottom])).toEqual([
            ['PDH', '80.00', right, yOf(80) - offset - height, yOf(80) - offset],
            ['PDL', '40.00', right, yOf(40) + 1 + offset, yOf(40) + 1 + offset + height]
        ]);
        expect(labels[0]!.right - labels[0]!.left).toBe(3 * 6 + CHROME.levelLabelGap + 5 * 6);
    });

    test('labels that would cover one another: the later goes to the other side of its line, or is left out', () => {
        const drawn = frame([
            pane({
                levels: [
                    level(60, null, { title: 'first', titleEnd: 'right' }),
                    level(60.5, null, { title: 'second', titleEnd: 'right' }),
                    level(59.5, null, { title: 'third', titleEnd: 'right' }),
                    // At the other end of the pane, clear of them all.
                    level(60.2, null, { title: 'fourth', titleEnd: 'left' })
                ]
            })
        ]);
        const p = drawn.panes[0]!;
        const labels = placeLevelLabels(drawn, p, paneToY(p)!, measure);
        const above = labels.map((label) => [label.title, label.bottom <= yOf(p.levels[label.level]!.price)]);
        expect(above).toEqual([
            ['FIRST', true],
            ['SECOND', false],
            ['FOURTH', true]
        ]);
        for (const [i, a] of labels.entries()) {
            for (const b of labels.slice(i + 1)) {
                expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
            }
        }
    });

    test("keeps off a neighbor's line: a label another level's line would cross goes to the other side of its own", () => {
        const drawn = frame([
            pane({
                levels: [
                    // Above its line, the first label would be struck through by the second level's line four pixels up.
                    level(60, null, { title: 'vwap', titleEnd: 'right' }),
                    level(62, null, { title: 'pivot', titleEnd: 'right' })
                ]
            })
        ]);
        const p = drawn.panes[0]!;
        const labels = placeLevelLabels(drawn, p, paneToY(p)!, measure);
        expect(labels.map((label) => [label.title, label.bottom <= yOf(p.levels[label.level]!.price)])).toEqual([
            ['VWAP', false],
            ['PIVOT', true]
        ]);
        // Neither label is crossed by either line.
        for (const label of labels) {
            for (const other of p.levels) {
                const y = yOf(other.price);
                expect(y + 1 <= label.top || y >= label.bottom).toBe(true);
            }
        }
    });

    test('struck through on both sides, a label keeps the side asked for rather than being left out', () => {
        const drawn = frame([
            pane({
                levels: [
                    level(30, null, { title: 'mid', titleEnd: 'right', titleSide: 'below' }),
                    // Untitled lines through both sides of the first label's line.
                    level(32.5, null),
                    level(27.5, null)
                ]
            })
        ]);
        const p = drawn.panes[0]!;
        const [mid] = placeLevelLabels(drawn, p, paneToY(p)!, measure);
        expect(mid!.title).toBe('MID');
        expect(mid!.top).toBeGreaterThan(yOf(30));
    });

    test('is drawn in the label color with its price in the text color, and names its level under the pointer', () => {
        const ctx = new RecordingContext();
        const key = level(50, null, { title: 'Key', titleEnd: 'right', titlePrice: '50.00', id: 'key' });
        const drawn = frame([pane({ levels: [key], levelLabels: [] })]);
        renderFrame(ctx as unknown as DrawContext, drawn);
        const texts = ctx.log.filter((call) => call[0] === 'fillText' || call[0] === 'fillStyle');
        const title = texts.findIndex((call) => call[0] === 'fillText' && call[1] === 'KEY');
        expect(texts[title - 1]).toEqual(['fillStyle', darkTheme.label]);
        const price = texts.findIndex((call) => call[0] === 'fillText' && call[1] === '50.00');
        expect(texts[price - 1]).toEqual(['fillStyle', darkTheme.text]);
        const label = drawn.panes[0]!.levelLabels![0]!;
        // Well clear of the line, but on the label.
        expect(paneItemAt(drawn, 0, label.left + 2, label.top + 1, 0)).toBe('key');
        expect(paneItemAt(drawn, 0, label.left - 20, label.top + 1, 0)).toBeNull();
        // No tag on the axis for a level whose price its title writes.
        expect(tagsOf(drawn)[0]).toEqual([]);
    });
});

describe("a level's frame", () => {
    const bars: Bar[] = Array.from({ length: 5 }, (_, i) => ({ time: 1000 + i * 60, open: 10, high: 12, low: 8, close: 11, volume: 1 }));

    test('a title placed with its price writes both in the pane and has no tag; any other title keeps a quiet tag', () => {
        const axis = new SlotAxis();
        const panes = new PaneStack(axis, 2, () => {});
        panes.setBars(bars);
        panes.addLevel(0, { price: 11.5, color: '#fff', style: 'dashed', axisLabel: true, title: 'Fib 61.8%', titlePlacement: 'tag' });
        panes.addLevel(0, { price: 9, color: '#fff', style: 'dashed', axisLabel: true, title: 'Stop', titleSide: 'below' });
        panes.addLevel(0, { price: 10, color: '#fff', style: 'dashed', axisLabel: true });
        panes.fit({ from: -0.5, to: 4.5 });
        const view = { from: -0.5, slotWidth: 48 };
        const levels = frameLevels(panes.pane(0), { view, paneWidth: 240, slots: new TimeIndex(axis.time, 60), candles: axis.candles });
        expect(levels.map((line) => [line.title, line.titleEnd, line.titleSide, line.titlePrice, line.label])).toEqual([
            ['Fib 61.8%', 'right', 'above', '11.50', null],
            ['Stop', 'left', 'below', null, '9.00'],
            [null, 'left', 'above', null, '10.00']
        ]);
    });
});

describe('the change line of the last-price tag', () => {
    const candles = (closes: number[]) => {
        const axis = new SlotAxis();
        axis.setBars(closes.map((close, i) => ({ time: 1000 + i * 60, open: close, high: close, low: close, close, volume: 1 })));
        const series = axis.candles;
        if (!series) throw new Error('The axis has no bars');
        return series;
    };

    test('is the change from the previous close by default, the host text when given, and none when asked or with one bar', () => {
        const options = { decimals: 2 };
        const last = (closes: number[], change: Parameters<typeof lastPriceOf>[2]) => {
            const found = lastPriceOf(candles(closes), 'lineAndTag', change);
            if (!found) throw new Error('No last price');
            return found;
        };
        expect(lastPriceChangeText(last([182.24, 182.1], 'previousClose'), options)).toBe(`${MINUS}0.14 ${MINUS}0.08%`);
        expect(lastPriceChangeText(last([100, 101.5], 'previousClose'), options)).toBe('+1.50 +1.50%');
        expect(lastPriceChangeText(last([0, 2], 'previousClose'), options)).toBe('+2.00');
        expect(lastPriceChangeText(last([100], 'previousClose'), options)).toBeNull();
        expect(lastPriceChangeText(last([100, 101], { text: '+3.10 today' }), options)).toBe('+3.10 today');
        expect(lastPriceChangeText(last([100, 101], 'none'), options)).toBeNull();
    });

    test('the axis is sized for every kind of text it holds, with the room each needs', () => {
        const ctx = new RecordingContext();
        const layout = new SettledLayout(ctx as unknown as CanvasRenderingContext2D, 'monospace');
        // Six pixels a character: a label needs the crosshair chip's room, a series chip room for its dot too.
        expect(layout.widthFor([{ text: '1234567890', kind: 'label' }])).toBe(84);
        expect(layout.widthFor([{ text: '1234567890', kind: 'seriesChip' }])).toBe(92);
        expect(layout.widthFor([{ text: `${MINUS}0.14 ${MINUS}0.08%`, kind: 'change' }])).toBe(96);
    });

    test('the axis is measured for the change line when bars are set, so it does not widen at the next frame', () => {
        // Prices of six characters and a change line of twelve: the line is the widest text the axis holds.
        const closes = [182.24, 182.1];
        const axis = new SlotAxis();
        const panes = new PaneStack(axis, 2, () => {});
        panes.setBars(closes.map((close, i) => ({ time: 1000 + i * 60, open: close, high: close, low: close, close, volume: 1 })));
        const last = lastPriceOf(axis.candles, 'lineAndTag', 'previousClose');
        if (!last) throw new Error('No last price');
        const change = { text: `${MINUS}0.14 ${MINUS}0.08%`, kind: 'change' } as const;
        expect(measuredTexts(panes.panes, axis.candles, last)).toContainEqual(change);
        expect(measuredTexts(panes.panes, axis.candles, { ...last, change: 'none' })).not.toContainEqual(change);
        expect(measuredTexts(panes.panes, axis.candles, null).some((text) => text.kind === 'change')).toBe(false);

        const layout = new SettledLayout(new RecordingContext() as unknown as CanvasRenderingContext2D, 'monospace');
        layout.measure(panes.panes, axis.candles, last);
        expect(layout.own).toBe(layout.widthFor([change]));
        // Measured without it, as before, the axis was narrower and grew at the first frame, moving a view set meanwhile.
        const withoutChange = new SettledLayout(new RecordingContext() as unknown as CanvasRenderingContext2D, 'monospace');
        withoutChange.measure(panes.panes, axis.candles, { ...last, change: 'none' });
        expect(withoutChange.own).toBeLessThan(layout.own);
    });
});
