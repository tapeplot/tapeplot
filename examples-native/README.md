# The React Native example

A small Expo app that runs [`@tapeplot/react-native`](../docs/react-native.md) from this checkout's build. It has four
screens: an editable chart with live bars, a chart in a scrolling list, a replay (as usual or blind, with companion
charts), and measurements of what the bridge costs. Its bars are generated and nothing in it uses the network.

It is outside the repository's own install, with a lockfile of its own, so that nobody needs React Native to work on
Tapeplot. `bun install` at the repository root does not install it, and `bun test` does not run it.

## Running it

You need Xcode for iOS, and the Android SDK for Android.

1. At the repository root, run `bun install` and `bun run build`. The app uses the packages' `dist/` folders, so build
   again after changing one.
2. In this folder, run `bun install`, then `bunx expo prebuild --no-install` to write the `ios/` and `android/` projects
   (git ignores both). For iOS, also run `pod install` in `ios/`.
3. Build and run a release, which holds its JavaScript and needs no server:
    - iOS: `bunx expo run:ios --configuration Release`
    - Android: `bunx expo run:android --variant release`
      Gradle does not look at the packages' `dist/` folders, so after a change to one alone it keeps the old JavaScript.
      Delete `android/app/build/generated/assets/react` first.

`bun run start` serves a development build on port 8094.

## What the type check is for

The repository checks `@tapeplot/react-native` against a short list of React Native's types
(`packages/react-native/types/`), as React Native is not installed there. `bun run type-check` here checks the app and
the package's source against the real types. Run it after changing either.
