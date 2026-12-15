import { BarSeries, parseTradeStory, prepareStory, TradeStoryError } from '@tapeplot/core';
import { SlotAxis, storyResultInView } from '@tapeplot/core/internal';
import storyDocument from './story.json' with { type: 'json' };

/*
 * Run by `bun run pack:check:npm` and `bun run pack:check:managers` with plain Node (`yarn node` under Plug'n'Play), in
 * a project outside the repository that installed the three packed packages with npm, pnpm or Yarn: proves the built files are ES modules Node loads as they are (explicit file extensions,
 * nothing of Bun's), and that @tapeplot/web and @tapeplot/react import without a page, since nothing runs at import.
 */

function check(condition, what) {
    if (!condition) throw new Error(`Node consumer check failed: ${what}`);
}

check(typeof globalThis.Bun === 'undefined' && typeof process.versions.node === 'string', 'this runs under Node, not Bun');
check(typeof globalThis.document === 'undefined' && typeof globalThis.window === 'undefined', 'there is no page here');

// @tapeplot/core: the document consumer.tsx parses, parsed and prepared for replay.
const prepared = prepareStory(parseTradeStory(storyDocument));
check(prepared.bars.length === 6, `the story has 6 bars, not ${prepared.bars.length}`);
check(
    prepared.entryBar === 3 && prepared.exitBar === 4,
    `entry and exit bars are 3 and 4, not ${prepared.entryBar} and ${prepared.exitBar}`
);
let refused = null;
try {
    parseTradeStory({ version: 2 });
} catch (error) {
    refused = error;
}
check(refused instanceof TradeStoryError && refused.path === 'story.version', 'a version 2 document is refused at story.version');

// The internal entries share the root entries' modules under Node too: classes, private fields and errors alike.
check(new SlotAxis().bars instanceof BarSeries, "@tapeplot/core/internal's SlotAxis holds @tapeplot/core's BarSeries");
const shown = prepared.source.cursor(prepared.bars.length).view;
check(storyResultInView(prepared, shown).state === 'closed', '@tapeplot/core/internal reads a view made through @tapeplot/core');

// @tapeplot/web and @tapeplot/react: imported, with no page.
const web = await import('@tapeplot/web');
const webInternal = await import('@tapeplot/web/internal');
const react = await import('@tapeplot/react');
let fontsRefused = null;
try {
    await webInternal.loadStoryFonts({ load: () => Promise.resolve([]) });
} catch (error) {
    fontsRefused = error;
}
check(
    fontsRefused instanceof web.StoryExportError && fontsRefused.reason === 'fonts',
    "@tapeplot/web/internal's missing fonts are @tapeplot/web's StoryExportError"
);
check(typeof web.createCanvasViewport === 'function', '@tapeplot/web exports createCanvasViewport');
check(typeof react.Chart === 'function', '@tapeplot/react exports Chart');

console.log(
    `Node ${process.versions.node} parsed and prepared a story with the installed @tapeplot/core, and imported ` +
        `@tapeplot/web (${Object.keys(web).length} exports) and @tapeplot/react (${Object.keys(react).length}) with no page.`
);
