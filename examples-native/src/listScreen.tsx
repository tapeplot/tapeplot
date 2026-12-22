import { DrawingToolbar, TapeplotChart, useChartTheme, useTapeplotSession } from '@tapeplot/react-native';
import { useMemo, useState, type ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { generateBars, seededRandom } from '../../examples/getting-started/data';

/** A chart among the rows of a list: a vertical swipe on it scrolls the list, a sideways one and a pinch are the chart's. */
export function ListScreen({ showError }: { showError: (error: Error) => void }): ReactNode {
    const theme = useChartTheme();
    const bars = useMemo(() => generateBars(300, 300, seededRandom(5)), []);
    // A page of its own, which goes with this screen.
    const session = useTapeplotSession();
    const [touching, setTouching] = useState(false);
    const rows = (from: number, count: number): ReactNode[] =>
        Array.from({ length: count }, (_, i) => (
            <View
                key={from + i}
                style={{ height: 64, justifyContent: 'center', paddingHorizontal: 16, borderBottomWidth: 1, borderColor: theme.line }}
            >
                <Text style={{ color: theme.text }}>{`Row ${from + i}`}</Text>
            </View>
        ));
    return (
        <ScrollView scrollEnabled={!touching} keyboardShouldPersistTaps="handled" style={{ flex: 1 }}>
            {rows(1, 3)}
            <DrawingToolbar session={session} />
            <TapeplotChart
                session={session}
                bars={bars}
                barIntervalSeconds={300}
                timeZone="America/New_York"
                instrument="DEMO"
                interval="5 minute"
                onTouching={setTouching}
                onError={showError}
                style={{ height: 320 }}
            />
            {rows(4, 12)}
        </ScrollView>
    );
}
