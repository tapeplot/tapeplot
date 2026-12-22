import type { Component } from 'react';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';

// The part of react-native-webview this package uses. See react-native.d.ts for why it is written out here.

export type WebViewMessageEvent = NativeSyntheticEvent<{ data: string }>;

export interface WebViewProps extends ViewProps {
    source: { html: string; baseUrl?: string };
    originWhitelist?: string[];
    onMessage?: (event: WebViewMessageEvent) => void;
    onShouldStartLoadWithRequest?: (request: { url: string }) => boolean;
    onOpenWindow?: (event: NativeSyntheticEvent<{ targetUrl: string }>) => void;
    onError?: (event: NativeSyntheticEvent<{ description: string }>) => void;
    onContentProcessDidTerminate?: (event: NativeSyntheticEvent<object>) => void;
    onRenderProcessGone?: (event: NativeSyntheticEvent<{ didCrash: boolean }>) => void;
    javaScriptEnabled?: boolean;
    javaScriptCanOpenWindowsAutomatically?: boolean;
    setSupportMultipleWindows?: boolean;
    allowFileAccess?: boolean;
    allowFileAccessFromFileURLs?: boolean;
    allowUniversalAccessFromFileURLs?: boolean;
    allowsLinkPreview?: boolean;
    allowsBackForwardNavigationGestures?: boolean;
    mixedContentMode?: 'never' | 'always' | 'compatibility';
    domStorageEnabled?: boolean;
    sharedCookiesEnabled?: boolean;
    thirdPartyCookiesEnabled?: boolean;
    geolocationEnabled?: boolean;
    saveFormDataDisabled?: boolean;
    webviewDebuggingEnabled?: boolean;
    scrollEnabled?: boolean;
    bounces?: boolean;
    overScrollMode?: 'always' | 'content' | 'never';
    nestedScrollEnabled?: boolean;
    automaticallyAdjustContentInsets?: boolean;
    contentInsetAdjustmentBehavior?: 'automatic' | 'scrollableAxes' | 'never' | 'always';
    setBuiltInZoomControls?: boolean;
    scalesPageToFit?: boolean;
    textZoom?: number;
    textInteractionEnabled?: boolean;
    showsHorizontalScrollIndicator?: boolean;
    showsVerticalScrollIndicator?: boolean;
}

/** `P` is what the package's own declaration has, whose default leaves no props at all under strict checks: name one. */
export declare class WebView<P = undefined> extends Component<WebViewProps & P> {
    postMessage: (message: string) => void;
}
