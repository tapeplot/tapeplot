import { beforeAll, describe, expect, test } from 'bun:test';
import { buildScene, MAX_FLAGGED_RIBBONS, SceneLabels, type RibbonItem, type SceneGeometry } from '@tapeplot/core';
import { hitTestScene } from '@tapeplot/core/internal';
import { RIBBON_FLAG_SIZES } from '../src/scene/drawRibbons';
import { renderScene, type DrawContext } from '../src/scene/renderScene';
import { CHROME } from '../src/theme/tokens';
import { installRecordingPath, RecordingContext } from './recordingContext';

beforeAll(installRecordingPath);

const asContext = (ctx: RecordingContext): DrawContext => ctx as unknown as DrawContext;
/** Prices 90 to 130 over a pane 400 pixels tall. */
const priceToY = (price: number): number => 400 - (price - 90) * 10;
const style = { fill: 'rgba(244,183,64,0.1)', line: '#F4B740' };

function ribbon(entry: number, exit: number, entryPrice: number, exitPrice: number, changes: Partial<RibbonItem> = {}): RibbonItem {
    return {
        kind: 'ribbon',
        entry: { index: entry, price: entryPrice },
        exit: { index: exit, price: exitPrice },
        side: 'long',
        ...style,
        entryFlag: { text: `L ${entryPrice}`, fill: '#F4B740', ink: '#1A1200' },
        exitFlag: { text: '+1.0%', fill: '#22C7A0', ink: '#0A0D12' },
        ...changes
    };
}

/** Bars whose highs and lows lie between 100 and 110, or `bars` when given. */
function geometry(slotWidth: number, bars = { min: 100, max: 110 }): SceneGeometry {
    return {
        x0: 0,
        slotWidth,
        priceToY,
        height: 400,
        width: 600,
        barExtent: (_from, _to, out) => {
            out.min = bars.min;
            out.max = bars.max;
            return true;
        }
    };
}

function draw(items: RibbonItem[], view: SceneGeometry, toIndex = 59) {
    const scene = buildScene(items);
    const labels = new SceneLabels();
    const ctx = new RecordingContext();
    const options = { fromIndex: 0, toIndex, maxMarkers: 100, fontFamily: 'monospace', labels };
    const below = renderScene(asContext(ctx), scene, view, { ...options, layer: 'below' });
    const above = renderScene(asContext(ctx), scene, view, { ...options, layer: 'above' });
    return { scene, labels, flags: labels.flags, below, above, ctx };
}

describe('a trade ribbon', () => {
    test("tints its span from the entry bar's slot to the exit bar's, the pane's full height, under the bars", () => {
        const { ctx, below } = draw([ribbon(10, 20, 98, 104)], geometry(10));
        expect(below.ribbons).toBe(1);
        const at = ctx.log.findIndex((call) => call[0] === 'fill' && call[1] === style.fill);
        expect(ctx.log[at + 1]).toEqual(['rect', 95, 0, 110, 400]);
    });

    test('two overlapping ribbons tint once where they overlap, as one run', () => {
        const { ctx } = draw([ribbon(10, 20, 98, 104), ribbon(15, 30, 99, 103)], geometry(10));
        const at = ctx.log.findIndex((call) => call[0] === 'fill' && call[1] === style.fill);
        expect(ctx.log[at + 1]).toEqual(['rect', 95, 0, 210, 400]);
        expect(ctx.log[at + 2]?.[0]).not.toBe('rect');
    });

    test('draws a hairline one device pixel tall at each price across its span', () => {
        const { ctx } = draw([ribbon(10, 20, 98, 104)], geometry(10));
        const at = ctx.log.findIndex((call) => call[0] === 'fill' && call[1] === style.line);
        expect(ctx.log.slice(at + 1, at + 3)).toEqual([
            ['rect', 95, priceToY(98), 110, 1],
            ['rect', 95, priceToY(104), 110, 1]
        ]);
    });

    test("a long trade's entry flag hangs under its line and its exit flag over it, clear of the bars, inside the pane", () => {
        // The bars lie between 100 and 110; the entry at 98 is under them and the exit at 112 over them.
        const { flags, above } = draw([ribbon(10, 20, 98, 112)], geometry(10));
        expect(above.flags).toBe(2);
        const byEnd = new Map(Array.from({ length: flags.count }, (_, k) => [flags.exits[k] === 1 ? 'exit' : 'entry', k]));
        const entry = byEnd.get('entry')!;
        const exit = byEnd.get('exit')!;
        expect(flags.tops[entry]).toBe(priceToY(98) + RIBBON_FLAG_SIZES.offset);
        expect(flags.bottoms[exit]).toBe(priceToY(112) - RIBBON_FLAG_SIZES.offset);
        // On masts at the ribbon's edges, reaching into it.
        expect(flags.masts[entry]).toBe(95);
        expect(flags.directions[entry]).toBe(1);
        expect(flags.masts[exit]).toBe(205);
        expect(flags.directions[exit]).toBe(-1);
    });

    test('a flag that would cover the bars on its own side goes to the other side where that is clear', () => {
        // A long entry at 112, over bars between 100 and 110: under its line it would cover them.
        const { flags } = draw([ribbon(10, 20, 112, 125, { exitFlag: undefined })], geometry(10));
        expect(flags.count).toBe(1);
        expect(flags.bottoms[0]).toBe(priceToY(112) - RIBBON_FLAG_SIZES.offset);
    });

    test('flags never cover one another; of two that would, the later exit keeps its place', () => {
        const { flags } = draw([ribbon(10, 20, 98, 112), ribbon(11, 21, 98, 112)], geometry(10));
        for (let a = 0; a < flags.count; a++) {
            for (let b = a + 1; b < flags.count; b++) {
                const apart =
                    flags.rights[a]! < flags.lefts[b]! ||
                    flags.rights[b]! < flags.lefts[a]! ||
                    flags.bottoms[a]! < flags.tops[b]! ||
                    flags.bottoms[b]! < flags.tops[a]!;
                expect(apart).toBe(true);
            }
        }
        // The later ribbon's exit flag is first and sits where its own side asks.
        expect(flags.ribbons[0]).toBe(1);
        expect(flags.exits[0]).toBe(1);
        expect(flags.bottoms[0]).toBe(priceToY(112) - RIBBON_FLAG_SIZES.offset);
    });

    test('a flag that would cross the pane edge reaches out of its ribbon instead, and one with no room is left out', () => {
        const view = { ...geometry(10), width: 210 };
        const { flags } = draw([ribbon(10, 20, 98, 112)], view, 20);
        const exit = Array.from({ length: flags.count }, (_, k) => k).find((k) => flags.exits[k] === 1)!;
        // The exit flag reaches left into the ribbon from its mast at 205.
        expect(flags.directions[exit]).toBe(-1);
        const entry = Array.from({ length: flags.count }, (_, k) => k).find((k) => flags.exits[k] === 0)!;
        expect(flags.rights[entry]).toBeLessThanOrEqual(210);
        // At the very top of the pane, with no room above or below: no flag.
        const tight = draw([ribbon(10, 20, 129.5, 129.8, { entryFlag: undefined })], { ...geometry(10), height: 20 });
        expect(tight.flags.count).toBe(0);
    });

    test(`flags are drawn only while at most ${MAX_FLAGGED_RIBBONS} ribbons are in view`, () => {
        const many = Array.from({ length: MAX_FLAGGED_RIBBONS + 1 }, (_, i) => ribbon(i * 4, i * 4 + 2, 98, 112));
        const crowded = draw(many, geometry(1), many.length * 4);
        expect(crowded.above.flags).toBe(0);
        const fewer = draw(many.slice(0, MAX_FLAGGED_RIBBONS), geometry(1), many.length * 4);
        expect(fewer.above.flags).toBeGreaterThan(0);
    });

    test('names its trade under the pointer, on a flag or anywhere in its span', () => {
        const { scene, labels, flags } = draw([ribbon(10, 20, 98, 112, { id: 'trade' })], geometry(10));
        const options = { fromIndex: 0, toIndex: 59, maxMarkers: 100, tolerance: 0, drawnLabels: labels };
        const k = 0;
        const onFlag = hitTestScene(scene, geometry(10), (flags.lefts[k]! + flags.rights[k]!) / 2, flags.tops[k]! + 4, options);
        expect(onFlag).toBe('trade');
        expect(hitTestScene(scene, geometry(10), 150, 10, options)).toBe('trade');
        expect(hitTestScene(scene, geometry(10), 300, 10, options)).toBeNull();
    });

    /** A trade entered at bar `entry` and not yet closed. */
    function open(entry: number, entryPrice: number, changes: Partial<RibbonItem> = {}): RibbonItem {
        const { exit: _exit, exitFlag: _exitFlag, ...entered } = ribbon(entry, entry, entryPrice, entryPrice, changes);
        return entered;
    }

    test("an open trade tints from its entry bar's slot through the last bar's, with the entry's hairline and flag alone", () => {
        const { ctx, below, above, flags } = draw([open(10, 98)], { ...geometry(10), lastIndex: 40 });
        expect(below.ribbons).toBe(1);
        const tint = ctx.log.findIndex((call) => call[0] === 'fill' && call[1] === style.fill);
        expect(ctx.log[tint + 1]).toEqual(['rect', 95, 0, 310, 400]);
        const line = ctx.log.findIndex((call) => call[0] === 'fill' && call[1] === style.line);
        expect(ctx.log[line + 1]).toEqual(['rect', 95, priceToY(98), 310, 1]);
        expect(ctx.log[line + 2]?.[0]).not.toBe('rect');
        expect(above.flags).toBe(1);
        expect(flags.exits[0]).toBe(0);
        expect(flags.masts[0]).toBe(95);
    });

    test('an open trade follows the last bar, runs to the edge of the view when it is not known, and is hit only where it is drawn', () => {
        const view = { ...geometry(10), lastIndex: 40 };
        const later = draw([open(10, 98, { id: 'open' })], { ...view, lastIndex: 41 });
        const tint = later.ctx.log.findIndex((call) => call[0] === 'fill' && call[1] === style.fill);
        expect(later.ctx.log[tint + 1]).toEqual(['rect', 95, 0, 320, 400]);
        const unknown = draw([open(10, 98)], geometry(10), 30);
        const edge = unknown.ctx.log.findIndex((call) => call[0] === 'fill' && call[1] === style.fill);
        expect(unknown.ctx.log[edge + 1]).toEqual(['rect', 95, 0, 210, 400]);
        const { scene, labels } = draw([open(10, 98, { id: 'open' })], view);
        const options = { fromIndex: 0, toIndex: 59, maxMarkers: 100, tolerance: 0, drawnLabels: labels };
        expect(hitTestScene(scene, view, 300, 10, options)).toBe('open');
        expect(hitTestScene(scene, view, 410, 10, options)).toBeNull();
    });

    test('an open trade that entered left of the view, among many short trades, is still found and drawn', () => {
        const short = Array.from({ length: 40 }, (_, i) =>
            ribbon(20 + i * 3, 21 + i * 3, 98, 112, { entryFlag: undefined, exitFlag: undefined })
        );
        const scene = buildScene([open(5, 98), ...short]);
        // The short trades keep the range query's reach back to two bars, so the open trade is found through its own list.
        expect(scene.ribbons.maxSpan).toBe(2);
        // The view shows bars 100 to 159; the open trade entered at bar 5 and runs through the last bar, 200.
        const view = { ...geometry(10), x0: -1000, lastIndex: 200 };
        const ctx = new RecordingContext();
        const stats = renderScene(asContext(ctx), scene, view, { fromIndex: 100, toIndex: 159, maxMarkers: 100, layer: 'below' });
        const shortInView = short.filter((item) => item.exit!.index + 0.5 >= 100 && item.entry.index - 0.5 <= 159).length;
        expect(stats.ribbons).toBe(1 + shortInView);
        // One run: the open trade's span covers the short ones, from its entry slot to the last bar's.
        const tint = ctx.log.findIndex((call) => call[0] === 'fill' && call[1] === style.fill);
        expect(ctx.log[tint + 1]).toEqual(['rect', 4.5 * 10 - 1000, 0, (200.5 - 4.5) * 10, 400]);
    });

    test('the flag sizes are the theme tokens', () => {
        expect(RIBBON_FLAG_SIZES).toEqual({
            height: CHROME.flagHeight,
            notch: CHROME.flagNotch,
            padding: CHROME.flagPadding,
            offset: CHROME.flagOffset
        });
    });
});
