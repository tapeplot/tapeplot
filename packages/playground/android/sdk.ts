import path from 'node:path';

// Finds the Android SDK and the tools the WebView check needs in it. The environment and the file system are
// passed in, so the rules can be tested without an SDK; `check.ts` gives it the real ones.

/** The environment variables that say where the SDK is, in the order they are read. */
export interface SdkEnvironment {
    ANDROID_HOME?: string;
    ANDROID_SDK_ROOT?: string;
    HOME?: string;
}

/** What the discovery reads of the file system. `list` returns the names in a directory, or null when there is none. */
export interface SdkFiles {
    exists(file: string): boolean;
    list(directory: string): readonly string[] | null;
}

/** Where Android Studio's SDK Manager puts the SDK on macOS, under the home directory. */
const MAC_SDK_PATH = ['Library', 'Android', 'sdk'];
const INSTALL_HINT = 'Install Android Studio and use its SDK Manager, or install the command-line tools and run sdkmanager';

/** The SDK's root: `ANDROID_HOME`, else `ANDROID_SDK_ROOT`, else the default macOS location. */
export function sdkRoot(env: SdkEnvironment, files: SdkFiles): string {
    for (const name of ['ANDROID_HOME', 'ANDROID_SDK_ROOT'] as const) {
        const value = env[name];
        if (value === undefined || value === '') continue;
        // A variable that is set names the SDK the user means, so a wrong one is an error rather than a reason to look elsewhere.
        if (!files.exists(value)) throw new Error(`${name} is ${value}, which does not exist. Point it at the Android SDK.`);
        return value;
    }
    if (env.HOME === undefined || env.HOME === '') throw new Error('No Android SDK: ANDROID_HOME, ANDROID_SDK_ROOT and HOME are all unset');
    const fallback = path.join(env.HOME, ...MAC_SDK_PATH);
    if (!files.exists(fallback)) {
        throw new Error(`No Android SDK: ANDROID_HOME and ANDROID_SDK_ROOT are unset and ${fallback} does not exist. ${INSTALL_HINT}.`);
    }
    return fallback;
}

/** A dotted version such as 37.0.0 as numbers, or null for a name that is not one (a preview or a stray file). */
export function parseVersion(text: string): number[] | null {
    if (!/^\d+(\.\d+)*$/.test(text)) return null;
    return text.split('.').map(Number);
}

/** Orders two versions; missing trailing parts count as zero, so 37 equals 37.0. */
export function compareVersions(a: readonly number[], b: readonly number[]): number {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const difference = (a[i] ?? 0) - (b[i] ?? 0);
        if (difference !== 0) return difference;
    }
    return 0;
}

/**
 * The entry with the highest version among `names`, each read as `prefix` followed by a dotted version.
 * Names that do not have that form are skipped. Null when none does.
 */
export function newestVersioned(names: readonly string[], prefix: string): string | null {
    let best: { name: string; version: number[] } | null = null;
    for (const name of names) {
        if (!name.startsWith(prefix)) continue;
        const version = parseVersion(name.slice(prefix.length));
        if (version && (!best || compareVersions(version, best.version) > 0)) best = { name, version };
    }
    return best?.name ?? null;
}

/** The SDK tools the shell is built, installed and driven with, as absolute paths. */
export interface AndroidTools {
    sdk: string;
    /** The build-tools version used, such as 37.0.0. */
    buildTools: string;
    /** The platform compiled against, such as android-37.0. */
    platform: string;
    aapt: string;
    aapt2: string;
    d8: string;
    zipalign: string;
    apksigner: string;
    androidJar: string;
    adb: string;
    emulator: string;
}

/** The newest installed build-tools and platform under an SDK root, and the tools in them; throws naming what is missing. */
export function androidTools(sdk: string, files: SdkFiles): AndroidTools {
    const buildToolsDirectory = path.join(sdk, 'build-tools');
    const buildTools = newestVersioned(files.list(buildToolsDirectory) ?? [], '');
    if (!buildTools) throw new Error(`No build-tools in ${buildToolsDirectory}. ${INSTALL_HINT} "build-tools;37.0.0" (or any version).`);
    const platformsDirectory = path.join(sdk, 'platforms');
    const platform = newestVersioned(files.list(platformsDirectory) ?? [], 'android-');
    if (!platform) throw new Error(`No platform in ${platformsDirectory}. ${INSTALL_HINT} "platforms;android-37.0" (or any level).`);
    const inBuildTools = (name: string): string => path.join(buildToolsDirectory, buildTools, name);
    const tools: AndroidTools = {
        sdk,
        buildTools,
        platform,
        aapt: inBuildTools('aapt'),
        aapt2: inBuildTools('aapt2'),
        d8: inBuildTools('d8'),
        zipalign: inBuildTools('zipalign'),
        apksigner: inBuildTools('apksigner'),
        androidJar: path.join(platformsDirectory, platform, 'android.jar'),
        adb: path.join(sdk, 'platform-tools', 'adb'),
        emulator: path.join(sdk, 'emulator', 'emulator')
    };
    const reinstallBuildTools = `Reinstall "build-tools;${buildTools}"`;
    // The emulator is checked only when one is to be booted (`requireEmulator`), so a phone on a cable needs none.
    const required: [string, string][] = [
        [tools.aapt, reinstallBuildTools],
        [tools.aapt2, reinstallBuildTools],
        [tools.d8, reinstallBuildTools],
        [tools.zipalign, reinstallBuildTools],
        [tools.apksigner, reinstallBuildTools],
        [tools.androidJar, `Reinstall "platforms;${platform}"`],
        [tools.adb, `${INSTALL_HINT} "platform-tools"`]
    ];
    for (const [file, hint] of required) if (!files.exists(file)) throw new Error(`${file} is missing. ${hint}.`);
    return tools;
}

/** The variables a JDK tool is looked for with. */
export interface JavaEnvironment {
    JAVA_HOME?: string;
    PATH?: string;
}

/**
 * A JDK program (`javac`, `keytool`): in `JAVA_HOME/bin` when that is set, else the first directory of `PATH`
 * that has it. macOS puts stubs in /usr/bin that fail when no JDK is installed, so the caller still runs it once.
 */
export function javaTool(name: string, env: JavaEnvironment, files: SdkFiles): string {
    const hint =
        'Install a JDK, 17 or later (for example with `brew install openjdk@17`), and put its bin directory on PATH or set JAVA_HOME';
    if (env.JAVA_HOME !== undefined && env.JAVA_HOME !== '') {
        const file = path.join(env.JAVA_HOME, 'bin', name);
        if (!files.exists(file)) throw new Error(`JAVA_HOME is ${env.JAVA_HOME}, which has no bin/${name}. ${hint}.`);
        return file;
    }
    for (const directory of (env.PATH ?? '').split(path.delimiter)) {
        if (directory === '') continue;
        const file = path.join(directory, name);
        if (files.exists(file)) return file;
    }
    throw new Error(`${name} is not on PATH and JAVA_HOME is unset. ${hint}.`);
}

/** Throws unless the SDK has the emulator, which booting an AVD needs. */
export function requireEmulator(tools: AndroidTools, files: SdkFiles): void {
    if (!files.exists(tools.emulator)) throw new Error(`${tools.emulator} is missing. ${INSTALL_HINT} "emulator" to boot an AVD.`);
}
