import type { Bar } from '@tapeplot/core';
import { TapeplotCanvas, TapeplotSession, useChartTheme } from '@tapeplot/react-native';
import { useState, type ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { generateBars, seededRandom } from '../../examples/getting-started/data';
import { Button, Row } from './ui';

/** React Native has it, and its types leave it to the DOM's. */
declare const performance: { now(): number };

const COUNTS = [1_000, 10_000, 100_000];
const ROUNDS = 5;

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN;

const ms = (value: number): string => `${value.toFixed(1)} ms`;

const options = (bars: readonly Bar[]) => ({ bars, barIntervalSeconds: 300, timeZone: 'America/New_York' });

/** Measures on the device what a page and its bars cost. The numbers in docs/react-native.md come from here. */
export function CostScreen({ showError }: { showError: (error: Error) => void }): ReactNode {
    const theme = useChartTheme();
    const [session, setSession] = useState<TapeplotSession | null>(null);
    const [lines, setLines] = useState<readonly string[]>([]);
    const say = (line: string): void => {
        console.log(`[cost] ${line}`);
        setLines((before) => [...before, line]);
    };

    const measure = async (): Promise<void> => {
        setLines([]);
        const few = generateBars(500, 300, seededRandom(1));
        const loads: number[] = [];
        const opens: number[] = [];
        let page: TapeplotSession | null = null;
        for (let round = 0; round < ROUNDS; round++) {
            page?.dispose();
            page = new TapeplotSession();
            const from = performance.now();
            const opened = page.openChart(options(few));
            setSession(page);
            await opened;
            loads.push(performance.now() - from);
            const again = performance.now();
            await page.openChart(options(few));
            opens.push(performance.now() - again);
        }
        if (!page) throw new Error('No page was loaded');
        say(`New page to 500 bars open: median ${ms(median(loads))} (${loads.map((load) => load.toFixed(0)).join(', ')})`);
        say(`Warm page to 500 bars open: median ${ms(median(opens))} (${opens.map((open) => open.toFixed(0)).join(', ')})`);
        for (const count of COUNTS) {
            const bars = generateBars(count, 300, seededRandom(2));
            const trips: number[] = [];
            for (let round = 0; round < ROUNDS; round++) {
                const from = performance.now();
                await page.setBars(bars);
                trips.push(performance.now() - from);
            }
            say(`setBars, ${count} bars, there and back: median ${ms(median(trips))} (${trips.map((trip) => trip.toFixed(0)).join(', ')})`);
            const from = performance.now();
            const plain = JSON.stringify(bars);
            say(`The same as JSON objects: ${ms(performance.now() - from)} to write, ${(plain.length / 1024).toFixed(0)} KiB`);
        }
        const live = page.bars().at(-1);
        if (!live) throw new Error('No bars were opened');
        const answers: number[] = [];
        for (let round = 0; round < 50; round++) {
            const from = performance.now();
            await page.setBehavior({});
            answers.push(performance.now() - from);
        }
        say(`The smallest request, there and back: median ${ms(median(answers))}`);
    };

    return (
        <View style={{ flex: 1 }}>
            <Row>
                <Button title="Measure" onPress={() => void measure().catch(showError)} />
            </Row>
            {session ? <TapeplotCanvas session={session} style={{ height: 200 }} /> : null}
            <ScrollView style={{ flex: 1, padding: 10 }}>
                {lines.map((line, i) => (
                    <Text key={i} style={{ color: theme.text, paddingVertical: 3 }}>
                        {line}
                    </Text>
                ))}
            </ScrollView>
        </View>
    );
}
