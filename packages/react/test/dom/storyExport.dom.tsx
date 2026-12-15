import { beforeAll, describe, expect, test } from 'bun:test';
import { parseTradeStory, prepareStory, shareStory, type PreparedStory, type StoryBar, type TradeStory } from '@tapeplot/core';
import { darkTheme, StoryFrameRenderer, type DrawContext } from '@tapeplot/web';
import { STORY_TITLE_CHIP } from '@tapeplot/web/internal';
import { HTML_CHROME, StoryPlayer } from '../../src/index';
import { fakeFactory, mount } from './harness';

/*
 * The preview is drawn twice: as HTML by `<StoryPlayer layout="preview">` and on a canvas by the story export's
 * `preview` format. Both write the same header and footer, from the same functions; these tests fail when the two
 * drift apart in what they say, and when the canvas's pane chips stop matching the player's.
 */

/**
 * A 2D context, and a Path2D, that draw nothing: every method answers with another such object, and text measures
 * six pixels a character. happy-dom has no canvas; the frame's texts, not its pixels, are compared here.
 */
function silent(measures = false): object {
    const store: Record<string | symbol, unknown> = measures
        ? { canvas: undefined, letterSpacing: '0px', measureText: (text: string) => ({ width: text.length * 6 }) }
        : {};
    const self: object = new Proxy(store, {
        get: (target, key) => (key in target ? target[key] : () => self),
        set: (target, key, value: unknown) => {
            target[key] = value;
            return true;
        }
    });
    return self;
}

beforeAll(() => {
    Object.assign(globalThis, {
        Path2D: class {
            constructor() {
                return silent();
            }
        }
    });
});

const START = 1_704_205_800;
const at = (bar: number, seconds = 0): number => START + bar * 300 + seconds;
const ATTRIBUTION = 'Made with a host';

/** A long trade on 30 five-minute bars, private with its sizes, or as `share` shares it. */
function story(): TradeStory {
    const bars: StoryBar[] = Array.from({ length: 30 }, (_, i) => {
        const base = i < 15 ? 100 + (i % 3) * 0.2 : 100 + (i - 14) * 0.3;
        return [at(i), base, base + 0.4, base - 0.3, base + 0.1, 1000 + i];
    });
    return parseTradeStory({
        version: 1,
        instrument: { label: 'DEMO' },
        interval: { seconds: 300, label: '5m' },
        timeZone: 'UTC',
        side: 'long',
        origin: 'system',
        bars,
        executions: [
            { kind: 'entry', time: at(16, 60), price: 100.6, quantity: 200 },
            { kind: 'stop', time: at(16, 60), price: 99.8 },
            { kind: 'exit', time: at(22, 120), price: 102.5, quantity: 200 }
        ],
        strategy: { name: 'Breakout', exitRule: 'Two bars against' },
        summary: 'Breakout long held 30 minutes',
        privacy: 'private'
    });
}

/** The words of a text, its item dots and spaces left out, in order. */
const words = (text: string): string[] => text.split(/[\s·]+/).filter((word) => word !== '');

/** The text of each text node under `node`, in document order: the separate texts the page shows. */
function textNodes(node: Node): string[] {
    if (node.nodeType === node.TEXT_NODE) return [node.textContent ?? ''];
    return [...node.childNodes].flatMap(textNodes);
}

/** What the player's preview writes in its header and footer, as words in order. */
async function htmlWords(prepared: PreparedStory): Promise<string[]> {
    const view = await mount(
        <StoryPlayer
            story={prepared}
            theme={darkTheme}
            layout="preview"
            attribution={<span>{ATTRIBUTION}</span>}
            createViewport={fakeFactory().create}
        />
    );
    const region = view.container.querySelector<HTMLElement>('section');
    if (!region) throw new Error('No player');
    const parts = [region.querySelector('header'), region.querySelector('footer')].map((part) => {
        if (!part) throw new Error('The preview has no header or no footer');
        return textNodes(part).join(' ');
    });
    await view.unmount();
    return words(parts.join(' '));
}

/** What the canvas preview writes around its chart, as words in order. */
function canvasWords(prepared: PreparedStory): string[] {
    const ctx = silent(true) as DrawContext;
    const renderer = new StoryFrameRenderer(ctx, prepared, {
        format: 'preview',
        theme: darkTheme,
        pixelRatio: 1,
        attribution: ATTRIBUTION
    });
    const drawn = renderer.draw(prepared.timeline.duration);
    renderer.dispose();
    if (drawn.texts.some((text) => text.endsWith('…'))) throw new Error('A text was cut, which this comparison cannot see past');
    return words(drawn.texts.join(' '));
}

describe('the preview, as HTML and on a canvas', () => {
    for (const [name, prepare] of [
        ['private', () => prepareStory(story())],
        ['shared, prices indexed', () => prepareStory(shareStory(story(), { strategy: 'shown', rules: 'shown', prices: 'indexed' }))],
        [
            'shared, strategy and rules hidden',
            () => prepareStory(shareStory(story(), { strategy: 'hidden', rules: 'hidden', prices: 'real' }))
        ]
    ] as const) {
        test(`${name}: writes the same header and footer`, async () => {
            const prepared = prepare();
            const html = await htmlWords(prepared);
            const canvas = canvasWords(prepared);
            expect(canvas).toEqual(html);
            expect(html.join(' ')).toContain(ATTRIBUTION);
        });
    }
});

test("the canvas's pane title chips are the player's", () => {
    const chip = STORY_TITLE_CHIP;
    expect({
        chipHeight: chip.height,
        chipPaddingX: chip.paddingX,
        chipGap: chip.gap,
        chipRadius: chip.radius,
        titleInsetTop: chip.insetTop,
        titleInsetLeft: chip.insetLeft,
        titleSize: chip.title.size,
        valueSize: chip.value.size
    }).toEqual({
        chipHeight: HTML_CHROME.chipHeight,
        chipPaddingX: HTML_CHROME.chipPaddingX,
        chipGap: HTML_CHROME.chipGap,
        chipRadius: HTML_CHROME.chipRadius,
        titleInsetTop: HTML_CHROME.titleInsetTop,
        titleInsetLeft: HTML_CHROME.titleInsetLeft,
        titleSize: HTML_CHROME.titleSize,
        valueSize: HTML_CHROME.valueSize
    });
});
