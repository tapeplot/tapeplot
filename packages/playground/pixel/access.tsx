import type { Bar, ChartAccessSettings } from '@tapeplot/core';
import { Chart, LineSeries, MainPane, Pane } from '@tapeplot/react';
import { AXIS_FONT_FAMILY, createCanvasViewport, darkTheme, type CanvasViewportHandle } from '@tapeplot/web';
import { useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { exponentialAverage, relativeStrength, simpleAverage } from '../fixtures/demoIndicators';
import { syntheticBars } from '../fixtures/syntheticBars';
import { chartElement, markFailed, markReady } from './ready';

// A chart to try with a screen reader: one session of one-minute bars named "DEMO", two named moving averages and a
// named RSI pane. Tab to the chart to hear its name and description; Enter starts inspection, the arrow keys move along
// the bars and each bar is announced once the keys rest. Below the chart, for sighted testers, the page shows the name,
// the description and the last announcement as the chart gives them (hidden from screen readers, which read the
// chart's own). The instrument field and the checkbox change the chart's settings in place.
// ?with=web builds the chart with @tapeplot/web alone, through `access` and `setAccess`; by default it is built with
// the @tapeplot/react components and their `access` prop.

const query = new URLSearchParams(location.search);
const build = query.get('with') ?? 'react';
const bars: Bar[] = syntheticBars(390);
const closes = bars.map((bar) => bar.close);
const sma = simpleAverage(closes, 20);
const ema = exponentialAverage(closes, 50);
const rsi = relativeStrength(closes, 14);
const blue = '#5B9BF0';
const violet = '#B18CF2';
const theme = darkTheme;
const interval = '1 minute';

function element<T extends HTMLElement>(id: string, type: new () => T): T {
    const found = document.getElementById(id);
    if (!(found instanceof type)) throw new Error(`The page has no #${id} of the kind it needs`);
    return found;
}

const instrumentField = element('instrument', HTMLInputElement);
const announceBox = element('announce', HTMLInputElement);

/** The instrument field's text, or null when it is empty, as the chart takes a name. */
function instrumentName(): string | null {
    const text = instrumentField.value.trim();
    return text === '' ? null : text;
}

/** Copies the chart's name, description and live region into the visible mirror whenever they change. */
function mirror(container: HTMLElement): void {
    const canvas = container.querySelector('canvas');
    const live = container.querySelector('[data-tapeplot-announcements]');
    const describedBy = canvas?.getAttribute('aria-describedby');
    const description = describedBy ? document.getElementById(describedBy) : null;
    if (!canvas || !live || !description) throw new Error('The chart has no canvas, description or live region to mirror');
    const copy = (): void => {
        element('name-mirror', HTMLSpanElement).textContent = canvas.getAttribute('aria-label');
        element('description-mirror', HTMLSpanElement).textContent = description.textContent;
        element('live-mirror', HTMLSpanElement).textContent = live.textContent;
    };
    const observer = new MutationObserver(copy);
    for (const target of [canvas, live, description])
        observer.observe(target, { attributes: true, childList: true, characterData: true, subtree: true });
    copy();
}

function publish(viewport: CanvasViewportHandle | null): void {
    window.tapeplotViewport = viewport ?? undefined;
}

function App(): ReactNode {
    const [access, setAccess] = useState<Partial<ChartAccessSettings>>({
        instrument: instrumentName(),
        interval,
        announce: announceBox.checked
    });
    useEffect(() => {
        const update = (): void => setAccess({ instrument: instrumentName(), interval, announce: announceBox.checked });
        instrumentField.addEventListener('input', update);
        announceBox.addEventListener('change', update);
        return () => {
            instrumentField.removeEventListener('input', update);
            announceBox.removeEventListener('change', update);
        };
    }, []);
    return (
        <Chart
            theme={theme}
            barIntervalSeconds={60}
            timeZone="America/New_York"
            fontFamily={AXIS_FONT_FAMILY}
            bars={bars}
            access={access}
            viewportRef={publish}
            style={{ width: '100%', height: '100%' }}
        >
            <MainPane>
                <LineSeries style={{ color: theme.accent, width: 1.5, name: 'SMA 20' }} values={sma} />
                <LineSeries style={{ color: violet, width: 1.5, name: 'EMA 50' }} values={ema} />
            </MainPane>
            <Pane weight={0.26} scale={{ range: { min: 0, max: 100 }, decimals: 1 }}>
                <LineSeries style={{ color: blue, width: 1.5, name: 'RSI 14' }} values={rsi} />
            </Pane>
        </Chart>
    );
}

/** The same chart made with @tapeplot/web alone. */
function buildWithWeb(container: HTMLElement): void {
    const viewport = createCanvasViewport({
        container,
        theme,
        barIntervalSeconds: 60,
        timeZone: 'America/New_York',
        fontFamily: AXIS_FONT_FAMILY,
        access: { instrument: instrumentName(), interval, announce: announceBox.checked }
    });
    viewport.setBars(bars);
    viewport.addLine(0, { color: theme.accent, width: 1.5, name: 'SMA 20' }).setValues(sma);
    viewport.addLine(0, { color: violet, width: 1.5, name: 'EMA 50' }).setValues(ema);
    const lower = viewport.addPane(0.26);
    viewport.setPriceScale(lower, { range: { min: 0, max: 100 }, decimals: 1 });
    viewport.addLine(lower, { color: blue, width: 1.5, name: 'RSI 14' }).setValues(rsi);
    instrumentField.addEventListener('input', () => viewport.setAccess({ instrument: instrumentName() }));
    announceBox.addEventListener('change', () => viewport.setAccess({ announce: announceBox.checked }));
    publish(viewport);
}

try {
    document.body.style.background = theme.bg;
    const container = chartElement();
    if (build === 'web') buildWithWeb(container);
    else if (build === 'react') flushSync(() => createRoot(container).render(<App />));
    else throw new Error(`?with must be web or react, got "${build}"`);
    if (!window.tapeplotViewport) throw new Error('The chart did not make its viewport');
    mirror(container);
    await markReady();
} catch (error) {
    markFailed(error);
}
