import { BarSeries, buildScene, type Bar, type SceneItem } from '@tapeplot/core';
import { hitTestScene } from '@tapeplot/core/internal';
import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, lightTheme, withAlpha, type ChartTheme } from '@tapeplot/web';
import { sceneTextMeasure } from '@tapeplot/web/internal';
import { syntheticBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// Every kind of scene item drawn by the canvas renderer, repeated for each day of bars: labeled entry and
// exit arrows, a stack of three markers on one bar, squares, text-only swing labels, dashed, dotted and
// long-dashed levels named at their ends, a projected wedge, and a named zone.
// ?bars=23400 shows three months (390 one-minute bars a day), where labels thin out; ?theme=light switches theme.

declare global {
    interface Window {
        /** The id of the scene item under a point of the main pane, in CSS pixels from its top left, or null. */
        tapeplotSceneHit?: (x: number, y: number, tolerance?: number) => string | null;
    }
}

const SESSION = 390;
const query = new URLSearchParams(location.search);
const theme: ChartTheme = query.get('theme') === 'light' ? lightTheme : darkTheme;
const barCount = Number(query.get('bars') ?? SESSION);

function dayMarkerItems(
    day: number,
    at: (offset: number) => number,
    highest: number,
    lowest: number,
    labelBackground: string
): SceneItem[] {
    return [
        // A long trade and a short one: arrows on the bars with their side as a label.
        {
            kind: 'marker',
            id: `long-entry-${day}`,
            at: { index: at(40), bar: 'below' },
            shape: 'arrowUp',
            radius: 5,
            fill: theme.up,
            label: { text: 'Long', color: theme.up, weight: 'medium', background: labelBackground }
        },
        {
            kind: 'marker',
            id: `long-exit-${day}`,
            at: { index: at(130), bar: 'above' },
            shape: 'arrowDown',
            radius: 5,
            fill: theme.down,
            label: { text: 'Exit', color: theme.text, background: labelBackground }
        },
        {
            kind: 'marker',
            id: `short-entry-${day}`,
            at: { index: at(200), bar: 'above' },
            shape: 'arrowDown',
            radius: 5,
            fill: theme.down,
            label: { text: 'Short', color: theme.down, weight: 'medium', background: labelBackground }
        },
        {
            kind: 'marker',
            id: `short-exit-${day}`,
            at: { index: at(290), bar: 'below' },
            shape: 'arrowUp',
            radius: 5,
            fill: theme.up,
            label: { text: 'Exit', color: theme.text, background: labelBackground }
        },

        // Three sources on one bar, stacked outward in the order given; two name themselves to the side to keep the stack short.
        {
            kind: 'marker',
            id: `stack-1-${day}`,
            at: { index: at(165), bar: 'above' },
            shape: 'arrowDown',
            radius: 4,
            fill: theme.accent,
            label: { text: 'C', color: theme.accent, size: 'small', weight: 'medium', background: labelBackground }
        },
        {
            kind: 'marker',
            id: `stack-2-${day}`,
            at: { index: at(165), bar: 'above' },
            shape: 'circle',
            radius: 3.5,
            fill: '#5B9BF0',
            label: { text: 'Funding', color: '#5B9BF0', size: 'small', placement: 'right', background: labelBackground }
        },
        {
            kind: 'marker',
            id: `stack-3-${day}`,
            at: { index: at(165), bar: 'above' },
            shape: 'square',
            radius: 3.5,
            fill: '#B18CF2',
            label: { text: 'Focus', color: '#B18CF2', size: 'small', placement: 'right', background: labelBackground }
        },

        // Squares centered in their bars, and a candle pattern's name on a square below another bar.
        { kind: 'marker', id: `square-a-${day}`, at: { index: at(235), bar: 'inside' }, shape: 'square', radius: 2.5, fill: theme.muted },
        { kind: 'marker', id: `square-b-${day}`, at: { index: at(245), bar: 'inside' }, shape: 'square', radius: 2.5, fill: theme.muted },
        {
            kind: 'marker',
            id: `pattern-${day}`,
            at: { index: at(255), bar: 'below' },
            shape: 'square',
            radius: 3,
            fill: theme.muted,
            label: { text: 'Engulfing', color: theme.muted, size: 'small', background: labelBackground }
        },

        // Swing labels with no shape of their own.
        {
            kind: 'marker',
            id: `swing-high-${day}`,
            at: { index: at(highest), bar: 'above' },
            shape: 'circle',
            radius: 0,
            fill: theme.muted,
            label: { text: 'high', color: theme.muted, size: 'small' },
            priority: 1
        },
        {
            kind: 'marker',
            id: `swing-low-${day}`,
            at: { index: at(lowest), bar: 'below' },
            shape: 'circle',
            radius: 0,
            fill: theme.muted,
            label: { text: 'low', color: theme.muted, size: 'small' },
            priority: 1
        }
    ];
}

function dayLevelItems(
    day: number,
    at: (offset: number) => number,
    labelBackground: string,
    spec: { id: string; from: number; to: number; price: number; color: string; dash: 'dashed' | 'dotted' | 'longDashed'; name: string }
): SceneItem[] {
    return [
        {
            kind: 'segment',
            id: `${spec.id}-${day}`,
            from: { index: at(spec.from), price: spec.price },
            to: { index: at(spec.to), price: spec.price },
            stroke: spec.color,
            width: 1,
            dash: spec.dash
        },
        {
            kind: 'text',
            id: `${spec.id}-name-${day}`,
            at: { index: at(spec.to), price: spec.price },
            text: spec.name,
            color: spec.color,
            size: 'small',
            background: labelBackground
        }
    ];
}

/** The items for the day whose first bar is `start`; ids end with the day so a test can name one. */
function dayItems(bars: readonly Bar[], start: number, day: number): SceneItem[] {
    const bar = (offset: number): Bar => {
        const found = bars[start + offset];
        if (!found) throw new Error(`The fixture has no bar ${start + offset}`);
        return found;
    };
    let highest = 0;
    let lowest = 0;
    for (let offset = 0; offset < SESSION; offset++) {
        if (bar(offset).high > bar(highest).high) highest = offset;
        if (bar(offset).low < bar(lowest).low) lowest = offset;
    }
    const at = (offset: number) => start + offset;
    // A backing in the page color keeps text legible where it crosses bars.
    const labelBackground = withAlpha(theme.bg, 0.8);
    const close = (offset: number) => bar(offset).close;
    const dayHigh = bar(highest).high;
    const dayLow = bar(lowest).low;
    const zoneTop = Math.max(bar(70).high, bar(100).high) + 0.25;
    const zoneBottom = Math.min(bar(70).low, bar(100).low) - 0.35;
    const wedgeBase = close(330);
    return [
        // A zone under the bars, named along its top edge.
        {
            kind: 'rect',
            id: `zone-${day}`,
            from: { index: at(62), price: zoneTop },
            to: { index: at(112), price: zoneBottom },
            fill: withAlpha(theme.accent, 0.12),
            layer: 'below'
        },
        {
            kind: 'text',
            id: `zone-name-${day}`,
            at: { index: at(87), price: zoneTop },
            text: 'DB Cup',
            color: theme.accent,
            size: 'small',
            weight: 'medium',
            placement: 'below',
            background: labelBackground
        },
        ...dayMarkerItems(day, at, highest, lowest, labelBackground),
        // Levels in each dash, named at their right ends. The target sits near the day's high and the fib at
        // the middle of its range, so the target stays well above the fib whatever the bars.
        ...dayLevelItems(day, at, labelBackground, {
            id: 'stop',
            from: 40,
            to: 300,
            price: close(40) - 1.2,
            color: theme.down,
            dash: 'dashed',
            name: 'Stop'
        }),
        ...dayLevelItems(day, at, labelBackground, {
            id: 'target',
            from: 40,
            to: 300,
            price: dayLow + (dayHigh - dayLow) * 0.85,
            color: theme.up,
            dash: 'dotted',
            name: 'Target'
        }),
        ...dayLevelItems(day, at, labelBackground, {
            id: 'fib',
            from: 140,
            to: 320,
            price: (dayHigh + dayLow) / 2,
            color: theme.muted,
            dash: 'longDashed',
            name: 'Fib 0.5'
        }),

        // A projected wedge with a dashed outline.
        {
            kind: 'polygon',
            id: `wedge-${day}`,
            points: [
                { index: at(330), price: wedgeBase + 0.9 },
                { index: at(386), price: wedgeBase + 0.3 },
                { index: at(386), price: wedgeBase - 0.1 },
                { index: at(330), price: wedgeBase - 0.9 }
            ],
            fill: withAlpha('#5B9BF0', 0.16),
            stroke: '#5B9BF0',
            width: 1,
            dash: 'dashed'
        },
        {
            kind: 'text',
            id: `wedge-name-${day}`,
            at: { index: at(358), price: wedgeBase + 0.6 },
            text: 'Wedge',
            color: '#5B9BF0',
            size: 'small',
            placement: 'above',
            background: labelBackground
        }
    ];
}

try {
    if (!Number.isInteger(barCount) || barCount < SESSION || barCount % SESSION !== 0) {
        throw new Error(`?bars must be a whole number of days of ${SESSION} bars, got "${query.get('bars')}"`);
    }
    const bars = syntheticBars(barCount);
    const items: SceneItem[] = [];
    for (let day = 0; day * SESSION < barCount; day++) items.push(...dayItems(bars, day * SESSION, day));
    document.body.style.background = theme.bg;
    const viewport = createCanvasViewport({
        container: chartElement(),
        theme,
        barIntervalSeconds: 60,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY
    });
    viewport.setBars(bars);
    const scene = buildScene(items);
    viewport.setScene(0, scene);

    // The page answers hit tests through the core with what the frame drew from: the same scene, view,
    // scale and bars, and widths from the same cache of measured text.
    const series = new BarSeries();
    series.setBars(bars);
    const measureCanvas = document.createElement('canvas').getContext('2d');
    if (!measureCanvas) throw new Error('The page could not make a 2D context to measure text with');
    const measureText = sceneTextMeasure(measureCanvas, AXIS_FONT_FAMILY);
    window.tapeplotSceneHit = (x, y, tolerance = 3) => {
        const coordinates = viewport.coordinates(0);
        const range = viewport.visibleRange();
        const x0 = coordinates.indexToX(0);
        const slotWidth = coordinates.slotWidth();
        if (!range || x0 === null || slotWidth === null) throw new Error('The chart has no view to hit test');
        const priceToY = (price: number): number => {
            const placed = coordinates.priceToY(price);
            if (placed === null) throw new Error('The main pane has no price scale');
            return placed;
        };
        return hitTestScene(
            scene,
            { x0, slotWidth, priceToY, height: coordinates.size().height, barExtent: (from, to, out) => series.extent(from, to, out) },
            x,
            y,
            { fromIndex: range.from, toIndex: range.to, maxMarkers: 4000, tolerance, measureText }
        );
    };
    window.tapeplotViewport = viewport;
    await markReady();
} catch (error) {
    markFailed(error);
}
