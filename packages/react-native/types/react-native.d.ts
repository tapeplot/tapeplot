import type { Component, ReactNode, Ref } from 'react';

// The part of React Native this package uses, written out so that the package can be checked here without installing React
// Native, which nothing else in the repository needs. The example app has the real types, and its type check reads this
// package's source against them (examples-native/README.md), so a mistake here does not go unseen.

export type StyleProp<T> = T | false | null | undefined | readonly StyleProp<T>[];

type Size = number | 'auto' | `${number}%`;

export interface ViewStyle {
    flex?: number;
    flexDirection?: 'row' | 'column';
    flexWrap?: 'wrap' | 'nowrap';
    flexShrink?: number;
    flexGrow?: number;
    alignItems?: 'flex-start' | 'flex-end' | 'center' | 'stretch' | 'baseline';
    justifyContent?: 'flex-start' | 'flex-end' | 'center' | 'space-between';
    gap?: number;
    columnGap?: number;
    rowGap?: number;
    position?: 'absolute' | 'relative';
    top?: Size;
    right?: Size;
    bottom?: Size;
    left?: Size;
    width?: Size;
    height?: Size;
    minWidth?: Size;
    minHeight?: Size;
    maxHeight?: Size;
    margin?: Size;
    marginLeft?: Size;
    marginTop?: Size;
    padding?: Size;
    paddingHorizontal?: Size;
    paddingVertical?: Size;
    paddingBottom?: Size;
    paddingTop?: Size;
    backgroundColor?: string;
    borderColor?: string;
    borderWidth?: number;
    borderTopWidth?: number;
    borderBottomWidth?: number;
    borderLeftWidth?: number;
    borderRightWidth?: number;
    borderTopColor?: string;
    borderBottomColor?: string;
    borderLeftColor?: string;
    borderRightColor?: string;
    borderRadius?: number;
    borderTopLeftRadius?: number;
    borderTopRightRadius?: number;
    opacity?: number;
    overflow?: 'visible' | 'hidden';
    transform?: { rotate: string }[];
}

export interface TextStyle extends ViewStyle {
    color?: string;
    fontSize?: number;
    fontWeight?: '400' | '500' | '600' | '700';
    fontVariant?: 'tabular-nums'[];
    lineHeight?: number;
    letterSpacing?: number;
    textAlign?: 'left' | 'center' | 'right';
    textTransform?: 'uppercase' | 'none';
}

export interface NativeSyntheticEvent<T> {
    nativeEvent: T;
}

export type LayoutChangeEvent = NativeSyntheticEvent<{ layout: { x: number; y: number; width: number; height: number } }>;

export type GestureResponderEvent = NativeSyntheticEvent<{ locationX: number; pageX: number }>;

export type AccessibilityRole = 'button' | 'adjustable' | 'image' | 'header' | 'none' | 'summary' | 'text' | 'radio' | 'switch';

export interface AccessibilityProps {
    accessible?: boolean;
    accessibilityRole?: AccessibilityRole;
    accessibilityLabel?: string;
    accessibilityHint?: string;
    accessibilityState?: { disabled?: boolean; selected?: boolean; checked?: boolean };
    accessibilityValue?: { min?: number; max?: number; now?: number; text?: string };
    accessibilityActions?: readonly { name: string; label?: string }[];
    onAccessibilityAction?: (event: NativeSyntheticEvent<{ actionName: string }>) => void;
    accessibilityElementsHidden?: boolean;
    accessibilityViewIsModal?: boolean;
    accessibilityLiveRegion?: 'none' | 'polite' | 'assertive';
    importantForAccessibility?: 'auto' | 'yes' | 'no' | 'no-hide-descendants';
}

export interface GestureResponderHandlers {
    onStartShouldSetResponder?: (event: GestureResponderEvent) => boolean;
    onMoveShouldSetResponder?: (event: GestureResponderEvent) => boolean;
    onResponderTerminationRequest?: (event: GestureResponderEvent) => boolean;
    onResponderGrant?: (event: GestureResponderEvent) => void;
    onResponderMove?: (event: GestureResponderEvent) => void;
    onResponderRelease?: (event: GestureResponderEvent) => void;
    onResponderTerminate?: (event: GestureResponderEvent) => void;
}

export interface ViewProps extends AccessibilityProps, GestureResponderHandlers {
    children?: ReactNode;
    style?: StyleProp<ViewStyle>;
    testID?: string;
    pointerEvents?: 'box-none' | 'none' | 'box-only' | 'auto';
    collapsable?: boolean;
    onLayout?: (event: LayoutChangeEvent) => void;
}

export declare class View extends Component<ViewProps> {
    measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void;
}

export interface TextProps extends AccessibilityProps {
    children?: ReactNode;
    style?: StyleProp<TextStyle>;
    numberOfLines?: number;
    maxFontSizeMultiplier?: number | null;
    testID?: string;
}

export declare class Text extends Component<TextProps> {}

export interface PressableProps extends AccessibilityProps {
    children?: ReactNode;
    style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
    disabled?: boolean | null;
    hitSlop?: number;
    onPress?: ((event: GestureResponderEvent) => void) | null;
    testID?: string;
}

export declare function Pressable(props: PressableProps): ReactNode;

export interface ScrollViewProps extends ViewProps {
    horizontal?: boolean;
    showsHorizontalScrollIndicator?: boolean;
    contentContainerStyle?: StyleProp<ViewStyle>;
    keyboardShouldPersistTaps?: 'always' | 'never' | 'handled';
}

export declare class ScrollView extends Component<ScrollViewProps> {}

export interface ModalProps {
    children?: ReactNode;
    visible?: boolean;
    transparent?: boolean;
    animationType?: 'none' | 'slide' | 'fade';
    onRequestClose?: () => void;
    supportedOrientations?: ('portrait' | 'landscape')[];
    statusBarTranslucent?: boolean;
    navigationBarTranslucent?: boolean;
}

export declare class Modal extends Component<ModalProps> {}

export interface KeyboardAvoidingViewProps extends ViewProps {
    behavior?: 'height' | 'position' | 'padding';
}

export declare class KeyboardAvoidingView extends Component<KeyboardAvoidingViewProps> {}

export interface TextInputProps extends AccessibilityProps {
    ref?: Ref<TextInput>;
    style?: StyleProp<TextStyle>;
    value?: string;
    autoFocus?: boolean;
    multiline?: boolean;
    maxLength?: number;
    placeholder?: string;
    placeholderTextColor?: string;
    onChangeText?: (text: string) => void;
    testID?: string;
}

export declare class TextInput extends Component<TextInputProps> {}

export type AppStateStatus = 'active' | 'background' | 'inactive' | 'unknown' | 'extension';

export declare const AppState: {
    currentState: AppStateStatus;
    addEventListener(type: 'change', listener: (state: AppStateStatus) => void): { remove(): void };
};

export declare const AccessibilityInfo: {
    isReduceMotionEnabled(): Promise<boolean>;
    announceForAccessibility(announcement: string): void;
    addEventListener(type: 'reduceMotionChanged', listener: (enabled: boolean) => void): { remove(): void };
};

export declare const Platform: { OS: 'ios' | 'android' | 'windows' | 'macos' | 'web' };

export declare const Share: {
    share(content: { url: string; title?: string; message?: string }, options?: { subject?: string }): Promise<{ action: string }>;
};

export declare function useWindowDimensions(): { width: number; height: number; scale: number; fontScale: number };

export declare function useColorScheme(): 'light' | 'dark' | 'unspecified' | null | undefined;
