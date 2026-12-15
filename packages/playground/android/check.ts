import { chromium, type Browser } from '@playwright/test';
import { existsSync, readdirSync } from 'node:fs';
import { startPlaygroundUnlessRunning } from '../devServer';
import { PLAYGROUND_PORT } from '../server';
import { densityPixelRatio, devtoolsSocket, parseArguments, parseForwardPort, parsePid, reversesPort } from './adbOutput';
import { buildShell, installShell, SHELL_ACTIVITY, SHELL_PACKAGE } from './buildShell';
import { attachDevice, type Device } from './device';
import { Cleanups, waitFor } from './processes';
import { androidTools, javaTool, sdkRoot, type SdkFiles } from './sdk';
import { allChecks, runChecks, WebViewSession } from './webviewChecks';

// Checks the charts in the Android System WebView, on a phone or an emulator:
//   bun run android:check                 on the one device or emulator attached (ANDROID_SERIAL picks among several)
//   bun run android:check --avd <name>    on that AVD, booted for the run and stopped after it unless it was running
// It builds and installs a one-activity shell app holding a full-screen WebView (see buildShell.ts), maps the
// playground's port onto the device, connects Playwright to the WebView's DevTools socket, and runs the checks in
// webviewChecks.ts. Everything it starts or maps it undoes, on failure too. It exits non-zero if any check fails.

const files: SdkFiles = {
    exists: (file) => existsSync(file),
    list: (directory) => (existsSync(directory) ? readdirSync(directory) : null)
};

/** The DevTools socket of the shell's WebView, forwarded to a local port adb picks. */
async function connectWebView(device: Device, cleanups: Cleanups): Promise<Browser> {
    await device.shell(['am', 'start', '-W', '-S', '-n', SHELL_ACTIVITY]);
    cleanups.add(`stop ${SHELL_PACKAGE}`, async () => {
        await device.shell(['am', 'force-stop', SHELL_PACKAGE]);
    });
    const pid = parsePid(await device.shell(['pidof', SHELL_PACKAGE]), SHELL_PACKAGE);
    const socket = await waitFor(`the WebView of process ${pid} to open its DevTools socket`, 30_000, async () =>
        devtoolsSocket(await device.shell(['cat', '/proc/net/unix']), pid)
    );
    const port = parseForwardPort(await device.adb(['forward', 'tcp:0', `localabstract:${socket}`]));
    cleanups.add(`remove the forward of local port ${port}`, async () => {
        await device.adb(['forward', '--remove', `tcp:${port}`]);
    });
    const browser = await chromium.connectOverCDP(`http://localhost:${port}`);
    cleanups.add('disconnect from the WebView', () => browser.close());
    return browser;
}

/** Makes the playground's port on the device reach this machine's, unless a mapping for it is already there. */
async function reversePlaygroundPort(device: Device, cleanups: Cleanups): Promise<void> {
    // The dev server listens on localhost only, which the emulator's 10.0.2.2 alias for the host cannot reach.
    if (reversesPort(await device.adb(['reverse', '--list']), PLAYGROUND_PORT)) return;
    await device.adb(['reverse', `tcp:${PLAYGROUND_PORT}`, `tcp:${PLAYGROUND_PORT}`]);
    cleanups.add(`remove the reverse mapping of port ${PLAYGROUND_PORT}`, async () => {
        await device.adb(['reverse', '--remove', `tcp:${PLAYGROUND_PORT}`]);
    });
}

async function main(cleanups: Cleanups): Promise<boolean> {
    const { avd } = parseArguments(process.argv.slice(2));
    const tools = androidTools(sdkRoot(process.env, files), files);
    const java = { javac: javaTool('javac', process.env, files), keytool: javaTool('keytool', process.env, files) };
    console.log(`Android SDK ${tools.sdk}: build-tools ${tools.buildTools}, ${tools.platform}`);

    // Built before a device is found, so a missing tool fails at once rather than after an emulator has booted.
    const { apk, built } = await buildShell(tools, java);
    const { device, booted } = await attachDevice(tools, files, avd, process.env.ANDROID_SERIAL, cleanups);
    const installed = await installShell(device, apk);
    console.log(`Shell app: ${built ? 'built' : 'unchanged'}, ${installed ? 'installed' : 'already installed'} on ${device.serial}`);

    const server = await startPlaygroundUnlessRunning();
    if (server) cleanups.add('stop the playground server this run started', () => server.close());
    await reversePlaygroundPort(device, cleanups);
    const browser = await connectWebView(device, cleanups);
    const context = browser.contexts()[0];
    const page = context?.pages()[0];
    if (!context || !page) throw new Error('The WebView shell has no page to drive');
    const session = new WebViewSession(page, await context.newCDPSession(page));

    const density = await device.shell(['wm', 'density']);
    const pixelRatio = densityPixelRatio(density);
    const facts = await session.open('panes');
    const release = (await device.shell(['getprop', 'ro.build.version.release'])).trim();
    console.log(`Device: ${device.serial}${booted ? ` (${avd} booted for this run)` : ''}, Android ${release}`);
    console.log(`WebView user agent: ${facts.userAgent}`);
    console.log(
        `Screen: ${facts.screen.map((size) => size.toFixed(1)).join('x')} CSS px, the top left of a ${facts.layout.join('x')} page layout`
    );
    console.log(`Device pixel ratio: ${facts.pixelRatio} (expected ${pixelRatio} from: ${density.trim().replaceAll('\n', ', ')})`);
    if (device.isEmulator) {
        console.log(
            'This is an emulator, which draws without a graphics processor: these checks prove the charts are correct in this WebView, not that they are fast.'
        );
    }
    console.log('');

    const results = await runChecks(session, allChecks(pixelRatio));
    const failed = results.filter((result) => !result.passed);
    console.log(
        `\n${results.length - failed.length} of ${results.length} checks passed${failed.length > 0 ? `; failed: ${failed.map((result) => result.name).join(', ')}` : ''}`
    );
    return failed.length === 0;
}

const cleanups = new Cleanups();
/** Undoes what the run set up and exits; a cleanup that fails makes the run fail, so nothing is left behind unnoticed. */
async function finish(passed: boolean): Promise<never> {
    const failures = await cleanups.runAll();
    for (const failure of failures) console.error(failure.message);
    process.exit(passed && failures.length === 0 ? 0 : 1);
}
// Control-C or a kill still stops the emulator and removes the port mappings.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
        console.error(`\n${signal}: cleaning up`);
        void finish(false);
    });
}
try {
    await finish(await main(cleanups));
} catch (error) {
    console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    await finish(false);
}
