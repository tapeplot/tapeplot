import { expect, test } from 'bun:test';
import {
    ChartEditor,
    createDrawing,
    indicatorPane,
    prepareStory,
    replaySession,
    restoreReplaySession,
    type DrawingDocument
} from '@tapeplot/core';
import { BarFeed } from '@tapeplot/react';
import { storyFormatSize, type DrawContext } from '@tapeplot/web';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { generateBars, movingAverage, seededRandom } from '../getting-started/data';
import { exampleStory } from '../getting-started/story';
import { describedChart, quieten } from '../guides/access';
import { callChangeChart, changeChart } from '../guides/agent-tool';
import { ChartWithManager } from '../guides/drawing-manager';
import { ChartWithDrawings } from '../guides/drawing-tools';
import { SavedChart } from '../guides/editor-chart';
import { drawFrame, portraitClip } from '../guides/export-clip';
import { PriceChart } from '../guides/react-chart';
import { ResumingPlayer } from '../guides/replay-session';
import { readStory } from '../packages/core';
import { PriceChart as PackagePriceChart } from '../packages/react';
import { drawBars } from '../packages/web';
import { drawn, nextFrame } from './page';

/* Runs the examples the guides under docs/ and the package READMEs include. */

function container(): HTMLElement {
    const element = document.createElement('div');
    document.body.append(element);
    return element;
}

/** Waits up to two seconds for `ready` to hold. */
async function until(ready: () => boolean, what: string): Promise<void> {
    for (const start = Date.now(); !ready(); await nextFrame()) {
        if (Date.now() - start > 2000) throw new Error(`Timed out waiting for ${what}`);
    }
}

const bars = generateBars(200, 60, seededRandom(3));

test('react.md: a price chart with an RSI pane, a level and a title chip', async () => {
    const element = container();
    const rsi = bars.map((_, i) => 50 + 30 * Math.sin(i / 10));
    const root = createRoot(element);
    flushSync(() => root.render(<PriceChart feed={new BarFeed(bars)} sma={movingAverage(bars, 20)} rsi={rsi} />));
    await until(() => element.querySelector('canvas') !== null, 'the chart');
    expect(element.textContent).toContain('RSI 14');
    root.unmount();
});

test('accessibility.md: the chart is named for its instrument and interval, and can be quietened', () => {
    const viewport = describedChart(container(), generateBars(50, 300, seededRandom(4)));
    const canvas = document.querySelector('canvas[aria-label="DEMO, 5 minute price chart"]');
    expect(canvas).not.toBeNull();
    expect(viewport.description().text).toContain('Close');
    quieten(viewport);
    expect(viewport.accessSettings().announce).toBe(false);
    viewport.destroy();
});

test('drawings.md: the drawing tools put their rail over a chart', async () => {
    const element = container();
    const saved: DrawingDocument = { version: 1, drawings: [] };
    const root = createRoot(element);
    flushSync(() => root.render(<ChartWithDrawings bars={bars} saved={saved} />));
    await until(() => element.querySelectorAll('button').length > 5, 'the rail');
    expect(element.querySelector('button[aria-label="Trend line"]')).not.toBeNull();
    root.unmount();
});

test('react.md: selecting a saved drawing beside the chart and removing it from the chart updates the panel', async () => {
    const element = container();
    const rsi = bars.map((_, i) => 50 + 30 * Math.sin(i / 10));
    const line = createDrawing('horizontalLine', 'line', [{ time: bars[100]!.time, price: 70 }], 60, indicatorPane('rsi'));
    const root = createRoot(element);
    flushSync(() => root.render(<ChartWithManager bars={bars} rsi={rsi} saved={{ version: 1, drawings: [line] }} />));
    const manager = '[data-tapeplot-controls="manager"]';
    const row = () => element.querySelector<HTMLButtonElement>(`${manager} li button`);
    await until(() => !!row(), 'the drawing manager');
    expect(element.querySelector(`${manager} ol`)?.getAttribute('aria-label')).toBe('rsi');
    flushSync(() => row()!.click());
    const erase = () => element.querySelector<HTMLButtonElement>('[data-tapeplot-controls="toolbar"] [aria-label="Delete"]');
    await until(() => !!erase(), 'the selected line’s toolbar');
    flushSync(() => erase()!.click());
    await until(() => !row(), 'the drawing list to empty');
    expect(element.querySelector(manager)?.textContent).toContain('No drawings');
    root.unmount();
});

test('react.md: a drawing for an absent pane can be selected and managed without a canvas toolbar', async () => {
    const element = container();
    const line = createDrawing('horizontalLine', 'line', [{ time: bars[100]!.time, price: 0 }], 60, indicatorPane('macd'));
    const root = createRoot(element);
    flushSync(() => root.render(<ChartWithManager bars={bars} rsi={bars.map(() => 50)} saved={{ version: 1, drawings: [line] }} />));
    const manager = '[data-tapeplot-controls="manager"]';
    const row = () => element.querySelector<HTMLButtonElement>(`${manager} li button`);
    await until(() => !!row(), 'the saved drawing');
    flushSync(() => row()!.click());
    await nextFrame();
    expect(row()?.getAttribute('aria-pressed')).toBe('true');
    expect(element.querySelector('[data-tapeplot-controls="toolbar"]')).toBeNull();
    flushSync(() => element.querySelector<HTMLButtonElement>(`${manager} [aria-label="Delete"]`)!.click());
    await until(() => !row(), 'the drawing list to empty');
    root.unmount();
});

test('editor.md: a chart saves its studies and opens with them again', async () => {
    const key = 'example-chart';
    const open = async (): Promise<{ press: (label: string) => void; undoable: () => boolean; close: () => void }> => {
        const element = container();
        const root = createRoot(element);
        flushSync(() => root.render(<SavedChart bars={bars} />));
        await until(() => element.querySelector('canvas') !== null, 'the chart');
        const button = (label: string): HTMLButtonElement => {
            const found = [...element.querySelectorAll('button')].find(({ textContent }) => textContent === label);
            if (!found) throw new Error(`There is no ${label} button`);
            return found;
        };
        return {
            press: (label) => flushSync(() => button(label).click()),
            undoable: () => !button('Undo').disabled,
            close: () => root.unmount()
        };
    };
    const saved = (): string[] => {
        const state = JSON.parse(localStorage.getItem(key) ?? 'null') as { layout: { panes: { studies: { id: string }[] }[] } };
        return state.layout.panes.flatMap((pane) => pane.studies.map(({ id }) => id));
    };
    const first = await open();
    first.press('SMA 20');
    expect(first.undoable()).toBe(true);
    first.press('Save');
    expect(saved()).toEqual(['average-20']);
    first.close();
    const second = await open();
    expect(second.undoable()).toBe(false);
    second.press('SMA 20');
    second.press('Save');
    expect(saved()).toEqual([]);
    second.close();
    localStorage.removeItem(key);
});

test('replay.md: a player opens at a saved session and saves where it stands', async () => {
    const prepared = prepareStory(exampleStory());
    const key = 'example-session';
    const session = replaySession(prepared, prepared.timeline.chapterStart(2), 2);
    localStorage.setItem(key, JSON.stringify(session));
    const restored = restoreReplaySession(prepared, session);
    if (!restored.applies) throw new Error('The session does not apply');
    const element = container();
    const root = createRoot(element);
    flushSync(() => root.render(<ResumingPlayer prepared={prepared} storageKey={key} />));
    await until(() => element.querySelector('[data-tapeplot-slider]') !== null, 'the player');
    const slider = element.querySelector<HTMLInputElement>('[data-tapeplot-slider]')!;
    expect(Number(slider.value)).toBe(Math.round(restored.time));
    expect(element.querySelector('[data-tapeplot-speed]')?.textContent).toBe('2×');
    localStorage.removeItem(key);
    root.unmount();
    // On unmount the player reports where it stands if that changed; it opened there, so nothing was saved.
    expect(localStorage.getItem(key)).toBeNull();
});

test('editor.md: a model’s call of the tool changes the chart, and a wrong one is answered with what to mend', () => {
    const editor = new ChartEditor();
    const study = {
        id: 'average-20',
        name: 'SMA 20',
        source: 'average',
        params: { length: 20 },
        hidden: false,
        series: [{ kind: 'line', id: 'line', output: 'value', color: 'blue', width: 1.5 }],
        levels: []
    };
    expect(changeChart.inputSchema.required).toEqual(['command']);
    expect(callChangeChart(editor, { command: { type: 'addStudy', pane: 'main', study } })).toContain('"SMA 20"');
    expect(editor.study('average-20')?.source).toBe('average');
    const wrong = callChangeChart(editor, { command: { type: 'updateStudy', id: 'average-20', changes: { hidden: 'yes' } } });
    expect(wrong).toBe('Nothing was changed: command.changes.hidden must be true or false, got "yes"');
    expect(callChangeChart(editor, {})).toContain('command must be an object, got nothing');
});

test('exporting.md: a clip is refused with the reason where the browser has no VideoEncoder; a frame draws', async () => {
    const prepared = prepareStory(exampleStory());
    const result = await portraitClip(prepared, new AbortController().signal, () => undefined);
    expect(typeof result).toBe('string');
    expect(String(result)).toContain('VideoEncoder');

    const size = storyFormatSize('landscape');
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d') as unknown as DrawContext;
    const before = drawn.length;
    const texts = drawFrame(ctx, prepared, prepared.timeline.duration);
    expect(drawn.length).toBeGreaterThan(before);
    expect(texts.join(' ')).toContain('DEMO');
});

test('the package READMEs: a story read, candles drawn, a React chart rendered', async () => {
    const prepared = readStory(JSON.stringify(exampleStory()));
    expect(prepared.bars).toHaveLength(60);

    const before = drawn.length;
    const takeDown = drawBars(container(), bars);
    await nextFrame();
    expect(drawn.length).toBeGreaterThan(before);
    takeDown();

    const element = container();
    const root = createRoot(element);
    flushSync(() => root.render(<PackagePriceChart feed={new BarFeed(bars)} sma={movingAverage(bars, 20)} />));
    await until(() => element.querySelector('canvas') !== null, 'the chart');
    root.unmount();
});
