import { buildScene, type MarkerItem, type MarkerShape, type SceneItem } from '@tapeplot/core';
import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, withAlpha } from '@tapeplot/web';
import { dailyBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// Markers that grow with the slot width, on daily candles: every shape above and below its bar, labeled,
// a stack of growing markers with a fixed one outside them, a square inside its bar, a marker that is only a
// label, one with a larger maxRadius and one of fixed size beside them. The markers sit on the last 30 of 160
// bars. ?spacing=narrow shows every bar, at about ten pixels a bar, where the markers keep their radius;
// ?spacing=wide (the default) shows the last 30, at about fifty, where they have grown.

const BAR_COUNT = 160;
const SHOWN = 30;
const query = new URLSearchParams(location.search);
const spacing = query.get('spacing') ?? 'wide';
const theme = darkTheme;
const blue = '#5B9BF0';
const violet = '#B18CF2';

try {
    if (spacing !== 'narrow' && spacing !== 'wide') throw new Error(`?spacing must be narrow or wide, got "${spacing}"`);
    const bars = dailyBars(BAR_COUNT);
    const first = BAR_COUNT - SHOWN;
    const labelBackground = withAlpha(theme.bg, 0.8);
    /** A marker that grows from a radius of 4 to 12, on bar `offset` of the last 30. */
    const growing = (offset: number, bar: 'above' | 'below' | 'inside', shape: MarkerShape, fill: string, text?: string): MarkerItem => ({
        kind: 'marker',
        at: { index: first + offset, bar },
        shape,
        radius: 4,
        maxRadius: 12,
        fill,
        ...(text === undefined ? {} : { label: { text, color: fill, weight: 'medium' as const, background: labelBackground } })
    });
    const items: SceneItem[] = [
        growing(2, 'above', 'circle', blue, 'Circle'),
        growing(4, 'below', 'square', violet, 'Square'),
        growing(6, 'below', 'triangleUp', theme.up, 'Up'),
        growing(8, 'above', 'triangleDown', theme.down, 'Down'),
        growing(10, 'below', 'arrowUp', theme.up, 'Long'),
        growing(12, 'above', 'arrowDown', theme.down, 'Exit'),
        // A stack: two growing markers nearest the bar, then a marker of fixed size outside them.
        growing(15, 'above', 'circle', blue),
        growing(15, 'above', 'square', violet),
        { kind: 'marker', at: { index: first + 15, bar: 'above' }, shape: 'circle', radius: 4, fill: theme.accent },
        growing(18, 'inside', 'square', theme.muted),
        // Only a label: it stays one, whatever maxRadius says.
        {
            kind: 'marker',
            at: { index: first + 21, bar: 'above' },
            shape: 'circle',
            radius: 0,
            maxRadius: 12,
            fill: theme.muted,
            label: { text: 'label only', color: theme.muted, size: 'small' }
        },
        // A larger maxRadius, which grows past 12 to its share of the slot, labeled to the right.
        {
            kind: 'marker',
            at: { index: first + 24, bar: 'below' },
            shape: 'circle',
            radius: 4,
            maxRadius: 24,
            fill: theme.accent,
            label: { text: 'Wide', color: theme.accent, placement: 'right', background: labelBackground }
        },
        // A marker of fixed size, for comparison.
        {
            kind: 'marker',
            at: { index: first + 27, bar: 'below' },
            shape: 'circle',
            radius: 4,
            fill: blue,
            label: { text: 'Fixed', color: blue }
        }
    ];
    document.body.style.background = theme.bg;
    const viewport = createCanvasViewport({
        container: chartElement(),
        theme,
        barIntervalSeconds: 86_400,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY
    });
    viewport.setBars(bars);
    viewport.setScene(0, buildScene(items));
    if (spacing === 'wide') viewport.setVisibleRange({ from: first - 0.5, to: BAR_COUNT - 0.5 });
    window.tapeplotViewport = viewport;
    await markReady();
} catch (error) {
    markFailed(error);
}
