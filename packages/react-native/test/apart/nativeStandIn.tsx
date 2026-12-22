import { act, createElement, useEffect, useImperativeHandle, useRef, type ReactNode, type Ref } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };

interface Mounted {
    name: string;
    props: Props;
}

/** What is mounted now, in the order it was. */
const mounted = new Set<Mounted>();

/** A component that shows only its children, and whose props a test can read and call. */
const standIn = (name: string, shows: (props: Props) => boolean = () => true) =>
    function StandIn(props: Props): ReactNode {
        const here = useRef<Mounted>({ name, props });
        here.current.props = props;
        useEffect(() => {
            const { current } = here;
            mounted.add(current);
            return () => void mounted.delete(current);
        }, []);
        return shows(props) ? createElement('div', null, props.children) : null;
    };

const appStateListeners = new Set<(state: string) => void>();
const motionListeners = new Set<(reduced: boolean) => void>();

/** What the stand-in's device is set to, and what was asked of it. */
export const device = {
    os: 'ios',
    scheme: 'light' as string | null | undefined,
    fontScale: 1,
    reducedMotion: false,
    shared: [] as unknown[],
    /** What a screen reader was told to say. */
    announced: [] as string[],
    /** Where every View is across the window, for one that measures itself. */
    place: { x: 0, width: 390 },
    /** The frames posted to each WebView mounted, in the order they were mounted. */
    webViews: [] as { frames: string[]; mounted: boolean }[],
    setAppState: (state: string): Promise<void> => act(async () => appStateListeners.forEach((listener) => listener(state))),
    listeners: (): number => appStateListeners.size + motionListeners.size
};

const listening = <T,>(listeners: Set<T>) => ({
    add: (_type: string, listener: T): { remove(): void } => {
        listeners.add(listener);
        return { remove: () => void listeners.delete(listener) };
    }
});

const WebViewStandIn = standIn('WebView');

function WebView({ ref, ...props }: Props & { ref?: Ref<{ postMessage(frame: string): void }> }): ReactNode {
    const record = useRef({ frames: [] as string[], mounted: true });
    useImperativeHandle(ref, () => ({ postMessage: (frame: string) => void record.current.frames.push(frame) }), []);
    useEffect(() => {
        const { current } = record;
        device.webViews.push(current);
        return () => void (current.mounted = false);
    }, []);
    return createElement(WebViewStandIn, props);
}

const ViewStandIn = standIn('View');

function View({ ref, ...props }: Props & { ref?: Ref<{ measureInWindow(told: (...place: number[]) => void): void }> }): ReactNode {
    useImperativeHandle(ref, () => ({ measureInWindow: (told) => told(device.place.x, 0, device.place.width, 44) }), []);
    return createElement(ViewStandIn, props);
}

export const native = {
    webview: { WebView },
    reactNative: {
        View,
        Text: standIn('Text'),
        Pressable: standIn('Pressable'),
        ScrollView: standIn('ScrollView'),
        KeyboardAvoidingView: standIn('KeyboardAvoidingView'),
        TextInput: standIn('TextInput'),
        Modal: standIn('Modal', (props) => props['visible'] !== false),
        AppState: { currentState: undefined, addEventListener: listening(appStateListeners).add },
        AccessibilityInfo: {
            isReduceMotionEnabled: async () => device.reducedMotion,
            addEventListener: listening(motionListeners).add,
            announceForAccessibility: (words: string) => void device.announced.push(words)
        },
        Platform: {
            get OS() {
                return device.os;
            }
        },
        Share: { share: async (...given: unknown[]) => void device.shared.push(given) },
        useWindowDimensions: () => ({ width: 390, height: 800, scale: 3, fontScale: device.fontScale }),
        useColorScheme: () => device.scheme
    }
};

/** The props of every mounted component of this name that `matches`. */
export const all = (name: string, matches: (props: Props) => boolean = () => true): Props[] =>
    [...mounted].filter((one) => one.name === name && matches(one.props)).map(({ props }) => props);

/** The props of the one that matches; throws when there is not exactly one. */
export function one(name: string, matches?: (props: Props) => boolean): Props {
    const found = all(name, matches);
    if (found.length !== 1) throw new Error(`Expected one ${name}, found ${found.length}`);
    return found[0]!;
}

/** The control a screen reader calls `label`. */
export const control = (label: string): Props => one('Pressable', (props) => props['accessibilityLabel'] === label);

/** Presses it, as a finger would: not at all while it is disabled. */
export async function press(label: string): Promise<void> {
    const { onPress, disabled } = control(label);
    if (disabled === true) throw new Error(`"${label}" is disabled`);
    await act(async () => (onPress as () => void)());
}
