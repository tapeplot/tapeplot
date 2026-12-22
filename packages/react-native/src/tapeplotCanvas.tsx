import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { AppState, Platform, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView } from 'react-native-webview';
import { chartPageHtml } from './chartPage';
import { useChartTheme, type ThemeChoice } from './look';
import { TEXT_SCALE_LIMITS, type ChartInsets } from './protocol';
import type { TapeplotSession } from './session';
import { useTapeplotSnapshot } from './useSession';

/** The props of `TapeplotCanvas`. */
export interface TapeplotCanvasProps {
    /** What it shows (`useTapeplotSession`). One canvas at a time shows a session. */
    session: TapeplotSession;
    /** The chart's colors; the device's light or dark setting when absent. */
    theme?: ThemeChoice;
    /** How much larger than usual the chart's text and marks are; the device's font scale when absent, up to `maxTextScale`. */
    textScale?: number;
    /** The most the device's font scale enlarges the chart, which has less room for its bars the larger its text; 1.6 when absent. */
    maxTextScale?: number;
    /** Room to leave free at the edges, in points, as the safe area of a chart that fills the screen. The background still fills it. */
    insets?: Partial<ChartInsets>;
    /** What a screen reader calls the chart, before what the chart shows; the chart's own description names it when absent. */
    accessibilityLabel?: string;
    /**
     * Called when a touch becomes the chart's own, as a sideways pan or a pinch does, and when it ends. A list around the
     * chart can stop scrolling meanwhile (`scrollEnabled`); on Android the canvas already keeps the list from taking the touch.
     */
    onTouching?: (touching: boolean) => void;
    /** Lets Safari's and Chrome's developer tools look into the page. For development only. */
    debuggable?: boolean;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}

const NO_INSETS: Partial<ChartInsets> = {};
const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

/** Where the page is said to come from: nowhere, so it shares cookies, storage and permissions with no site. */
const PAGE_URL = 'about:blank';

/**
 * Where a session's chart is drawn. It holds the WebView with the chart page, which comes with the package and never loads
 * anything: it opens no address, runs no script but its own and has no access to files. The page loads as soon as the canvas is
 * mounted, whether or not the session has anything open.
 */
export function TapeplotCanvas(props: TapeplotCanvasProps): ReactNode {
    const { session, insets = NO_INSETS, maxTextScale = 1.6, accessibilityLabel, onTouching, debuggable = false, style, testID } = props;
    const theme = useChartTheme(props.theme);
    const { fontScale } = useWindowDimensions();
    const textScale = Math.min(
        Math.max(props.textScale ?? Math.min(fontScale, maxTextScale), TEXT_SCALE_LIMITS.min),
        TEXT_SCALE_LIMITS.max
    );
    const { page, status, touching, description, chart } = useTapeplotSnapshot(session);
    const web = useRef<WebView<object>>(null);
    const { top = 0, right = 0, bottom = 0, left = 0 } = insets;

    useEffect(() => {
        session.watch(session.setLook({ theme, textScale, insets: { top, right, bottom, left } }));
    }, [session, theme, textScale, top, right, bottom, left]);

    useEffect(() => {
        if (status === 'failed') return undefined;
        session.connect(page, (frame) => {
            if (!web.current) throw new Error('The chart page has no WebView');
            web.current.postMessage(frame);
        });
        return () => session.disconnect(page);
        // Only the page: a failed session loads the next one under a new number.
    }, [session, page, status === 'failed']);

    useEffect(() => {
        // `inactive`, as under a system sheet, is not away: the chart is still seen.
        const follow = (state: unknown): void => session.setActive(state !== 'background');
        follow(AppState.currentState);
        const subscription = AppState.addEventListener('change', follow);
        return () => subscription.remove();
    }, [session]);

    useEffect(() => {
        onTouching?.(touching);
    }, [touching, onTouching]);

    const source = useMemo(() => ({ html: chartPageHtml(), baseUrl: PAGE_URL }), []);
    const lose = useCallback((reason: string) => session.lose(page, reason), [session, page]);
    const label = [accessibilityLabel, description].filter((part) => part !== undefined && part !== '').join('. ');

    return (
        <View
            style={[{ overflow: 'hidden', backgroundColor: theme.bg }, style]}
            accessible
            accessibilityRole="image"
            accessibilityLabel={label === '' ? 'Chart' : label}
            {...(testID === undefined ? {} : { testID })}
        >
            {status === 'failed' ? null : (
                <WebView<object>
                    key={page}
                    ref={web}
                    source={source}
                    style={[FILL, { backgroundColor: theme.bg }]}
                    // The wrapper speaks for the chart. The page's own copy of the description would be read a second time.
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    onMessage={(event) => session.receive(page, event.nativeEvent.data)}
                    onContentProcessDidTerminate={() => lose('The system ended the chart page')}
                    onRenderProcessGone={() => lose('The system ended the chart page')}
                    onError={(event) => lose(`The chart page could not be loaded: ${event.nativeEvent.description}`)}
                    // Every address is let through to the next line, which refuses all but the page itself: one that is not on the
                    // list would be opened in the device's browser instead.
                    originWhitelist={['*']}
                    onShouldStartLoadWithRequest={({ url }) => url === PAGE_URL}
                    onOpenWindow={() => undefined}
                    javaScriptEnabled
                    javaScriptCanOpenWindowsAutomatically={false}
                    setSupportMultipleWindows={false}
                    allowFileAccess={false}
                    allowFileAccessFromFileURLs={false}
                    allowUniversalAccessFromFileURLs={false}
                    allowsLinkPreview={false}
                    allowsBackForwardNavigationGestures={false}
                    mixedContentMode="never"
                    domStorageEnabled={false}
                    sharedCookiesEnabled={false}
                    thirdPartyCookiesEnabled={false}
                    geolocationEnabled={false}
                    saveFormDataDisabled
                    webviewDebuggingEnabled={debuggable}
                    // The page never scrolls, so a vertical swipe the chart leaves alone is the list's around it.
                    scrollEnabled={false}
                    bounces={false}
                    overScrollMode="never"
                    // On Android this keeps every view around from taking the touch over, so it is on only for the chart's own.
                    // With a drawing tool armed the next one is, whichever way it goes.
                    nestedScrollEnabled={Platform.OS === 'android' && (touching || (chart !== null && chart.tool !== null))}
                    automaticallyAdjustContentInsets={false}
                    contentInsetAdjustmentBehavior="never"
                    setBuiltInZoomControls={false}
                    textZoom={100}
                    textInteractionEnabled={false}
                    showsHorizontalScrollIndicator={false}
                    showsVerticalScrollIndicator={false}
                />
            )}
        </View>
    );
}
