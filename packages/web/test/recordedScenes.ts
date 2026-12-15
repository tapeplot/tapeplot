import { TimeIndex, buildScene, type SceneItem, type SceneLayer } from '@tapeplot/core';
import { renderScene, type RenderSceneStats } from '../src/scene/renderScene';
import { RecordingContext, type RecordedCall } from './recordingContext';

/**
 * Draw calls Tapeplot's scene renderer makes for scenes of bands, rects, segments and markers, recorded in
 * recordedDrawCalls.json; the test checks such scenes still draw with exactly those calls. To record them again after an
 * intended change to what the renderer draws, run `TAPEPLOT_RECORD=1 bun test packages/web/test/renderScene.test.ts`.
 */

/** A Park-Miller generator, so the scenes are the same on every run. */
const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

interface RecordedCase {
    name: string;
    items: SceneItem[];
    x0: number;
    slotWidth: number;
    fromIndex: number;
    toIndex: number;
    maxMarkers: number;
    maxShapes?: number;
}

const priceToY = (price: number): number => 400 - (price - 90) * 12.5;

function ribbons(): SceneItem[] {
    const times = Array.from({ length: 400 }, (_, i) => i * 60);
    const random = seeded(41);
    const trades = Array.from({ length: 12 }, () => {
        const entry = Math.floor(random() * 300);
        const exit = entry + 5 + Math.floor(random() * 80);
        return {
            side: random() < 0.5 ? ('long' as const) : ('short' as const),
            entryTime: entry * 60,
            entryPrice: 95 + random() * 20,
            exitTime: exit * 60,
            exitPrice: 95 + random() * 20
        };
    });
    // Each trade drawn from plain items: a tinted rect between entry and exit, a hairline at the entry price, and a dot
    // at each end.
    const timeIndex = new TimeIndex(times, 60);
    return trades.flatMap((trade): SceneItem[] => {
        const entry = { index: timeIndex.indexOf(trade.entryTime), price: trade.entryPrice };
        const exit = { index: timeIndex.indexOf(trade.exitTime), price: trade.exitPrice };
        const profit = trade.side === 'long' ? trade.exitPrice >= trade.entryPrice : trade.entryPrice >= trade.exitPrice;
        return [
            { kind: 'rect', from: entry, to: exit, fill: profit ? 'rgba(34,199,160,0.18)' : 'rgba(242,105,92,0.18)', layer: 'below' },
            { kind: 'segment', from: entry, to: { index: exit.index, price: entry.price }, stroke: '#F4B740', width: 1.5 },
            { kind: 'marker', at: entry, shape: 'circle', radius: 4, fill: '#F4B740' },
            { kind: 'marker', at: exit, shape: 'circle', radius: 4, fill: '#F4B740' }
        ];
    });
}

function markers(count: number, seed: number): SceneItem[] {
    const random = seeded(seed);
    const shapes = ['circle', 'triangleUp', 'triangleDown'] as const;
    return Array.from({ length: count }, () => ({
        kind: 'marker' as const,
        at: { index: Math.floor(random() * 2000) / 2, price: 90 + random() * 30 },
        shape: shapes[Math.floor(random() * 3)]!,
        radius: 2 + Math.floor(random() * 4),
        fill: random() < 0.5 ? '#22C7A0' : '#F2695C'
    }));
}

function shapes(count: number, seed: number): SceneItem[] {
    const random = seeded(seed);
    const items: SceneItem[] = [];
    for (let i = 0; i < count; i++) {
        const start = Math.floor(random() * 8000) / 8;
        const span = random() < 0.1 ? Math.floor(random() * 400) / 8 : Math.floor(random() * 12) / 8;
        const price = 90 + random() * 30;
        const layer: SceneLayer = random() < 0.5 ? 'below' : 'above';
        items.push(
            random() < 0.5
                ? {
                      kind: 'rect',
                      from: { index: start, price },
                      to: { index: start + span, price: price + random() * 4 },
                      fill: random() < 0.5 ? 'p' : 'l',
                      layer
                  }
                : {
                      kind: 'segment',
                      from: { index: start, price },
                      to: { index: start + span, price: price - random() * 4 },
                      stroke: random() < 0.5 ? 's' : 't',
                      width: random() < 0.5 ? 1 : 1.5,
                      layer
                  }
        );
    }
    return items;
}

function bands(): SceneItem[] {
    const items: SceneItem[] = [];
    for (let day = 0; day < 6; day++) {
        items.push({ kind: 'band', fromIndex: day * 100 - 0.5, toIndex: day * 100 + 29.5, fill: 'pre' });
        items.push({ kind: 'band', fromIndex: day * 100 + 79.5, toIndex: day * 100 + 99.5, fill: 'post', layer: 'above' });
    }
    return items;
}

export const RECORDED_CASES: readonly RecordedCase[] = [
    { name: 'empty', items: [], x0: 0, slotWidth: 4, fromIndex: 0, toIndex: 100, maxMarkers: 4000 },
    { name: 'ribbons', items: ribbons(), x0: -20, slotWidth: 3, fromIndex: 6, toIndex: 400, maxMarkers: 4000 },
    { name: 'markers exact', items: markers(300, 7), x0: -100, slotWidth: 1.3, fromIndex: 70, toIndex: 900, maxMarkers: 4000 },
    { name: 'markers merged', items: markers(3000, 9), x0: 5, slotWidth: 0.6, fromIndex: -8, toIndex: 1000, maxMarkers: 500 },
    { name: 'shapes exact', items: shapes(200, 13), x0: -300, slotWidth: 2.5, fromIndex: 120, toIndex: 600, maxMarkers: 4000 },
    {
        name: 'shapes merged',
        items: shapes(3000, 17),
        x0: 0,
        slotWidth: 0.9,
        fromIndex: 0,
        toIndex: 1000,
        maxMarkers: 4000,
        maxShapes: 100
    },
    { name: 'bands', items: [...bands(), ...markers(20, 3)], x0: 10, slotWidth: 2, fromIndex: -5, toIndex: 590, maxMarkers: 4000 },
    {
        name: 'everything merged',
        items: [...ribbons(), ...markers(2000, 21), ...shapes(2000, 23), ...bands()],
        x0: 3,
        slotWidth: 0.7,
        fromIndex: -4,
        toIndex: 1100,
        maxMarkers: 300
    }
];

export interface Recording {
    name: string;
    calls: RecordedCall[];
    stats: RenderSceneStats[];
}

/** Draws every case, below then above, into a recording context. */
export function recordCases(): Recording[] {
    return RECORDED_CASES.map((entry) => {
        const scene = buildScene(entry.items);
        const ctx = new RecordingContext();
        const stats = (['below', 'above'] as const).map((layer) =>
            renderScene(
                ctx,
                scene,
                { x0: entry.x0, slotWidth: entry.slotWidth, priceToY, height: 480 },
                {
                    fromIndex: entry.fromIndex,
                    toIndex: entry.toIndex,
                    maxMarkers: entry.maxMarkers,
                    ...(entry.maxShapes === undefined ? {} : { maxShapes: entry.maxShapes }),
                    layer
                }
            )
        );
        return { name: entry.name, calls: ctx.log, stats };
    });
}
