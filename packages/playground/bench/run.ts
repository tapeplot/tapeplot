import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ViteDevServer } from 'vite';
import { startPlaygroundUnlessRunning } from '../devServer';
import { PLAYGROUND_URL } from '../server';
import type { BenchConfig, BenchMode, BenchResult, FrameStats } from './bench';
import { readBenchData, type RealBenchData } from './realData';

// Runs the benchmark page in the installed Chrome and writes the results next to this file.
//   bun run bench
// To run some modes only, name them; the results then go to results/partial.json:
//   bun run bench bars merged
// To add rows drawn from real bars and a real backtest's trades, name a data file (format in realData.ts) kept
// outside the repository; that run's results go to results/real-data.json, which git ignores:
//   bun run bench --data /absolute/path/to/data.json
//   bun run bench --data /absolute/path/to/data.json realBars realLabels realRibbons
// The page comes from the playground's dev server: the one already running (`bun run dev`), or one this
// script starts and stops again.

const PAGE_URL = `${PLAYGROUND_URL}/packages/playground/bench/bench.html`;
const GENERATED_MODES: BenchMode[] = ['bars', 'merged', 'labels', 'ribbons', 'panes', 'sessions', 'lines', 'replay', 'drawings'];
/** Modes that draw a data file, measured once each at the file's own number of bars and trades. */
const REAL_MODES: BenchMode[] = ['realBars', 'realLabels', 'realRibbons'];
/** Modes without marks, measured once rather than at each number of marks. */
const BASELINE_MODES: ReadonlySet<BenchMode> = new Set(['bars', 'panes', 'sessions', 'lines', 'replay', 'drawings']);

/** The mode names and the data file named on the command line. */
function parseArguments(args: readonly string[]): { requested: string[]; dataFile: string | null } {
    const requested: string[] = [];
    let dataFile: string | null = null;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;
        if (arg === '--data') {
            if (dataFile !== null) throw new Error('--data is given more than once');
            const file = args[++i];
            if (file === undefined || file.startsWith('--')) throw new Error('--data needs the absolute path of a data file');
            if (!path.isAbsolute(file)) throw new Error(`--data needs an absolute path, got ${file}`);
            dataFile = file;
        } else if (arg.startsWith('--')) {
            throw new Error(`Unknown option ${arg}; the only option is --data <absolute path>`);
        } else {
            requested.push(arg);
        }
    }
    return { requested, dataFile };
}

const { requested, dataFile } = parseArguments(process.argv.slice(2));
const ALL_MODES = dataFile === null ? GENERATED_MODES : [...GENERATED_MODES, ...REAL_MODES];
const needData = requested.filter((name) => dataFile === null && REAL_MODES.some((mode) => mode === name));
if (needData.length > 0) throw new Error(`Mode ${needData.join(', ')} needs a data file: --data <absolute path>`);
const unknown = requested.filter((name) => !ALL_MODES.some((mode) => mode === name));
if (unknown.length > 0) throw new Error(`Unknown benchmark mode: ${unknown.join(', ')}. Known modes: ${ALL_MODES.join(', ')}`);
const MODES = requested.length > 0 ? ALL_MODES.filter((mode) => requested.includes(mode)) : ALL_MODES;
const POINTS = [10_000, 25_000, 50_000, 100_000];
/** 1 is this machine as it is. 4 slows the page's CPU four times, a rough stand-in for a mid-range phone. */
const CPU_SLOWDOWNS = [1, 4];
const BARS = 200_000;
/** The drawings mode draws its 200 drawings over fewer bars, so its two wider views hold every one of them. */
const DRAWINGS_BARS = 5_000;
const FRAMES = 40;

interface Row extends BenchResult {
    cpuSlowdown: number;
}

interface DataSource {
    file: string;
    data: RealBenchData;
}

/** The data file and what it holds, read and checked before the browser starts, so a bad file fails at once. */
const source: DataSource | null = dataFile === null ? null : { file: dataFile, data: await readBenchData(dataFile) };

/** A data file's size and the trades it could not place, which are counted rather than dropped unseen. */
function describeData({ file, data }: DataSource): string {
    const outside = data.tradesOutsideBars;
    const listed = outside.slice(0, 10).map((i) => `trades[${i}]`);
    return (
        `Data file ${path.basename(file)}: ${data.bars.length} bars of ${data.barIntervalSeconds} s, ${data.tradesInFile} trades, ` +
        `${data.trades.length} placed on the bars, ${outside.length} outside them and not drawn` +
        (outside.length > 0 ? ` (${listed.join(', ')}${outside.length > listed.length ? ', ...' : ''})` : '')
    );
}

/** What one mode is measured on: the data file for a real-data mode, generated bars otherwise. */
function dataFor(mode: BenchMode): RealBenchData | undefined {
    if (!REAL_MODES.includes(mode)) return undefined;
    if (!source) throw new Error(`Mode ${mode} needs a data file`);
    return source.data;
}

/** The marks a mode draws: none, each number of generated marks or trades, or a data file's markers or trades. */
function pointsFor(mode: BenchMode, real: RealBenchData | undefined): number[] {
    if (!real) return BASELINE_MODES.has(mode) ? [0] : POINTS;
    switch (mode) {
        case 'realLabels':
            return [real.trades.length * 2];
        case 'realRibbons':
            return [real.trades.length];
        default:
            return [0];
    }
}

const viewCount = (view: FrameStats | undefined): string => (view ? view.visibleBars.toLocaleString('en-US') : '-');

function printRow(row: Row): void {
    const [zoomedIn, middle, full] = row.views;
    const real = REAL_MODES.includes(row.mode);
    const inView = row.views.map((view) => view.markersInView?.median);
    const hover = row.views.map((view) => view.hoverUs?.median);
    console.log(
        `cpu/${row.cpuSlowdown} ${row.mode.padEnd(14)} ${String(row.points).padStart(7)}  setup ${String(row.setupMs).padStart(6)} ms  ` +
            `median frame: ${zoomedIn?.medianMs} / ${middle?.medianMs} / ${full?.medianMs} ms  ` +
            (real
                ? `(${viewCount(zoomedIn)} / ${viewCount(middle)} / ${viewCount(full)} bars in view)` +
                  (inView.every((count) => count !== undefined) ? `  markers in view (median): ${inView.join(' / ')}` : '')
                : '(300 / 5,000 / all bars in view)') +
            (hover.every((us) => us !== undefined) ? `  mouse move (median): ${hover.join(' / ')} µs` : '')
    );
}

const browser = await chromium.launch({
    channel: 'chrome',
    // Without the frame-rate cap a frame takes as long as its work takes, so frame time measures cost.
    args: ['--disable-frame-rate-limit', '--disable-gpu-vsync']
});

async function measure(config: BenchConfig, cpuSlowdown: number, real: RealBenchData | undefined): Promise<BenchResult> {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    try {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(PAGE_URL);
        await page.waitForFunction(() => window.tapeplotBench !== undefined);
        const session = await page.context().newCDPSession(page);
        await session.send('Emulation.setCPUThrottlingRate', { rate: cpuSlowdown });
        const result = await page.evaluate(
            ({ benchConfig, benchData }) => {
                if (!window.tapeplotBench) throw new Error('The benchmark page did not load');
                return window.tapeplotBench.run(benchConfig, benchData);
            },
            { benchConfig: config, benchData: real }
        );
        if (errors.length > 0) throw new Error(`Page errors during ${config.mode} at ${config.points}: ${errors.join('; ')}`);
        return result;
    } finally {
        await page.close();
    }
}

/** The dev server reloads the page when a source file changes. A run cut short by that is started again. */
async function measureWithRetry(config: BenchConfig, cpuSlowdown: number, real: RealBenchData | undefined): Promise<BenchResult> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await measure(config, cpuSlowdown, real);
        } catch (error) {
            const reloaded = error instanceof Error && error.message.includes('Execution context was destroyed');
            if (!reloaded || attempt === 3) throw error;
            console.log(`The page reloaded during ${config.mode} at ${config.points}; running it again`);
        }
    }
}

if (source) console.log(describeData(source));
const rows: Row[] = [];
let startedServer: ViteDevServer | null = null;
try {
    startedServer = await startPlaygroundUnlessRunning();
    for (const cpuSlowdown of CPU_SLOWDOWNS) {
        for (const mode of MODES) {
            const real = dataFor(mode);
            for (const points of pointsFor(mode, real)) {
                const bars = real ? real.bars.length : mode === 'drawings' ? DRAWINGS_BARS : BARS;
                const result = await measureWithRetry({ mode, points, bars, frames: FRAMES }, cpuSlowdown, real);
                const row = { ...result, cpuSlowdown };
                rows.push(row);
                printRow(row);
            }
        }
    }
} finally {
    await browser.close();
    await startedServer?.close();
}

const run = { ranAt: new Date().toISOString(), userAgent: 'installed Chrome, headless', bars: BARS };
if (source) {
    // A run with a data file never writes the committed results: its rows describe private data.
    const { file, data } = source;
    const realRows = rows.filter((row) => REAL_MODES.includes(row.mode));
    const generated = rows.length > realRows.length;
    const output = path.join(import.meta.dirname, 'results', 'real-data.json');
    const dataFileSummary = {
        name: path.basename(file),
        barIntervalSeconds: data.barIntervalSeconds,
        bars: data.bars.length,
        tradesInFile: data.tradesInFile,
        tradesPlaced: data.trades.length,
        tradesOutsideBars: data.tradesOutsideBars
    };
    const kind = realRows.length === 0 ? 'generated' : generated ? 'generated and real' : 'real';
    await writeFile(output, JSON.stringify({ ...run, data: kind, dataFile: dataFileSummary, rows }, null, 4) + '\n');
    if (realRows.length > 0) {
        console.log(`\nReal data. ${describeData(source)}`);
        for (const row of realRows) printRow(row);
    }
    console.log(`Wrote ${output}`);
} else {
    const output = path.join(import.meta.dirname, 'results', requested.length > 0 ? 'partial.json' : 'latest.json');
    await writeFile(output, JSON.stringify({ ...run, data: 'generated', rows }, null, 4) + '\n');
    console.log(`Wrote ${output}`);
}
