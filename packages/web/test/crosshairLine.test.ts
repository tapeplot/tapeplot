import { beforeAll, describe, expect, test } from 'bun:test';
import { TickRank } from '@tapeplot/core/internal';
import type { DrawContext } from '../src/scene/renderScene';
import { renderFrame, type Frame } from '../src/renderer/frame';
import { CHROME, contrastRatio, darkTheme, lightTheme, MIN_TEXT_CONTRAST, type ChartTheme } from '../src/theme/tokens';
import { installRecordingPath, RecordingContext, type RecordedCall } from './recordingContext';

beforeAll(installRecordingPath);

/** One pane with no scale yet, a price label, a time label and the crosshair's vertical line at x = 50. */
function frameWith(theme: ChartTheme): Frame {
    return {
        width: 200,
        height: 100,
        pixelRatio: 1,
        paneWidth: 150,
        timeAxisTop: 80,
        theme,
        fontFamily: 'monospace',
        view: { from: 0, slotWidth: 10 },
        lastIndex: -1,
        timeTicks: [{ index: 10, x: 100, label: '10:00', rank: TickRank.hour, major: false }],
        panes: [
            {
                top: 0,
                height: 80,
                scale: null,
                priceLabels: [{ at: 40, text: '1.00' }],
                bars: null,
                series: [],
                levels: [],
                lastPrice: null,
                seriesTags: [],
                crosshairDots: [],
                scene: null
            }
        ],
        maxMarkers: 100,
        sessions: null,
        periods: null,
        crosshair: { x: 50, timeText: '09:30', level: null }
    };
}

/** The fill and opacity each call was drawn in, beside the call. */
function drawnFills(log: readonly RecordedCall[]): { call: RecordedCall; fill: string; alpha: number }[] {
    let fill = '';
    let alpha = 1;
    const drawn: { call: RecordedCall; fill: string; alpha: number }[] = [];
    for (const call of log) {
        if (call[0] === 'fillStyle') fill = String(call[1]);
        else if (call[0] === 'globalAlpha') alpha = Number(call[1]);
        else drawn.push({ call, fill, alpha });
    }
    return drawn;
}

function draw(theme: ChartTheme): { crosshair: { fill: string; alpha: number }[]; labels: Map<string, string>; log: RecordedCall[] } {
    const ctx = new RecordingContext();
    renderFrame(ctx as unknown as DrawContext, frameWith(theme));
    const drawn = drawnFills(ctx.log);
    // The vertical line is one solid hairline at x = 50 down the pane.
    const crosshair = drawn
        .filter(({ call }) => call[0] === 'fillRect' && call[1] === 50 && call[3] === 1)
        .map(({ fill, alpha }) => ({ fill, alpha }));
    const labels = new Map(drawn.filter(({ call }) => call[0] === 'fillText').map(({ call, fill }) => [String(call[1]), fill]));
    return { crosshair, labels, log: ctx.log };
}

describe("the crosshair line's color", () => {
    test('is muted while the theme names none, one solid hairline a little transparent', () => {
        const { crosshair, labels } = draw(darkTheme);
        expect(crosshair).toEqual([{ fill: darkTheme.muted, alpha: CHROME.crosshairOpacity }]);
        expect(labels.get('1.00')).toBe(darkTheme.muted);
    });

    test("is the theme's own when it names one, and the secondary text keeps muted", () => {
        const { crosshair, labels } = draw({ ...darkTheme, crosshairLine: '#52525B' });
        expect(crosshair).toEqual([{ fill: '#52525B', alpha: CHROME.crosshairOpacity }]);
        expect(labels.get('1.00')).toBe(darkTheme.muted);
        expect(labels.get('10:00')).toBe(darkTheme.muted);
    });

    test("the time chip is inverted: the theme's text color behind its ground color, in both themes", () => {
        for (const theme of [darkTheme, lightTheme]) {
            const { labels, log } = draw(theme);
            expect(labels.get('09:30')).toBe(theme.bg);
            // The chip is filled in the text color just before its text is written.
            const at = log.findIndex((call) => call[0] === 'fillText' && call[1] === '09:30');
            const chip = log.slice(0, at).findLast((call) => call[0] === 'fill');
            expect(chip?.[1]).toBe(theme.text);
            expect(contrastRatio(theme.bg, theme.text)).toBeGreaterThan(MIN_TEXT_CONTRAST);
        }
    });
});
