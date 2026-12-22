import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { libraryPackages } from './libraryPackages.ts';

/*
 * Every object and array an entry point exports (a theme, a table of sizes, a default) is frozen all the way down, so
 * that no code importing it can change what every other import sees. This walks every exported value of every entry
 * of every package, and everything those values hold, and fails on anything that can still be changed. Functions and
 * classes are code, not shared data, and are not walked. @tapeplot/react-native imports React Native, which is not installed
 * here, so its exports are walked with a stand-in for it.
 */

const entries = libraryPackages().flatMap((library) =>
    library.manifest.entries.map((entry) => ({ specifier: entry.specifier, source: path.join(library.dir, `src/${entry.stem}.ts`) }))
);

/** Every name the package takes from React Native, as far as importing it goes: a component or an object that is never used. */
const standIn = (names: readonly string[]) => () => Object.fromEntries(names.map((name) => [name, () => null]));
void mock.module(
    'react-native',
    standIn([
        'AccessibilityInfo',
        'AppState',
        'KeyboardAvoidingView',
        'Modal',
        'Platform',
        'Pressable',
        'ScrollView',
        'Share',
        'Text',
        'TextInput',
        'View',
        'useColorScheme',
        'useWindowDimensions'
    ])
);
void mock.module('react-native-webview', standIn(['WebView']));

/** The paths, from the export's name, of every object or array under `value` that is not frozen. */
function unfrozen(value: unknown, at: string, seen: Set<object>): string[] {
    if (typeof value !== 'object' || value === null || seen.has(value)) return [];
    seen.add(value);
    if (ArrayBuffer.isView(value)) return [`${at} (a typed array, which cannot be frozen)`];
    const own = Object.isFrozen(value) ? [] : [at];
    return [...own, ...Reflect.ownKeys(value).flatMap((key) => unfrozen(Reflect.get(value, key), `${at}.${String(key)}`, seen))];
}

describe('every exported object is frozen', () => {
    for (const { specifier, source } of entries) {
        test(`in ${specifier}`, async () => {
            const module: Record<string, unknown> = await import(source);
            const shared = Object.entries(module).filter(([, value]) => typeof value === 'object' && value !== null);
            expect(shared.length).toBeGreaterThan(0);
            expect(shared.flatMap(([name, value]) => unfrozen(value, name, new Set()))).toEqual([]);
        });
    }
});
