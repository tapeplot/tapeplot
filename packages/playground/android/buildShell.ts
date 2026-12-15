import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Device } from './device';
import { run } from './processes';
import type { AndroidTools } from './sdk';

// Builds the WebView shell app with the SDK's own tools, no Gradle: aapt2 links the manifest, javac compiles the
// activity against the platform's android.jar, d8 turns it into dex, aapt adds the dex, zipalign aligns the
// package and apksigner signs it with a throwaway key made here by keytool. Everything it writes goes to
// build/, which git ignores: the package, the classes and the key are never committed.

export const SHELL_PACKAGE = 'dev.tapeplot.webviewshell';
export const SHELL_ACTIVITY = `${SHELL_PACKAGE}/.MainActivity`;

const SHELL_DIRECTORY = path.join(import.meta.dirname, 'shell');
const MANIFEST = path.join(SHELL_DIRECTORY, 'AndroidManifest.xml');
const SOURCE_DIRECTORY = path.join(SHELL_DIRECTORY, 'src');
const BUILD_DIRECTORY = path.join(import.meta.dirname, 'build');
const APK = path.join(BUILD_DIRECTORY, 'shell.apk');
/** A hash of everything the package is made from, so an unchanged package is not built again. */
const INPUTS_STAMP = path.join(BUILD_DIRECTORY, 'shell.inputs');
const KEYSTORE = path.join(BUILD_DIRECTORY, 'shell.keystore');
const KEY_ALIAS = 'shell';
/** The key signs only this local test app and lives only in build/, so its password protects nothing. */
const KEY_PASSWORD = 'tapeplot-local-shell';
/** The oldest Android the shell runs on, as the manifest's minSdkVersion says. */
const MIN_API = 26;

/** The JDK programs the build runs. */
export interface JavaTools {
    javac: string;
    keytool: string;
}

/** The files under a directory, recursively, as absolute paths in a stable order. */
async function filesUnder(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { recursive: true, withFileTypes: true });
    return entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(entry.parentPath, entry.name))
        .sort();
}

/** What the package depends on: its sources, this build recipe and the tool versions. */
async function inputsHash(tools: AndroidTools, sources: readonly string[]): Promise<string> {
    const hash = createHash('sha256');
    hash.update(`${tools.buildTools}\n${tools.platform}\n`);
    for (const file of [MANIFEST, ...sources, import.meta.filename]) {
        hash.update(`${path.relative(import.meta.dirname, file)}\n`);
        hash.update(await readFile(file));
    }
    return hash.digest('hex');
}

/** Makes the throwaway signing key, once. */
async function ensureKey(java: JavaTools): Promise<void> {
    if (existsSync(KEYSTORE)) return;
    await run(java.keytool, [
        '-genkeypair',
        '-keystore',
        KEYSTORE,
        '-storepass',
        KEY_PASSWORD,
        '-keypass',
        KEY_PASSWORD,
        '-alias',
        KEY_ALIAS,
        '-keyalg',
        'RSA',
        '-keysize',
        '2048',
        '-validity',
        '10000',
        '-dname',
        'CN=Tapeplot WebView shell, O=Local test build'
    ]);
}

/** Builds the shell unless the package from the same inputs is already there, and returns its path. */
export async function buildShell(tools: AndroidTools, java: JavaTools): Promise<{ apk: string; built: boolean }> {
    // macOS keeps stubs in /usr/bin that print an error when no JDK is installed; running javac once surfaces that.
    await run(java.javac, ['-version']);
    const sources = (await filesUnder(SOURCE_DIRECTORY)).filter((file) => file.endsWith('.java'));
    if (sources.length === 0) throw new Error(`The shell has no Java sources under ${SOURCE_DIRECTORY}`);
    const inputs = await inputsHash(tools, sources);
    if (existsSync(APK) && existsSync(INPUTS_STAMP) && (await readFile(INPUTS_STAMP, 'utf8')) === inputs) return { apk: APK, built: false };

    await mkdir(BUILD_DIRECTORY, { recursive: true });
    const classes = path.join(BUILD_DIRECTORY, 'classes');
    const dex = path.join(BUILD_DIRECTORY, 'dex');
    const linked = path.join(BUILD_DIRECTORY, 'linked.apk');
    const unsigned = path.join(BUILD_DIRECTORY, 'unsigned.apk');
    const aligned = path.join(BUILD_DIRECTORY, 'aligned.apk');
    // Output of an earlier build of other sources would otherwise be packed in with this one.
    await rm(classes, { recursive: true, force: true });
    await rm(dex, { recursive: true, force: true });
    await mkdir(dex, { recursive: true });
    await rm(INPUTS_STAMP, { force: true });

    await run(tools.aapt2, ['link', '--manifest', MANIFEST, '-I', tools.androidJar, '-o', linked]);
    // Source and target 8 compile against android.jar alone as the boot class path, so nothing of the JDK's own library leaks in.
    await run(java.javac, [
        '-source',
        '8',
        '-target',
        '8',
        '-Xlint:-options',
        '-bootclasspath',
        tools.androidJar,
        '-d',
        classes,
        ...sources
    ]);
    const classFiles = (await filesUnder(classes)).filter((file) => file.endsWith('.class'));
    await run(tools.d8, ['--release', '--min-api', String(MIN_API), '--lib', tools.androidJar, '--output', dex, ...classFiles]);
    await copyFile(linked, unsigned);
    // aapt adds the entry under the path it is given, so it runs from the dex directory to store classes.dex at the root.
    await run(tools.aapt, ['add', unsigned, 'classes.dex'], { cwd: dex });
    await run(tools.zipalign, ['-f', '4', unsigned, aligned]);
    await ensureKey(java);
    await run(tools.apksigner, [
        'sign',
        '--ks',
        KEYSTORE,
        '--ks-key-alias',
        KEY_ALIAS,
        '--ks-pass',
        `pass:${KEY_PASSWORD}`,
        '--key-pass',
        `pass:${KEY_PASSWORD}`,
        '--v4-signing-enabled',
        'false',
        '--out',
        APK,
        aligned
    ]);
    await run(tools.apksigner, ['verify', APK]);
    await writeFile(INPUTS_STAMP, inputs);
    return { apk: APK, built: true };
}

/** Installs the package unless the device already has this exact one. Returns whether it installed. */
export async function installShell(device: Device, apk: string): Promise<boolean> {
    const local = createHash('sha256')
        .update(await readFile(apk))
        .digest('hex');
    // `pm path` fails for a package that is not installed, so the list says first whether there is one to compare.
    const listed = (await device.shell(['pm', 'list', 'packages', SHELL_PACKAGE])).split('\n').map((line) => line.trim());
    if (listed.includes(`package:${SHELL_PACKAGE}`)) {
        const installedPath = (await device.shell(['pm', 'path', SHELL_PACKAGE])).trim();
        if (!installedPath.startsWith('package:')) throw new Error(`pm path ${SHELL_PACKAGE} printed "${installedPath}"`);
        const [installed] = (await device.shell(['sha256sum', installedPath.slice('package:'.length)])).trim().split(/\s+/);
        if (installed === local) return false;
        // A shell built elsewhere is signed with another throwaway key, which Android refuses to update over;
        // the shell keeps no data, so the old one is simply removed.
        await device.adb(['uninstall', SHELL_PACKAGE]);
    }
    await device.adb(['install', apk]);
    return true;
}
