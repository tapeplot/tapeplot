import { beforeAll, describe, expect, test } from 'bun:test';
import { labelOwnerIsText, labelOwnerPosition, signedPercent } from '@tapeplot/core/internal';
import { parseTradeStory, prepareStory, SceneLabels, storyResultAt, type Bar, type SceneItem, type TradeStory } from '@tapeplot/core';
import { CARD_CLEAR_BARS, darkTheme, decisionCardFits, decisionCardPlacement, StoryChart, withAlpha, REPLAY_BEHAVIOR } from '../src/index';
import { STORY_LABEL_PRIORITY, STORY_LOOK } from '../src/replay/storyScene';
import { renderScene, type DrawContext } from '../src/scene/renderScene';
import { installRecordingPath, RecordingContext } from './recordingContext';
import { changedAfter, drawCalls, RecordingViewport, START, storyDocument } from './storyFixture';

beforeAll(installRecordingPath);

const at = (bar: number, seconds = 0): number => START + bar * 300 + seconds;

function chart(document: TradeStory = storyDocument()): { chart: StoryChart; viewport: RecordingViewport } {
    const viewport = new RecordingViewport();
    return { chart: new StoryChart(viewport, prepareStory(parseTradeStory(document)), darkTheme), viewport };
}

const byKind = <K extends SceneItem['kind']>(items: readonly SceneItem[], kind: K): Extract<SceneItem, { kind: K }>[] =>
    items.filter((item): item is Extract<SceneItem, { kind: K }> => item.kind === kind);

const sceneOf = (viewport: RecordingViewport): readonly SceneItem[] => viewport.scene?.items ?? [];

describe('a story chart', () => {
    test('owns the view: the user cannot pan or zoom it, and it measures the axis after every step', () => {
        const { chart: story, viewport } = chart();
        expect(viewport.behavior).toEqual(REPLAY_BEHAVIOR);
        story.show(1000);
        expect(viewport.calls.at(-1)).toBe('measurePriceAxis');
    });

    test('shows the forming bar as the exact aggregate of the finer bars closed, and says so', () => {
        const document = storyDocument({ finer: true });
        const { chart: story, viewport } = chart(document);
        const prepared = story.prepared;
        const frame = story.show(prepared.timeline.timeOf(31.5));
        expect(frame.position).toBe(31.5);
        expect(frame.illustrative).toBe(false);
        // At 31.5, two of bar 31's five minutes have closed: the second closes two fifths of the way along the bar.
        const minutes = document.finerBars!.bars.slice(155, 157);
        expect(viewport.bars.length).toBe(32);
        expect(viewport.bars[31]).toEqual({
            time: at(31),
            open: minutes[0]![1],
            high: Math.max(minutes[0]![2], minutes[1]![2]),
            low: Math.min(minutes[0]![3], minutes[1]![3]),
            close: minutes[1]![4],
            volume: minutes[0]![5] + minutes[1]![5]
        });
        const path = chart();
        expect(path.chart.show(path.chart.prepared.timeline.timeOf(31.5)).illustrative).toBe(true);
    });

    test('shades the result from the entry price to the price now, and stops it at the exit', () => {
        const { chart: story, viewport } = chart();
        const timeline = story.prepared.timeline;
        expect(story.show(timeline.timeOf(31.3)).result).toEqual({ state: 'flat' });
        expect(viewport.series[0]!.values.filter((value) => !Number.isNaN(value))).toEqual([]);
        const open = story.show(timeline.timeOf(39));
        if (open.result.state !== 'open') throw new Error('The trade should be open on bar 38');
        const area = viewport.series[0]!;
        expect((area.style as { base?: number }).base).toBe(open.result.basis);
        expect(area.values.slice(31, 39)).toEqual(viewport.bars.slice(31, 39).map((bar) => bar.close));
        expect(area.values.slice(0, 31).every(Number.isNaN)).toBe(true);
        expect(area.style.color).toBe(withAlpha(darkTheme.pos, 0.16));
        const closed = story.show(timeline.timeOf(50));
        if (closed.result.state !== 'closed') throw new Error('The trade should be closed on bar 49');
        expect(area.values.length).toBe(45);
        expect(area.values[44]).toBe(closed.result.price);
    });

    test('lands the entry and exit at their fills, the ribbon growing until the exit flag lands', () => {
        const { chart: story, viewport } = chart();
        const timeline = story.prepared.timeline;
        story.show(timeline.timeOf(31.39));
        expect(byKind(sceneOf(viewport), 'ribbon')).toEqual([]);
        story.show(timeline.timeOf(31.4));
        const [open] = byKind(sceneOf(viewport), 'ribbon');
        expect(open!.exit).toBeUndefined();
        expect(open!.entryFlag?.text).toBe(`L ${story.prepared.price(story.prepared.story.executions[0]!.price)}`);
        const frame = story.show(timeline.timeOf(45));
        const [closed] = byKind(sceneOf(viewport), 'ribbon');
        expect(closed!.exit).toEqual({ index: 44, price: story.prepared.story.executions[5]!.price });
        if (frame.result.state !== 'closed') throw new Error('closed');
        expect(closed!.exitFlag?.text).toBe(signedPercent(frame.result.percent));
    });

    test('lands an exit at 0 with its ribbon, its flag and its shading at 0, for a long and a short', () => {
        for (const [side, flag] of [
            ['long', '−100.00%'],
            ['short', '+100.00%']
        ] as const) {
            const document = storyDocument();
            const executions = document.executions
                .filter((execution) => execution.kind === 'entry' || execution.kind === 'exit')
                .map(({ kind, time, price }) => ({ kind, time, price: kind === 'exit' ? 0 : price }));
            const { outcome: _outcome, storyboard: _storyboard, ...rest } = document;
            const { chart: story, viewport } = chart({ ...rest, side, executions });
            const frame = story.show(story.prepared.timeline.timeOf(45));
            expect(frame.result).toMatchObject({ state: 'closed', price: 0 });
            const [ribbon] = byKind(sceneOf(viewport), 'ribbon');
            expect(ribbon!.exit).toEqual({ index: 44, price: 0 });
            expect(ribbon!.exitFlag).toMatchObject({ text: flag, fill: side === 'long' ? darkTheme.neg : darkTheme.pos });
            expect(viewport.series[0]!.values[44]).toBe(0);
        }
    });

    test('fades the bars after the exit', () => {
        const { chart: story, viewport } = chart();
        story.show(story.prepared.timeline.timeOf(44.99));
        expect(byKind(sceneOf(viewport), 'band').filter((band) => band.layer === 'above')).toEqual([]);
        story.show(story.prepared.timeline.timeOf(52));
        const [veil] = byKind(sceneOf(viewport), 'band').filter((band) => band.layer === 'above');
        expect(veil).toMatchObject({ fromIndex: 44.5, fill: withAlpha(darkTheme.bg, STORY_LOOK.afterExitVeil) });
    });

    test('boxes and labels the setup range, puts the chapter number on the chart, and spotlights what the chapter names', () => {
        const { chart: story, viewport } = chart();
        story.show(story.prepared.timeline.timeOf(30.5));
        // The setup chapter spotlights the range: a veil over the view, the range over it, the rest under it.
        story.show(story.prepared.timeline.timeOf(30));
        const items = sceneOf(viewport);
        const [box] = byKind(items, 'polygon');
        expect(box).toMatchObject({ id: 'range', stroke: darkTheme.accent, layer: 'above' });
        expect(byKind(items, 'text').find((item) => item.id === 'range')?.text).toBe('Range · rule');
        const level = byKind(items, 'segment').find((item) => item.id === 'prior-high')!;
        expect(level).toMatchObject({ layer: 'below', dash: STORY_LOOK.contextDash });
        expect(byKind(items, 'text').some((item) => item.id === 'prior-high')).toBe(false);
        const veil = byKind(items, 'band').find((band) => band.layer === 'above');
        expect(veil?.fill).toBe(withAlpha(darkTheme.bg, STORY_LOOK.spotlightVeil));
        const badge = byKind(items, 'text').find((item) => item.id === 'chapter-badge');
        expect(badge).toMatchObject({ text: '1', at: { index: 7, price: story.prepared.bars[7]!.high }, background: darkTheme.accent });
        // In the holding chapter, with no spotlight, the context level is labeled as context.
        story.show(story.prepared.timeline.timeOf(38));
        expect(byKind(sceneOf(viewport), 'text').find((item) => item.id === 'prior-high')?.text).toBe('Prior high · context');
        expect(byKind(sceneOf(viewport), 'text').find((item) => item.id === 'chapter-badge')?.text).toBe('4');
    });

    test('leaves out a mark of no size that a spotlight takes the label from', () => {
        // The trend regime is known from bar 34; a spotlight on the entry in the holding chapter leaves it out of it.
        const document = storyDocument();
        const chapters = document.storyboard!.chapters.map((chapter) =>
            chapter.title === 'Holding' ? { ...chapter, spotlight: ['execution-0'] } : chapter
        );
        const { chart: story, viewport } = chart({ ...document, storyboard: { chapters } });
        story.show(story.prepared.timeline.timeOf(38));
        const items = sceneOf(viewport);
        // Its band stays, dimmed; its label marker, which is nothing without the label, is gone.
        expect(byKind(items, 'band').some((item) => item.id === 'trend')).toBe(true);
        expect(byKind(items, 'marker').some((item) => item.id === 'trend')).toBe(false);
        expect(() => drawCalls(viewport.scene, story.prepared.bars)).not.toThrow();
    });

    test("anchors the chapter's decision card at its evidence once known", () => {
        const { chart: story } = chart();
        const timeline = story.prepared.timeline;
        expect(story.show(timeline.timeOf(30.5)).card).toBeNull();
        const frame = story.show(timeline.timeOf(31));
        expect(frame.card?.evidence.id).toBe('volume');
        expect(frame.card?.index).toBe(30);
        expect(frame.card?.price).toBe(story.prepared.bars[30]!.high);
        expect(decisionCardPlacement({ x: 600, y: 100, width: 240, height: 120, paneWidth: 800, paneHeight: 400 })).toEqual({
            left: 348,
            top: 40,
            side: 'left'
        });
        expect(decisionCardPlacement({ x: 100, y: 390, width: 240, height: 120, paneWidth: 800, paneHeight: 400 })).toEqual({
            left: 112,
            top: 272,
            side: 'right'
        });
        expect(decisionCardPlacement({ x: 200, y: 300, width: 300, height: 100, paneWidth: 400, paneHeight: 400 })).toEqual({
            left: 50,
            top: 188,
            side: 'above'
        });
    });
});

interface Box {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

const overlaps = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * A frame drawn as a viewport `width` by `height` would draw it: the camera's range across the pane and the bars in
 * view (the forming one as formed) from top to bottom. Returns the flags and the labels kept, as boxes on screen, the
 * bars' boxes from high to low, and the ids of the labels kept.
 */
function drawnFrame(viewport: RecordingViewport, width = 800, height = 500) {
    const range = viewport.range!;
    const bars = viewport.bars;
    const slotWidth = width / (range.to - range.from);
    const x0 = -range.from * slotWidth;
    const shown = bars.filter((_, i) => i >= range.from && i <= range.to);
    const max = Math.max(...shown.map((bar) => bar.high));
    const min = Math.min(...shown.map((bar) => bar.low));
    const priceToY = (price: number) => 20 + ((max - price) / (max - min)) * (height - 40);
    const extentOf = (from: number, to: number, out: { min: number; max: number }) => {
        const inside = bars.slice(Math.max(0, Math.floor(from)), Math.floor(to) + 1);
        if (inside.length === 0) return false;
        out.min = Math.min(...inside.map((bar: Bar) => bar.low));
        out.max = Math.max(...inside.map((bar: Bar) => bar.high));
        return true;
    };
    const labels = new SceneLabels();
    const projection = { x0, slotWidth, priceToY, height, barExtent: extentOf, width, lastIndex: bars.length - 1 };
    const ctx = new RecordingContext();
    for (const layer of ['below', 'above'] as const) {
        renderScene(ctx as unknown as DrawContext, viewport.scene!, projection, {
            fromIndex: range.from,
            toIndex: range.to,
            maxMarkers: 4000,
            layer,
            fontFamily: 'Mono',
            labels
        });
    }
    const flags: Box[] = [];
    for (let k = 0; k < labels.flags.count; k++) {
        flags.push({
            left: labels.flags.lefts[k]!,
            right: labels.flags.rights[k]!,
            top: labels.flags.tops[k]!,
            bottom: labels.flags.bottoms[k]!
        });
    }
    const kept: (Box & { id: string | undefined; text: boolean })[] = [];
    for (let k = 0; k < labels.count; k++) {
        const owner = labels.owners[k]!;
        const left = labels.x0 + labels.lefts[k]!;
        const top = labels.tops[k]!;
        kept.push({
            left,
            right: left + labels.widths[k]!,
            top,
            bottom: top + labels.heights[k]!,
            id: SceneLabels.idOf(viewport.scene!, owner),
            text: labelOwnerIsText(owner) && labelOwnerPosition(owner) >= 0
        });
    }
    const barBoxes: Box[] = bars.map((bar, i) => ({
        left: x0 + (i - 0.5) * slotWidth,
        right: x0 + (i + 0.5) * slotWidth,
        top: priceToY(bar.high),
        bottom: priceToY(bar.low)
    }));
    return { flags, labels: kept, bars: barBoxes, x0, slotWidth, priceToY };
}

describe("a story chart's labels and card", () => {
    test('no label covers a flag or another label, and the badge covers no bar, in any frame', () => {
        for (const finer of [false, true]) {
            const { chart: story, viewport } = chart(storyDocument({ finer }));
            const timeline = story.prepared.timeline;
            let badges = 0;
            for (let time = 0; time <= timeline.duration; time += 211) {
                story.show(time);
                const frame = drawnFrame(viewport);
                for (const label of frame.labels) {
                    for (const flag of frame.flags) expect(overlaps(label, flag)).toBe(false);
                    for (const other of frame.labels) if (other !== label) expect(overlaps(label, other)).toBe(false);
                }
                const badge = frame.labels.find((label) => label.id === 'chapter-badge');
                if (!badge) continue;
                badges++;
                for (const bar of frame.bars.slice(0, viewport.bars.length)) expect(overlaps(badge, bar)).toBe(false);
            }
            // The badge is shown in most frames; it is left out only where it has no free place.
            expect(badges).toBeGreaterThan(Math.floor(timeline.duration / 211 / 2));
        }
    });

    test('the badge tries above its bar, below it, then left at its high and left at its low, keeping clear of bars', () => {
        const { chart: story, viewport } = chart();
        story.show(story.prepared.timeline.timeOf(44.5));
        const badge = byKind(sceneOf(viewport), 'text').find((item) => item.id === 'chapter-badge')!;
        const bar = story.prepared.bars[43]!;
        expect(badge).toMatchObject({
            at: { index: 43, price: bar.high },
            placement: 'above',
            clearOfBars: true,
            priority: STORY_LABEL_PRIORITY.badge,
            fallbacks: [
                { at: { index: 43, price: bar.low }, placement: 'below' },
                { at: { index: 42.5, price: bar.high }, placement: 'left' },
                { at: { index: 42.5, price: bar.low }, placement: 'left' }
            ]
        });
    });

    test("an add's and a trim's labels go over, under, right or left of the mark, ahead of evidence and the badge", () => {
        const { chart: story, viewport } = chart();
        story.show(story.prepared.timeline.timeOf(41));
        const texts = byKind(sceneOf(viewport), 'text');
        const add = texts.find((item) => item.id === 'execution-3')!;
        expect(add).toMatchObject({
            text: 'Add 50 @ ' + story.prepared.price(story.prepared.story.executions[3]!.price),
            placement: 'above'
        });
        expect(add.fallbacks?.map((place) => place.placement)).toEqual(['below', 'right', 'left']);
        expect(add.priority).toBe(STORY_LABEL_PRIORITY.execution);
        // The mark carries no label of its own, so the label can move off it.
        expect(byKind(sceneOf(viewport), 'marker').find((item) => item.id === 'execution-3')?.label).toBeUndefined();
        expect(STORY_LABEL_PRIORITY.execution).toBeGreaterThan(STORY_LABEL_PRIORITY.evidence);
        expect(STORY_LABEL_PRIORITY.evidence).toBeGreaterThan(STORY_LABEL_PRIORITY.badge);
    });

    test("the decision card keeps off the chapter's bars and the newest bars, inside the pane", () => {
        const { chart: story, viewport } = chart();
        const frame = story.show(story.prepared.timeline.timeOf(31));
        const card = frame.card!;
        // The signal chapter is bar 30 alone, and bar 30 is the newest: the newest bars, back from it.
        expect(viewport.bars.length).toBe(31);
        expect(card.avoid.map((bar) => bar.index)).toEqual(Array.from({ length: CARD_CLEAR_BARS }, (_, i) => 31 - CARD_CLEAR_BARS + i));
        for (const bar of card.avoid) {
            expect(bar.high).toBe(viewport.bars[bar.index]!.high);
            expect(bar.low).toBe(viewport.bars[bar.index]!.low);
        }
        const drawn = drawnFrame(viewport);
        const avoid = card.avoid.map((bar) => drawn.bars[bar.index]!);
        const point = { x: drawn.x0 + card.index * drawn.slotWidth, y: drawn.priceToY(card.price) };
        const placement = decisionCardPlacement({ ...point, width: 240, height: 120, paneWidth: 800, paneHeight: 500, avoid });
        const box = { left: placement.left, right: placement.left + 240, top: placement.top, bottom: placement.top + 120 };
        for (const bar of avoid) expect(overlaps(box, bar)).toBe(false);
        expect(box.left).toBeGreaterThanOrEqual(8);
        expect(box.right).toBeLessThanOrEqual(792);
        expect(box.top).toBeGreaterThanOrEqual(8);
        expect(box.bottom).toBeLessThanOrEqual(492);
    });

    test('places a card away from the bars, then on the other side, then above, then below, and least covering last', () => {
        const pane = { width: 240, height: 120, paneWidth: 800, paneHeight: 400 };
        const bars = (from: number, to: number, top: number, bottom: number) =>
            Array.from({ length: (to - from) / 10 }, (_, i) => ({ left: from + i * 10, right: from + i * 10 + 8, top, bottom }));
        // Bars to the right of the point: the card goes left, centered on the point.
        expect(decisionCardPlacement({ x: 600, y: 200, ...pane, avoid: bars(600, 700, 150, 250) })).toEqual({
            left: 348,
            top: 140,
            side: 'left'
        });
        // Bars to the left: the card goes right.
        expect(decisionCardPlacement({ x: 300, y: 200, ...pane, avoid: bars(150, 300, 150, 250) })).toEqual({
            left: 312,
            top: 140,
            side: 'right'
        });
        // Bars under the card beside the point (and no room on the far side): it moves to the nearest free height ...
        expect(decisionCardPlacement({ x: 600, y: 200, ...pane, avoid: bars(340, 700, 180, 400) })).toEqual({
            left: 348,
            top: 48,
            side: 'left'
        });
        // ... and where no height beside the point is free, it goes beyond the bars, by the gap.
        expect(decisionCardPlacement({ x: 600, y: 200, ...pane, avoid: bars(500, 620, 20, 380) })).toEqual({
            left: 248,
            top: 140,
            side: 'left'
        });
        // In a pane too narrow for either side: above the point, centered on it, where that is free ...
        const narrow = { ...pane, paneWidth: 400 };
        expect(decisionCardPlacement({ x: 200, y: 300, ...narrow, avoid: bars(0, 400, 310, 400) })).toEqual({
            left: 80,
            top: 168,
            side: 'above'
        });
        // ... else below it ...
        expect(decisionCardPlacement({ x: 200, y: 250, ...narrow, avoid: bars(0, 400, 0, 200) })).toEqual({
            left: 80,
            top: 262,
            side: 'below'
        });
        // ... and with no place free, the one covering least.
        expect(decisionCardPlacement({ x: 200, y: 200, ...narrow, avoid: bars(0, 400, 0, 300) })).toEqual({
            left: 80,
            top: 212,
            side: 'below'
        });
        expect(() =>
            decisionCardPlacement({ x: 400, y: 100, ...pane, avoid: [{ left: Number.NaN, right: 1, top: 0, bottom: 1 }] })
        ).toThrow('finite edges');
    });

    test('keeps a card off the labels and marks it is given beside the bars, going beyond them when they fill its side', () => {
        const pane = { width: 260, height: 200, paneWidth: 1200, paneHeight: 500 };
        const bars = Array.from({ length: 31 }, (_, i) => ({ left: 300 + i * 10, right: 308 + i * 10, top: 100, bottom: 400 }));
        // A reading's label to the right of the point, as a lit reading on a line has it, and the bars to its left.
        const label = { left: 607, top: 293, right: 800, bottom: 307 };
        // Beside the point the newest bar and the label leave no height free: the card goes beyond the label, a gap off it.
        expect(decisionCardPlacement({ x: 600, y: 300, ...pane, avoid: [...bars, label] })).toEqual({ left: 812, top: 200, side: 'right' });
        // Without the label it stands just past the newest bar, over the label's place.
        expect(decisionCardPlacement({ x: 600, y: 300, ...pane, avoid: bars })).toEqual({ left: 620, top: 200, side: 'right' });
    });

    test('keeps a card off what it explains before the bars: past the bars when a far box is in the way, over bars when it must', () => {
        const card = { width: 260, height: 100, paneWidth: 700, paneHeight: 260, margin: 8 };
        const bars = Array.from({ length: 13 }, (_, i) => ({ left: 380 + i * 13, right: 391 + i * 13, top: 20, bottom: 110 }));
        // A chip at the pane's left edge and a reading's label pushed in from the right edge, by the point at (536, 200).
        const chip = { left: 8, top: 200, right: 100, bottom: 220 };
        const reading = { left: 500, top: 194, right: 676, bottom: 208 };
        const placed = decisionCardPlacement({ x: 536, y: 200, ...card, avoid: bars, keepOff: [chip, reading] });
        // Past the bars, though not past the chip (whose edge, its gap included, it reaches): above the chip, free of all.
        expect(placed).toEqual({ left: 108, top: 88, side: 'left' });
        // With bars across the pane and no free place, it covers bars rather than the reading.
        const tight = { ...card, paneWidth: 560 };
        const wall = Array.from({ length: 40 }, (_, i) => ({ left: 20 + i * 13, right: 31 + i * 13, top: 20, bottom: 250 }));
        const forced = decisionCardPlacement({ x: 536, y: 200, ...tight, avoid: wall, keepOff: [reading] });
        expect(forced).toEqual({ left: 264, top: 82, side: 'left' });
        const covers = (box: { left: number; top: number; right: number; bottom: number }) =>
            Math.min(forced.left + 260, box.right + 12) > Math.max(forced.left, box.left - 12) &&
            Math.min(forced.top + 100, box.bottom + 12) > Math.max(forced.top, box.top - 12);
        expect(covers(reading)).toBe(false);
        expect(wall.some(covers)).toBe(true);
    });

    test("keeps a card off the trade's flags before all else, and covers them last", () => {
        const card = { width: 200, height: 100, paneWidth: 800, paneHeight: 200, margin: 8 };
        const bars = Array.from({ length: 10 }, (_, i) => ({ left: 100 + i * 20, right: 112 + i * 20, top: 120, bottom: 190 }));
        // The entry's flag reaching right from its mast by the newest bar, over and under its line: where the card would go.
        const flag = { left: 290, top: 60, right: 380, bottom: 124 };
        expect(decisionCardPlacement({ x: 300, y: 100, ...card, avoid: bars })).toEqual({ left: 312, top: 50, side: 'right' });
        expect(decisionCardPlacement({ x: 300, y: 100, ...card, avoid: bars, protect: [flag] })).toEqual({
            left: 392,
            top: 50,
            side: 'right'
        });
        // With no place free, it covers bars first, then the marks and labels it explains, the trade's own last.
        const narrow = { width: 200, height: 100, paneWidth: 400, paneHeight: 300, margin: 8 };
        const wall = [{ left: 0, top: 0, right: 400, bottom: 300 }];
        const high = { left: 150, top: 60, right: 250, bottom: 80 };
        const low = { left: 150, top: 200, right: 250, bottom: 220 };
        expect(decisionCardPlacement({ x: 200, y: 150, ...narrow, avoid: wall, keepOff: [low], protect: [high] })).toEqual({
            left: 100,
            top: 162,
            side: 'below'
        });
        expect(decisionCardPlacement({ x: 200, y: 150, ...narrow, avoid: wall, keepOff: [high], protect: [low] })).toEqual({
            left: 100,
            top: 38,
            side: 'above'
        });
    });

    test("a card's frame names the trade's flags, over and under their line, and its executions' labels, as the trade's own", () => {
        const base = storyDocument();
        const chapters = base.storyboard!.chapters.map((chapter) => (chapter.title === 'Entry' ? { ...chapter, card: 'volume' } : chapter));
        const { chart: story, viewport } = chart({ ...base, storyboard: { chapters } });
        const { timeline } = story.prepared;
        // Near the end of the entry's chapter, which holds no pause: the entry bar formed, its flag up.
        const frame = story.show(timeline.starts[2]! + timeline.playMs[2]! * 0.99);
        const clear = frame.card!.clear;
        const entry = story.prepared.story.executions.find((execution) => execution.kind === 'entry')!;
        const ribbon = byKind(sceneOf(viewport), 'ribbon')[0]!;
        const flags = clear.filter((entry) => entry.flips);
        expect(flags).toHaveLength(1);
        const flag = flags[0]!;
        expect(flag).toMatchObject({ pane: 0, index: ribbon.entry.index - 0.5, price: entry.price, left: 0, trade: true });
        expect(flag.top).toBe(-flag.bottom);
        // The flag as the layout draws it lies inside its box, on whichever side of its line it took.
        const drawn = drawnFrame(viewport);
        expect(drawn.flags).toHaveLength(1);
        const x = drawn.x0 + flag.index * drawn.slotWidth;
        const y = drawn.priceToY(flag.price);
        const box = { left: x + flag.left, right: x + flag.right, top: y + flag.top, bottom: y + flag.bottom };
        const shown = drawn.flags[0]!;
        expect([shown.left >= box.left, shown.right <= box.right, shown.top >= box.top, shown.bottom <= box.bottom]).toEqual([
            true,
            true,
            true,
            true
        ]);
        // Every execution's label is the trade's own; nothing else is.
        const executions = byKind(sceneOf(viewport), 'text').filter((item) => item.priority === STORY_LABEL_PRIORITY.execution);
        expect(executions.length).toBeGreaterThan(0);
        for (const item of executions) {
            expect(clear).toContainEqual(expect.objectContaining({ index: item.at.index, price: item.at.price, trade: true }));
        }
        expect(clear.filter((entry) => entry.trade).length).toBe(executions.length + 1);
    });

    test('a card floats over a pane only inside it and over at most its share of the pane', () => {
        const pane = { paneWidth: 300, paneHeight: 400, maxShare: 0.4 };
        // 260 by 180 inside 300 by 400: 39% of the pane.
        expect(decisionCardFits({ width: 260, height: 180, ...pane })).toBe(true);
        // Over the share.
        expect(decisionCardFits({ width: 260, height: 190, ...pane })).toBe(false);
        // Too wide for the pane with its margins, at any share.
        expect(decisionCardFits({ width: 290, height: 20, ...pane, maxShare: 1 })).toBe(false);
        expect(decisionCardFits({ width: 284, height: 20, ...pane, maxShare: 1 })).toBe(true);
        // Too tall: a card in a narrow panel.
        expect(decisionCardFits({ width: 260, height: 330, paneWidth: 300, paneHeight: 200, maxShare: 1 })).toBe(false);
        expect(decisionCardFits({ width: 260, height: 330, paneWidth: 1000, paneHeight: 500, maxShare: 0.4, margin: 0 })).toBe(true);
        expect(() => decisionCardFits({ width: 260, height: Number.NaN, ...pane })).toThrow('finite sizes');
        expect(() => decisionCardFits({ width: 260, height: 100, ...pane, maxShare: 1.5 })).toThrow('from 0 to 1');
    });
});

describe('no look-ahead in what a story chart draws', () => {
    for (const finer of [false, true]) {
        test(`changing everything after the cursor changes nothing given to the viewport or drawn by the scene (${finer ? 'finer bars' : 'path'})`, () => {
            const base = storyDocument({ finer });
            // The holding chapter shows the signal's card too, so a card stands beside bars still forming.
            const chapters = base.storyboard!.chapters.map((chapter) =>
                chapter.title === 'Holding' ? { ...chapter, card: 'volume' } : chapter
            );
            const document: TradeStory = { ...base, storyboard: { chapters } };
            const prepared = prepareStory(parseTradeStory(document));
            const timeline = prepared.timeline;
            let compared = 0;
            for (let time = 0; time <= timeline.duration; time += 397) {
                const original = chart(document);
                const frame = original.chart.show(time);
                const closed = Math.floor(frame.position);
                const changed = chart(changedAfter(document, frame.cursorTime, closed));
                const changedFrame = changed.chart.show(time);
                expect(changedFrame).toEqual(frame);
                expect(changed.viewport.state()).toEqual(original.viewport.state());
                expect(drawCalls(changed.viewport.scene, changed.viewport.bars)).toEqual(
                    drawCalls(original.viewport.scene, original.viewport.bars)
                );
                compared++;
            }
            expect(compared).toBe(Math.floor(timeline.duration / 397) + 1);
        });
    }

    test('a frame is the same however it is reached: played forward, scrubbed back, or shown at once', () => {
        const document = storyDocument({ finer: true });
        const played = chart(document);
        const duration = played.chart.prepared.timeline.duration;
        const times: number[] = [];
        for (let time = 0; time <= duration; time += 16) times.push(time);
        for (let k = 0; k < 40; k++) times.push(Math.round((((k * 7919) % 1000) / 1000) * duration));
        for (const time of times) {
            const frame = played.chart.show(time);
            const fresh = chart(document);
            expect(fresh.chart.show(time)).toEqual(frame);
            expect(played.viewport.state()).toEqual(fresh.viewport.state());
        }
        // Going forward adds bars one at a time; only going back gives the viewport its bars afresh.
        const forward = chart(document);
        for (let time = 0; time <= duration; time += 16) forward.chart.show(time);
        expect(forward.viewport.calls.filter((call) => call === 'setBars').length).toBe(1);
    });

    test('the live result follows storyResultAt at the cursor', () => {
        const { chart: story, viewport } = chart();
        const frame = story.show(story.prepared.timeline.timeOf(40.5));
        expect(frame.result).toEqual(storyResultAt(story.prepared.story, frame.cursorTime, viewport.bars.at(-1)!.close));
    });
});
