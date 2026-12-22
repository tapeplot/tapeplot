import { useChartTheme, useTapeplotSession, type TapeplotSession } from '@tapeplot/react-native';
import { useCallback, useState, type ReactNode } from 'react';
import { Text } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ChartScreen } from './src/chartScreen';
import { CostScreen } from './src/costScreen';
import { ListScreen } from './src/listScreen';
import { ReplayScreen } from './src/replayScreen';
import { Button, Row } from './src/ui';

const SCREENS = ['Chart', 'List', 'Replay', 'Cost'] as const;

export function App(): ReactNode {
    const theme = useChartTheme();
    const [screen, setScreen] = useState<(typeof SCREENS)[number]>('Chart');
    const [error, setError] = useState<string | null>(null);
    const showError = useCallback((failure: Error) => {
        console.error(failure);
        setError(`${failure.name}: ${failure.message}`);
    }, []);
    const session: TapeplotSession = useTapeplotSession();
    return (
        <SafeAreaProvider>
            <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
                <Row>
                    {SCREENS.map((name) => (
                        <Button key={name} title={name} on={name === screen} onPress={() => setScreen(name)} />
                    ))}
                </Row>
                {error === null ? null : (
                    <Text accessibilityRole="alert" onPress={() => setError(null)} style={{ color: theme.neg, padding: 10 }}>
                        {error}
                    </Text>
                )}
                {screen === 'Chart' ? <ChartScreen session={session} showError={showError} /> : null}
                {screen === 'List' ? <ListScreen showError={showError} /> : null}
                {screen === 'Replay' ? <ReplayScreen session={session} showError={showError} /> : null}
                {screen === 'Cost' ? <CostScreen showError={showError} /> : null}
            </SafeAreaView>
        </SafeAreaProvider>
    );
}
