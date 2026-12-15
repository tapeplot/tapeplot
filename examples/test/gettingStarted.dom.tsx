import { describe, expect, test } from 'bun:test';
import { createDrawing, parseDrawingDocument, parseTradeStory, prepareStory, type StoryCall } from '@tapeplot/core';
import { darkTheme, exportStoryStill, StoryExportError } from '@tapeplot/web';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { BlindReplay } from '../getting-started/blind';
import { showChart } from '../getting-started/chart';
import { generateBars, seededRandom } from '../getting-started/data';
import { addDrawingTools } from '../getting-started/drawings';
import { exportPreview } from '../getting-started/export';
import { startLiveUpdates } from '../getting-started/live';
import { TradeReplay } from '../getting-started/replay';
import { storyForLink } from '../getting-started/share';
import { exampleStory } from '../getting-started/story';
import { drawn, nextFrame, openPage } from './page';

/* Runs each step of docs/getting-started.md as the guide shows it, then the page that puts them together. */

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

function key(target: Element, name: string): void {
    flushSync(() => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    });
}

describe('getting started', () => {
    test('1: a candle chart with a line series and a second pane', async () => {
        const bars = generateBars(390, 60, seededRandom(1));
        const chart = showChart(container(), bars);
        expect(chart.viewport.paneCount()).toBe(2);
        const before = drawn.length;
        await nextFrame();
        expect(drawn.slice(before)).toContain('fillText');
        expect(chart.viewport.description().text).toContain('SMA 20');
        expect(chart.viewport.description().text).toContain('Volume');
        chart.viewport.destroy();
    });

    test('2: live updates change the newest bar and add new ones', async () => {
        const random = seededRandom(1);
        const bars = generateBars(390, 60, random);
        const first = bars[389]!;
        const chart = showChart(container(), bars);
        const stop = startLiveUpdates(chart, bars, random, 1);
        await until(() => bars.length >= 392, 'two new bars');
        stop();
        expect(bars[389]).not.toBe(first);
        const last = bars[bars.length - 1]!;
        expect(chart.viewport.timeToIndex(last.time)).toBe(bars.length - 1);
        const before = drawn.length;
        await nextFrame();
        expect(drawn.length).toBeGreaterThan(before);
        chart.viewport.destroy();
    });

    test('3: drawing tools arm from the buttons, and the drawings are saved and read back', () => {
        localStorage.clear();
        const bars = generateBars(390, 60, seededRandom(1));
        const chart = showChart(container(), bars);
        const toolbar = container();
        const stop = addDrawingTools(chart.viewport, toolbar, localStorage);
        const buttons = [...toolbar.querySelectorAll('button')];
        expect(buttons.map((button) => button.textContent)).toEqual(['Trend line', 'Horizontal line', 'Fibonacci retracement']);
        buttons[2]!.click();
        expect(chart.viewport.drawings.tool).toBe('fibRetracement');

        const line = createDrawing(
            'trendLine',
            'line-1',
            [
                { time: bars[10]!.time, price: bars[10]!.low },
                { time: bars[200]!.time, price: bars[200]!.high }
            ],
            60
        );
        chart.viewport.drawings.apply({ type: 'add', drawing: line });
        const saved = localStorage.getItem('example-drawings');
        expect(saved).not.toBeNull();
        expect(parseDrawingDocument(JSON.parse(saved!))).toEqual(chart.viewport.drawings.document);
        stop();
        chart.viewport.destroy();

        const again = showChart(container(), bars);
        addDrawingTools(again.viewport, container(), localStorage);
        expect(again.viewport.drawings.document.drawings.map((drawing) => drawing.id)).toEqual(['line-1']);
        again.viewport.destroy();
    });

    test('4: a trade story built from bars and fills, played', async () => {
        const story = exampleStory();
        const prepared = prepareStory(story);
        expect(prepared.chapters.map((chapter) => chapter.kind)).toEqual(['setup', 'signal', 'entry', 'holding', 'exit', 'after']);
        expect(prepared.outcome.resultMoney).toBeCloseTo((story.executions[2]!.price - story.executions[0]!.price) * 100, 6);

        const element = container();
        const root = createRoot(element);
        flushSync(() => root.render(<TradeReplay story={story} />));
        const player = element.querySelector('[data-tapeplot-story]');
        expect(player?.getAttribute('aria-label')).toContain('DEMO');
        expect(element.querySelector('canvas')).not.toBeNull();
        // It plays on its own: the slider, in milliseconds of play, moves on.
        const played = (): number => Number(element.querySelector<HTMLInputElement>('[data-tapeplot-slider]')?.value);
        await until(() => played() > 250, 'the replay to play a quarter of a second');
        root.unmount();
    });

    test('5: the shared copy has no money, no sizes, no strategy, no rules, and prices from the entry', () => {
        const story = exampleStory();
        const shared = parseTradeStory(JSON.parse(storyForLink(story)));
        expect(shared.privacy).toBe('shared');
        expect(shared.strategy).toBeUndefined();
        expect(shared.evidence ?? []).toEqual([]);
        expect(shared.outcome?.resultMoney).toBeUndefined();
        expect(shared.executions.map((execution) => execution.quantity)).toEqual([1, undefined, 1]);
        expect(shared.executions[0]!.price).toBe(100);
        expect(JSON.stringify(shared)).not.toContain('Range breakout');
        const result = prepareStory(story).outcome.resultPercent;
        expect(prepareStory(shared).outcome.resultPercent).toBeCloseTo(result ?? Number.NaN, 9);
    });

    test('6: played blind, it stops at the decision and hears the call', async () => {
        const calls: (StoryCall | null)[] = [];
        const element = container();
        const root = createRoot(element);
        flushSync(() => root.render(<BlindReplay story={exampleStory()} onCall={(call) => calls.push(call)} />));
        const player = element.querySelector('[data-tapeplot-story]');
        if (!player) throw new Error('No player');
        expect(element.textContent).toContain('Blind');
        key(player, 'End');
        const question = element.querySelector('[data-tapeplot-question]');
        expect(question?.textContent).toContain('Your call');
        const long = element.querySelector<HTMLButtonElement>('[data-tapeplot-question] button[aria-label="Long"]');
        flushSync(() => long?.click());
        expect(calls).toEqual(['long']);
        root.unmount();
    });

    test('7: a still is refused without its faces, and made once they are loaded', async () => {
        const prepared = prepareStory(exampleStory());
        const refused = exportStoryStill(prepared, { format: 'preview', theme: darkTheme });
        await expect(refused).rejects.toBeInstanceOf(StoryExportError);
        await expect(refused).rejects.toThrow('Space Grotesk 400');

        const { png, alt } = await exportPreview(exampleStory());
        expect(png.type).toBe('image/png');
        expect(alt).toContain('DEMO');
        expect(alt).toContain('Made with Example');
    });
});

test('the page that puts the steps together', async () => {
    document.body.innerHTML = '';
    openPage(await Bun.file(new URL('../getting-started/index.html', import.meta.url)).text());
    await import('../getting-started/main');
    await until(() => document.querySelectorAll('[data-tapeplot-story]').length === 2, 'both players');
    expect(document.querySelector('#chart canvas')).not.toBeNull();
    expect(document.querySelectorAll('#tools button')).toHaveLength(3);
    expect(document.querySelector('#replay [data-tapeplot-story]')).not.toBeNull();
    expect(document.querySelector('#quiz [data-tapeplot-story]')).not.toBeNull();

    document.querySelector<HTMLButtonElement>('#share')!.click();
    expect(parseTradeStory(JSON.parse(document.querySelector('#shared')!.textContent ?? '')).privacy).toBe('shared');

    document.querySelector<HTMLButtonElement>('#export')!.click();
    await until(
        () => document.querySelector('#picture img') !== null || document.querySelector('#picture')!.textContent !== '',
        'the picture'
    );
    expect(document.querySelector('#picture')!.textContent).toBe('');
    expect(document.querySelector('#picture img')!.getAttribute('alt')).toContain('DEMO');
});
