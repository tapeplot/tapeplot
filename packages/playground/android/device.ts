import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import path from 'node:path';
import { parseDevices, type AttachedDevice } from './adbOutput';
import { Cleanups, run, waitFor, type RunOptions } from './processes';
import { requireEmulator, type AndroidTools, type SdkFiles } from './sdk';

// The device the check runs on: one already attached, or an emulator booted for the run and stopped after it.

/** One attached device, addressed by its serial in every adb call. */
export class Device {
    readonly serial: string;
    private readonly adbPath: string;

    constructor(adbPath: string, serial: string) {
        this.adbPath = adbPath;
        this.serial = serial;
    }

    adb(args: readonly string[], options?: RunOptions): Promise<string> {
        return run(this.adbPath, ['-s', this.serial, ...args], options);
    }

    shell(args: readonly string[], options?: RunOptions): Promise<string> {
        return this.adb(['shell', ...args], options);
    }

    /** Emulators are listed by adb under the console port they listen on. */
    get isEmulator(): boolean {
        return this.serial.startsWith('emulator-');
    }
}

/** How long an emulator may take to boot from cold, which under software rendering is slow. */
const BOOT_TIMEOUT = 300_000;
/** How long a stopped emulator may take to exit before it is killed. */
const EXIT_TIMEOUT = 60_000;
/** The console ports adb looks for emulators on: even numbers from 5554, each with the next odd port for adb. */
const FIRST_CONSOLE_PORT = 5554;
const LAST_CONSOLE_PORT = 5682;
const EMULATOR_LOG = path.join(import.meta.dirname, 'build', 'emulator.log');

/** The AVD an attached emulator runs, from its console: the name, then a line saying OK. */
async function avdName(device: Device): Promise<string> {
    const [name] = (await device.adb(['emu', 'avd', 'name'])).split('\n').map((line) => line.trim());
    if (!name) throw new Error(`The emulator ${device.serial} did not say which AVD it runs`);
    return name;
}

/** The AVDs the emulator knows; names are letters, digits, dots, underscores and hyphens, so other output is skipped. */
async function listAvds(tools: AndroidTools): Promise<string[]> {
    const output = await run(tools.emulator, ['-list-avds']);
    return output
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => /^[\w.-]+$/.test(line));
}

/** Waits for a child process to exit; false if it has not after `timeout` milliseconds. */
function exited(child: ChildProcess, timeout: number): Promise<boolean> {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), timeout);
        child.once('exit', () => {
            clearTimeout(timer);
            resolve(true);
        });
    });
}

/**
 * Boots an AVD headless on a free console port and waits until Android has finished booting. Stopping it is
 * added to `cleanups` before anything can fail, so an emulator this run started never outlives the run.
 */
async function bootAvd(tools: AndroidTools, files: SdkFiles, avd: string, attached: readonly AttachedDevice[], cleanups: Cleanups) {
    requireEmulator(tools, files);
    const avds = await listAvds(tools);
    if (!avds.includes(avd)) {
        throw new Error(
            `There is no AVD named ${avd}. AVDs here: ${avds.join(', ') || 'none; make one in Android Studio’s Device Manager'}`
        );
    }
    const taken = new Set(attached.map((device) => device.serial));
    let port = FIRST_CONSOLE_PORT;
    while (taken.has(`emulator-${port}`)) {
        port += 2;
        if (port > LAST_CONSOLE_PORT)
            throw new Error(`Every emulator console port from ${FIRST_CONSOLE_PORT} to ${LAST_CONSOLE_PORT} is taken`);
    }
    const device = new Device(tools.adb, `emulator-${port}`);
    mkdirSync(path.dirname(EMULATOR_LOG), { recursive: true });
    const log = openSync(EMULATOR_LOG, 'w');
    let child: ChildProcess;
    try {
        // SwiftShader draws in software on every host, so the check runs the same whatever graphics processor the machine has.
        child = spawn(
            tools.emulator,
            [
                '-avd',
                avd,
                '-port',
                String(port),
                '-no-window',
                '-no-audio',
                '-no-boot-anim',
                '-no-snapshot-save',
                '-gpu',
                'swiftshader_indirect'
            ],
            // Its own process group, so a Control-C reaches this script, which stops the emulator, rather than the emulator directly.
            { stdio: ['ignore', log, log], detached: true }
        );
    } finally {
        closeSync(log);
    }
    const running = child;
    let failedToStart: Error | null = null;
    running.once('error', (error) => {
        failedToStart = error;
    });
    cleanups.add(`stop the emulator ${device.serial}`, async () => {
        if (!(await exited(running, 0))) {
            let asked = true;
            try {
                await device.adb(['emu', 'kill']);
            } catch (error) {
                // An emulator that never got as far as adb cannot be asked to stop; it is killed below instead.
                console.error(
                    `Asking ${device.serial} to stop failed, so it is killed: ${error instanceof Error ? error.message : String(error)}`
                );
                asked = false;
            }
            if (!asked || !(await exited(running, EXIT_TIMEOUT))) {
                if (running.pid === undefined) throw new Error('The emulator has no process id to kill');
                process.kill(-running.pid, 'SIGKILL');
                if (!(await exited(running, EXIT_TIMEOUT)))
                    throw new Error(`The emulator ${device.serial} is still running after being killed`);
            }
        }
        // adb lists an emulator as offline for a moment after it has exited; the run is not over until it is gone.
        await waitFor(`adb to stop listing ${device.serial}`, EXIT_TIMEOUT, async () =>
            parseDevices(await run(tools.adb, ['devices'])).some((attachedDevice) => attachedDevice.serial === device.serial) ? null : true
        );
    });
    console.log(`Booting ${avd} as ${device.serial} (log: ${path.relative(process.cwd(), EMULATOR_LOG)})`);
    let lastProblem = '';
    await waitFor(
        () => `${avd} to boot (last answer: ${lastProblem || 'not booted yet'})`,
        BOOT_TIMEOUT,
        async () => {
            if (failedToStart) throw failedToStart;
            if (running.exitCode !== null || running.signalCode !== null) {
                throw new Error(
                    `The emulator exited while booting (code ${running.exitCode}, signal ${running.signalCode}); see ${EMULATOR_LOG}`
                );
            }
            try {
                // Until the emulator has registered with adb this fails; that is the wait, not an error.
                const completed = (await device.shell(['getprop', 'sys.boot_completed'], { timeout: 10_000 })).trim();
                lastProblem = `sys.boot_completed is "${completed}"`;
                return completed === '1' ? true : null;
            } catch (error) {
                lastProblem = error instanceof Error ? error.message.split('\n')[0]! : String(error);
                return null;
            }
        }
    );
    return device;
}

/**
 * The device to run on. With `avd`, an attached emulator already running that AVD, or else that AVD booted now.
 * Without, the one device attached, or the one `ANDROID_SERIAL` names when several are.
 */
export async function attachDevice(
    tools: AndroidTools,
    files: SdkFiles,
    avd: string | null,
    serial: string | undefined,
    cleanups: Cleanups
): Promise<{ device: Device; booted: boolean }> {
    const attached = parseDevices(await run(tools.adb, ['devices']));
    const ready = attached.filter((device) => device.state === 'device').map((device) => new Device(tools.adb, device.serial));
    if (avd !== null) {
        for (const device of ready) if (device.isEmulator && (await avdName(device)) === avd) return { device, booted: false };
        return { device: await bootAvd(tools, files, avd, attached, cleanups), booted: true };
    }
    const unusable = attached.filter((device) => device.state !== 'device').map((device) => `${device.serial} (${device.state})`);
    const notes = unusable.length > 0 ? ` Attached but not usable: ${unusable.join(', ')}.` : '';
    if (serial !== undefined && serial !== '') {
        const named = ready.find((device) => device.serial === serial);
        if (!named) throw new Error(`ANDROID_SERIAL is ${serial}, which is not an attached, usable device.${notes}`);
        return { device: named, booted: false };
    }
    const [only, ...others] = ready;
    if (!only) {
        throw new Error(
            `No Android device is attached.${notes} Connect one with USB debugging on, start an emulator, or pass --avd <name> to boot one.`
        );
    }
    if (others.length > 0) {
        throw new Error(
            `Several devices are attached (${ready.map((device) => device.serial).join(', ')}); set ANDROID_SERIAL to one of them.`
        );
    }
    return { device: only, booted: false };
}
