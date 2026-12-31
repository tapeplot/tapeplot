import type { Bar, ChartState, Study, Unsubscribe } from '@tapeplot/core';
import { useEffect, useEffectEvent, useRef, type ReactNode } from 'react';
import type { ChartReport } from './protocol';
import type { ChartOptions, TapeplotSession } from './session';
import { TapeplotCanvas, type TapeplotCanvasProps } from './tapeplotCanvas';
import { useOwnSession } from './useSession';

/** The props of `TapeplotChart`: what the chart opens with, and where and how the canvas draws it. */
export interface TapeplotChartProps extends Omit<TapeplotCanvasProps, 'session'>, ChartOptions {
    /** The session to open the chart in, for driving it from outside: live bars, chart commands, pictures. The chart's own when absent. */
    session?: TapeplotSession;
    /**
     * Called when studies need values: new ones, changed ones, and every one after the bars are replaced. Answer with
     * `setStudyData`, from `session.bars()`.
     */
    onPendingStudies?: (studies: readonly Study[], session: TapeplotSession) => void;
    /** Called with the chart's state after its layout or its drawings changed, to save it. The view is in it, and does not call it. */
    onStateChange?: (state: ChartState) => void;
    /** Called with each error of the session (`TapeplotSession.onError`), and when the chart cannot be opened. */
    onError?: (error: Error) => void;
}

/** What `TapeplotChart` last heard from the page, to tell what is new. */
interface LastReport {
    chart: ChartReport | null;
    /** The layout and drawings as text; null before the first report, which is how the chart opened and no change. */
    state: string | null;
    asked: Map<string, { study: string; bars: readonly Bar[]; page: number }>;
}

/**
 * A chart. It opens with the props it is first given, and again when what it is of changes (the interval, the time zone, the
 * labels or `state`, by identity); a new `bars` array replaces the bars, and a new `behavior` changes the switches. Stream live bars
 * with `session.updateBar`, which renders nothing in React.
 */
export function TapeplotChart(props: TapeplotChartProps): ReactNode {
    const { session: given, onPendingStudies, onStateChange, onError, ...rest } = props;
    const { bars, barIntervalSeconds, timeZone, priceDecimals, label, instrument, interval, behavior, state, ...canvas } = rest;
    const session = useOwnSession(given);
    const failed = useEffectEvent((error: Error) => onError?.(error));
    const settings = { barIntervalSeconds, timeZone, priceDecimals, label, instrument, interval, behavior, state };

    // Before the effects that open the chart, so nothing it reports is missed.
    const listens = onError !== undefined;
    useEffect((): Unsubscribe | undefined => (listens ? session.onError((error) => failed(error)) : undefined), [session, listens]);

    const opened = useRef<{ bars: readonly Bar[]; behavior: string } | null>(null);
    const switches = JSON.stringify(behavior ?? {});
    const open = useEffectEvent(() => {
        opened.current = { bars, behavior: switches };
        session.watch(session.openChart({ ...settings, bars }));
    });
    useEffect(() => {
        open();
    }, [session, barIntervalSeconds, timeZone, priceDecimals, label, instrument, interval, state]);

    useEffect(() => {
        const now = opened.current;
        if (!now || now.bars === bars) return;
        now.bars = bars;
        session.watch(session.setBars(bars));
    }, [session, bars]);

    const change = useEffectEvent(() => session.watch(session.setBehavior(behavior ?? {})));
    useEffect(() => {
        const now = opened.current;
        if (!now || now.behavior === switches) return;
        now.behavior = switches;
        change();
    }, [switches]);

    const report = useEffectEvent((last: LastReport) => {
        const { chart, page } = session.snapshot();
        if (chart === null || chart === last.chart) return;
        last.chart = chart;
        // Each study is asked about once for what it is, the bars and the page it is on, however long its values take.
        const pending = session.pendingStudies();
        const asked = new Map(pending.map((study) => [study.id, { study: JSON.stringify(study), bars, page }]));
        const fresh = pending.filter(({ id }) => {
            const before = last.asked.get(id);
            const now = asked.get(id);
            return !before || before.study !== now?.study || before.bars !== bars || before.page !== page;
        });
        last.asked = asked;
        if (fresh.length > 0) onPendingStudies?.(fresh, session);
        const text = JSON.stringify(chart.state);
        const saved = session.chartState();
        if (last.state !== null && last.state !== text && saved) onStateChange?.(saved);
        last.state = text;
    });
    useEffect(() => {
        const last: LastReport = { chart: null, state: null, asked: new Map() };
        report(last);
        return session.subscribe(() => report(last));
    }, [session]);

    return <TapeplotCanvas {...canvas} session={session} />;
}
