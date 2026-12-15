// node:test rather than bun:test, which `bun test` runs alike: the playground's type check covers this file,
// and Bun's own test types are not installed. The Android check itself needs a device and is not run here;
// these are the rules in it that need none.
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, test } from 'node:test';
import { densityPixelRatio, devtoolsSocket, parseArguments, parseDevices, parseForwardPort, parsePid, reversesPort } from './adbOutput';
import { androidTools, javaTool, newestVersioned, requireEmulator, sdkRoot, type SdkFiles } from './sdk';

/** A file system of the given files; a directory exists when a file is under it, and lists its direct children. */
function fakeFiles(paths: readonly string[]): SdkFiles {
    const directories = new Map<string, Set<string>>();
    for (const file of paths) {
        let child = file;
        for (let parent = path.dirname(file); parent !== child; child = parent, parent = path.dirname(parent)) {
            const names = directories.get(parent) ?? new Set<string>();
            names.add(path.basename(child));
            directories.set(parent, names);
        }
    }
    return {
        exists: (file) => paths.includes(file) || directories.has(file),
        list: (directory) => {
            const names = directories.get(directory);
            return names ? [...names] : null;
        }
    };
}

/** An SDK at `root` with the given build-tools and platforms, each complete. */
function sdkFiles(root: string, buildTools: readonly string[], platforms: readonly string[]): string[] {
    return [
        ...buildTools.flatMap((version) =>
            ['aapt', 'aapt2', 'd8', 'zipalign', 'apksigner'].map((tool) => path.join(root, 'build-tools', version, tool))
        ),
        ...platforms.map((platform) => path.join(root, 'platforms', platform, 'android.jar')),
        path.join(root, 'platform-tools', 'adb'),
        path.join(root, 'emulator', 'emulator')
    ];
}

void describe('finding the SDK', () => {
    const files = fakeFiles([
        ...sdkFiles('/home/me/Library/Android/sdk', ['35.0.0'], ['android-35']),
        ...sdkFiles('/opt/sdk', ['35.0.0'], ['android-35'])
    ]);

    void test('ANDROID_HOME comes first, then ANDROID_SDK_ROOT, then the macOS default', () => {
        assert.equal(sdkRoot({ ANDROID_HOME: '/opt/sdk', ANDROID_SDK_ROOT: '/nowhere', HOME: '/home/me' }, files), '/opt/sdk');
        assert.equal(sdkRoot({ ANDROID_SDK_ROOT: '/opt/sdk', HOME: '/home/me' }, files), '/opt/sdk');
        assert.equal(sdkRoot({ ANDROID_HOME: '', HOME: '/home/me' }, files), '/home/me/Library/Android/sdk');
    });

    void test('a variable naming a missing directory is an error, not a reason to look elsewhere', () => {
        assert.throws(
            () => sdkRoot({ ANDROID_HOME: '/nowhere', HOME: '/home/me' }, files),
            /ANDROID_HOME is \/nowhere, which does not exist/
        );
    });

    void test('no SDK anywhere says how to get one', () => {
        assert.throws(
            () => sdkRoot({ HOME: '/elsewhere' }, files),
            /No Android SDK.*\/elsewhere\/Library\/Android\/sdk does not exist.*SDK Manager/
        );
        assert.throws(() => sdkRoot({}, files), /HOME are all unset/);
    });
});

void describe('choosing build-tools and a platform', () => {
    void test('the newest version wins, compared as numbers, and other names are skipped', () => {
        assert.equal(newestVersioned(['35.0.0', '9.0.0', '37.0.0', '36.1.0', '37.0.0-rc1', '.DS_Store'], ''), '37.0.0');
        assert.equal(newestVersioned(['android-34', 'android-37.0', 'android-36', 'android-VanillaIceCream'], 'android-'), 'android-37.0');
        assert.equal(newestVersioned(['android-36.1', 'android-36'], 'android-'), 'android-36.1');
        assert.equal(newestVersioned(['android-Baklava'], 'android-'), null);
    });

    void test('the tools come from the newest build-tools and platform installed', () => {
        const root = '/sdk';
        const tools = androidTools(
            root,
            fakeFiles(sdkFiles(root, ['35.0.0', '37.0.0', '36.0.0'], ['android-34', 'android-37.0', 'android-36']))
        );
        assert.equal(tools.buildTools, '37.0.0');
        assert.equal(tools.platform, 'android-37.0');
        assert.equal(tools.d8, '/sdk/build-tools/37.0.0/d8');
        assert.equal(tools.androidJar, '/sdk/platforms/android-37.0/android.jar');
        assert.equal(tools.adb, '/sdk/platform-tools/adb');
    });

    void test('each missing piece is an error that names it', () => {
        const root = '/sdk';
        const complete = sdkFiles(root, ['37.0.0'], ['android-37.0']);
        const without = (part: string): SdkFiles => fakeFiles(complete.filter((file) => !file.includes(part)));
        assert.throws(() => androidTools(root, without('build-tools')), /No build-tools in \/sdk\/build-tools/);
        assert.throws(() => androidTools(root, without('platforms')), /No platform in \/sdk\/platforms/);
        assert.throws(() => androidTools(root, without('/aapt2')), /\/sdk\/build-tools\/37.0.0\/aapt2 is missing/);
        assert.throws(() => androidTools(root, without('platform-tools')), /\/sdk\/platform-tools\/adb is missing.*"platform-tools"/);
        // The emulator is needed only to boot an AVD.
        const tools = androidTools(root, without('emulator'));
        assert.throws(() => requireEmulator(tools, without('emulator')), /\/sdk\/emulator\/emulator is missing/);
    });
});

void describe('finding the JDK', () => {
    const files = fakeFiles(['/jdk/bin/javac', '/jdk/bin/keytool', '/usr/local/bin/javac']);

    void test('JAVA_HOME comes first, then PATH in order', () => {
        assert.equal(javaTool('javac', { JAVA_HOME: '/jdk', PATH: '/usr/local/bin' }, files), '/jdk/bin/javac');
        assert.equal(
            javaTool('javac', { PATH: `/usr/bin${path.delimiter}/usr/local/bin${path.delimiter}/jdk/bin` }, files),
            '/usr/local/bin/javac'
        );
    });

    void test('a missing JDK tool says how to get one', () => {
        assert.throws(() => javaTool('keytool', { PATH: '/usr/local/bin' }, files), /keytool is not on PATH.*Install a JDK/);
        assert.throws(() => javaTool('javac', { JAVA_HOME: '/nowhere' }, files), /JAVA_HOME is \/nowhere, which has no bin\/javac/);
    });
});

void describe('reading adb', () => {
    void test('attached devices with their states, after any daemon start-up lines', () => {
        const output = [
            '* daemon not running; starting now at tcp:5037',
            '* daemon started successfully',
            'List of devices attached',
            'emulator-5554\tdevice',
            'R58M123ABC\tunauthorized',
            ''
        ].join('\n');
        assert.deepEqual(parseDevices(output), [
            { serial: 'emulator-5554', state: 'device' },
            { serial: 'R58M123ABC', state: 'unauthorized' }
        ]);
        assert.deepEqual(parseDevices('List of devices attached\n\n'), []);
        assert.throws(() => parseDevices('error: protocol fault'), /no device list/);
    });

    void test('the WebView DevTools socket of one process, and none before it opens', () => {
        const procNetUnix = [
            'Num       RefCount Protocol Flags    Type St Inode Path',
            '0000000000000000: 00000002 00000000 00010000 0001 01 41230 @webview_devtools_remote_4211',
            '0000000000000000: 00000002 00000000 00010000 0001 01 40123 @chrome_devtools_remote',
            '0000000000000000: 00000002 00000000 00010000 0001 01 41231 @webview_devtools_remote_42',
            '0000000000000000: 00000003 00000000 00000000 0001 03 40125 /dev/socket/logdw'
        ].join('\n');
        assert.equal(devtoolsSocket(procNetUnix, 42), 'webview_devtools_remote_42');
        assert.equal(devtoolsSocket(procNetUnix, 4211), 'webview_devtools_remote_4211');
        // A process id that is only the start of another's is not a match.
        assert.equal(devtoolsSocket(procNetUnix, 421), null);
        assert.throws(() => devtoolsSocket(procNetUnix, 0), /process id/);
    });

    void test('one process id from pidof', () => {
        assert.equal(parsePid('4211\n', 'app'), 4211);
        assert.throws(() => parsePid('', 'app'), /Expected one process for app/);
        assert.throws(() => parsePid('12 13', 'app'), /Expected one process/);
    });

    void test('the pixel ratio from the screen density, the override first', () => {
        assert.equal(densityPixelRatio('Physical density: 420\n'), 2.625);
        assert.equal(densityPixelRatio('Physical density: 420\nOverride density: 480\n'), 3);
        assert.throws(() => densityPixelRatio('nothing'), /no density/);
    });

    void test('the port adb chose for a forward', () => {
        assert.equal(parseForwardPort('38291\n'), 38291);
        assert.throws(() => parseForwardPort('error: closed'), /instead of a port/);
    });

    void test('whether a device port is already reversed', () => {
        const list = 'emulator-5554 tcp:8090 tcp:8090\nemulator-5554 tcp:9000 tcp:3000\n';
        assert.equal(reversesPort(list, 8090), true);
        assert.equal(reversesPort(list, 3000), false);
        assert.equal(reversesPort('', 8090), false);
    });
});

void describe('the command line', () => {
    void test('no arguments uses the attached device; --avd names one to boot', () => {
        assert.deepEqual(parseArguments([]), { avd: null });
        assert.deepEqual(parseArguments(['--avd', 'Medium_Phone_API_37.0']), { avd: 'Medium_Phone_API_37.0' });
    });

    void test('anything else is refused with the usage', () => {
        assert.throws(() => parseArguments(['--avd']), /--avd needs the name of an AVD/);
        assert.throws(() => parseArguments(['--avd', '--avd']), /--avd needs the name/);
        assert.throws(() => parseArguments(['--avd', 'a', '--avd', 'b']), /more than once/);
        assert.throws(() => parseArguments(['--serial', 'x']), /Unknown argument --serial\. Usage: bun run android:check/);
    });
});
