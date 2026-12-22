import { useChartTheme } from '@tapeplot/react-native';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

export function Row({ children }: { children: ReactNode }): ReactNode {
    return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 10, paddingVertical: 4 }}>{children}</View>;
}

export function Button({ title, on = false, onPress }: { title: string; on?: boolean; onPress: () => void }): ReactNode {
    const theme = useChartTheme();
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={title}
            accessibilityState={{ selected: on }}
            onPress={onPress}
            style={{
                minHeight: 44,
                justifyContent: 'center',
                paddingHorizontal: 12,
                borderRadius: 10,
                backgroundColor: on ? theme.accent : theme.panel
            }}
        >
            <Text style={{ color: on ? theme.onAccent : theme.text, fontWeight: '600' }}>{title}</Text>
        </Pressable>
    );
}
