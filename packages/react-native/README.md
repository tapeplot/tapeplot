# @tapeplot/react-native

**[tapeplot.dev](https://tapeplot.dev)** · [Documentation](https://github.com/tapeplot/tapeplot/blob/main/docs/react-native.md)

Tapeplot charts, live bars, drawings and trade-story replays in a React Native app, with native controls. A WebView draws
the chart from a page that is inside the package, so it needs no network and no second renderer.

`react`, `react-native` and `react-native-webview` are peer dependencies: your app provides them. The package has no
native code of its own.

<!-- quoted from: examples-native/src/replayScreen.tsx -->

```tsx
        <StoryPlayer
            session={session}
            story={story}
            blind={blind}
            onMark={() => {
                Haptics.selectionAsync().catch(showError);
            }}
            onError={showError}
            style={{ flex: 1 }}
        >
```

`TapeplotChart` is an editable chart, `StoryPlayer` a replay with its controls, its companion charts and blind play, and `TapeplotCanvas` the chart alone, to
load early and keep. A `TapeplotSession` (`useTapeplotSession`) drives any of them: it opens charts and stories, streams
bars, sends chart commands and takes pictures. See
[React Native](https://github.com/tapeplot/tapeplot/blob/main/docs/react-native.md).

Copyright 2026 Meteoric, LLC. Licensed under the Apache License 2.0; see `LICENSE` and `NOTICE`.
