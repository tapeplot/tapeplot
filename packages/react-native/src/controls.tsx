import type { ChartTheme } from '@tapeplot/web';
import type { ReactNode } from 'react';
import { Pressable, Text, View, type AccessibilityProps } from 'react-native';

/** The least side of anything a finger presses, in points. */
export const TOUCH_TARGET = 44;

/** How a control is drawn while it cannot be used, or is pressed. */
const DISABLED_OPACITY = 0.38;
const PRESSED_OPACITY = 0.6;

/** A button of the controls: a target a finger can hit, with a name for a screen reader. */
export function ControlButton(
    props: Pick<AccessibilityProps, 'accessibilityHint'> & {
        label: string;
        theme: ChartTheme;
        onPress: () => void;
        disabled?: boolean;
        selected?: boolean;
        /** Filled with the accent, for the one thing a row is for. */
        primary?: boolean;
        children: ReactNode;
        testID?: string;
    }
): ReactNode {
    const { label, theme, onPress, disabled = false, selected = false, primary = false, children, accessibilityHint, testID } = props;
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled, selected }}
            {...(accessibilityHint === undefined ? {} : { accessibilityHint })}
            {...(testID === undefined ? {} : { testID })}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => ({
                minWidth: TOUCH_TARGET,
                minHeight: TOUCH_TARGET,
                paddingHorizontal: 10,
                borderRadius: 10,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: primary ? theme.accent : selected ? theme.line : 'transparent',
                opacity: disabled ? DISABLED_OPACITY : pressed ? PRESSED_OPACITY : 1
            })}
        >
            {children}
        </Pressable>
    );
}

/** The words on a button. */
export function ControlText({ color, children }: { color: string; children: ReactNode }): ReactNode {
    return <Text style={{ color, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{children}</Text>;
}

/** The triangle of a play button, pointing the way it goes, drawn from a box's border as React Native has no shapes of its own. */
export function Triangle({ color, direction, size }: { color: string; direction: 1 | -1; size: number }): ReactNode {
    const side = {
        width: 0,
        height: 0,
        borderTopWidth: size / 2,
        borderBottomWidth: size / 2,
        borderTopColor: 'transparent',
        borderBottomColor: 'transparent'
    };
    const depth = size * 0.8;
    return (
        <View
            style={
                direction === 1
                    ? { ...side, borderLeftWidth: depth, borderLeftColor: color }
                    : { ...side, borderRightWidth: depth, borderRightColor: color }
            }
        />
    );
}

/** An upright bar of the pause and step buttons. */
export function Bar({ color, height }: { color: string; height: number }): ReactNode {
    return <View style={{ width: Math.max(3, height / 4), height, borderRadius: 1, backgroundColor: color }} />;
}
