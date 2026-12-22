import type { Bar } from '@tapeplot/core';
import { DrawingToolbar, TapeplotChart, useTapeplotSnapshot, type TapeplotSession } from '@tapeplot/react-native';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { generateBars, nextBar, seededRandom } from '../../examples/getting-started/data';
import { PictureSheet, type NamedPicture } from './pictureSheet';
import { AVERAGE, fillStudies, followStudies, VOLUME } from './studies';
import { Button, Row } from './ui';

const INTERVAL = 300;
/** Live bars in this example: a price every 200 ms, and a new bar after five of them. */
const PRICE_MS = 200;
const PRICES_PER_BAR = 5;

const VOLUME_PANE = { id: 'volume', size: { height: 90 }, scale: { mode: 'linear', range: 'auto', format: { kind: 'compact' } } } as const;

/** An editable chart: live bars, studies, drawings, a picture to share, and its page loaded again. */
export function ChartScreen({ session, showError }: { session: TapeplotSession; showError: (error: Error) => void }): ReactNode {
    const bars = useMemo(() => generateBars(400, INTERVAL, seededRandom(11)), []);
    const [live, setLive] = useState(false);
    const [shown, setShown] = useState<NamedPicture | null>(null);
    const { chart, status } = useTapeplotSnapshot(session);

    useEffect(() => (live ? stream(session) : undefined), [live, session]);

    const studies = new Set(chart?.state.layout.panes.flatMap((pane) => pane.studies.map(({ id }) => id)));
    const toggleAverage = (): void =>
        session.watch(
            session.dispatch(
                studies.has(AVERAGE.id) ? { type: 'removeStudy', id: AVERAGE.id } : { type: 'addStudy', study: AVERAGE, pane: 'main' }
            )
        );
    const toggleVolume = (): void =>
        session.watch(
            session.dispatch(
                studies.has(VOLUME.id) ? { type: 'removeStudy', id: VOLUME.id } : { type: 'addStudy', study: VOLUME, newPane: VOLUME_PANE }
            )
        );
    const takePicture = async (): Promise<void> => setShown({ picture: await session.picture(), title: 'DEMO, 5 minute' });

    return (
        <View style={{ flex: 1 }}>
            <Row>
                <Button title="Live" on={live} onPress={() => setLive(!live)} />
                <Button title="SMA 20" on={studies.has(AVERAGE.id)} onPress={toggleAverage} />
                <Button title="Volume" on={studies.has(VOLUME.id)} onPress={toggleVolume} />
                <Button title="Picture" onPress={() => void takePicture().catch(showError)} />
                <Button title="Reload page" onPress={() => session.reload()} />
            </Row>
            <DrawingToolbar session={session} />
            <TapeplotChart
                session={session}
                bars={bars}
                barIntervalSeconds={INTERVAL}
                timeZone="America/New_York"
                instrument="DEMO"
                interval="5 minute"
                onPendingStudies={fillStudies}
                onError={showError}
                style={{ flex: 1 }}
            />
            <Text style={{ color: '#888888', padding: 6, fontSize: 12 }}>{`Page: ${status}`}</Text>
            <PictureSheet shown={shown} onClose={() => setShown(null)} showError={showError} />
        </View>
    );
}

/** Streams a random walk on from the chart's last bar. Returns how to stop it. */
function stream(session: TapeplotSession): () => void {
    const random = seededRandom(Date.now());
    let prices = 0;
    const timer = setInterval(() => {
        const last = session.bars().at(-1);
        if (!last) return;
        const starts = prices++ % PRICES_PER_BAR === 0;
        const moved = starts
            ? nextBar(last.time + INTERVAL, last.close, random)
            : withPrice(last, nextBar(last.time, last.close, random).close);
        session.updateBar(moved);
        followStudies(session);
    }, PRICE_MS);
    return () => clearInterval(timer);
}

/** A forming bar after another trade at `price`. */
function withPrice(bar: Bar, price: number): Bar {
    return { ...bar, close: price, high: Math.max(bar.high, price), low: Math.min(bar.low, price), volume: bar.volume + 100 };
}
