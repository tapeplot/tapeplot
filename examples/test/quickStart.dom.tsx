import { expect, test } from 'bun:test';
import { drawn, nextFrame } from './page';

/* Runs the root README's quick start and the two longer ones beside it as a page would: each finds #chart and draws in it. */

/** Waits up to two seconds for `ready` to hold. */
async function until(ready: () => boolean, what: string): Promise<void> {
    for (const start = Date.now(); !ready(); await nextFrame()) {
        if (Date.now() - start > 2000) throw new Error(`Timed out waiting for ${what}`);
    }
}

test('the README quick start draws candles and a line', async () => {
    document.body.innerHTML = '<div id="chart" style="height: 400px"></div>';
    const before = drawn.length;
    await import('../quick-start/minimal');
    await nextFrame();
    expect(document.querySelectorAll('#chart canvas')).toHaveLength(1);
    const calls = drawn.slice(before);
    expect(calls).toContain('fillText');
    expect(calls).toContain('stroke');
});

test('the quick start with @tapeplot/web draws candles, a line and a volume pane', async () => {
    document.body.innerHTML = '<div id="chart" style="height: 400px"></div>';
    const before = drawn.length;
    await import('../quick-start/web');
    await nextFrame();
    expect(document.querySelectorAll('#chart canvas')).toHaveLength(1);
    const calls = drawn.slice(before);
    expect(calls).toContain('fillText');
    expect(calls).toContain('stroke');
});

test('the quick start with @tapeplot/react renders the chart, and a live bar redraws it', async () => {
    document.body.innerHTML = '<div id="chart"></div>';
    const { feed } = await import('../quick-start/react');
    await until(() => document.querySelector('#chart canvas') !== null, 'the chart');
    await nextFrame();
    const last = feed.bars[feed.bars.length - 1]!;
    const before = drawn.length;
    feed.update({ ...last, time: last.time + 60, open: last.close });
    await nextFrame();
    expect(drawn.length).toBeGreaterThan(before);
    expect(feed.bars).toHaveLength(301);
});
