// Reads what adb and the device print, and the check's command line. No process runs here, so each rule is
// tested on its own in `android.test.ts`.

/** One line of `adb devices`: the serial and its state (`device` when usable, else `offline`, `unauthorized`, ...). */
export interface AttachedDevice {
    serial: string;
    state: string;
}

/** The devices `adb devices` lists, skipping its header and any daemon start-up chatter. */
export function parseDevices(output: string): AttachedDevice[] {
    const devices: AttachedDevice[] = [];
    let listing = false;
    for (const line of output.split('\n')) {
        const trimmed = line.trim();
        if (trimmed.startsWith('List of devices attached')) {
            listing = true;
            continue;
        }
        if (!listing || trimmed === '') continue;
        const [serial, state, ...rest] = trimmed.split(/\s+/);
        if (!serial || !state || rest.length > 0) throw new Error(`adb devices printed a line it should not: "${trimmed}"`);
        devices.push({ serial, state });
    }
    if (!listing) throw new Error(`adb devices printed no device list:\n${output}`);
    return devices;
}

/** The prefix of the abstract socket a debuggable WebView listens on; the app's process id follows it. */
const DEVTOOLS_SOCKET_PREFIX = 'webview_devtools_remote_';

/**
 * The WebView debugging socket of process `pid`, from the device's `/proc/net/unix`, whose last column is the
 * socket's path (an abstract one starts with @). Null while the WebView has not opened it yet.
 */
export function devtoolsSocket(procNetUnix: string, pid: number): string | null {
    if (!(Number.isInteger(pid) && pid > 0)) throw new Error(`A process id is a whole number above zero, got ${pid}`);
    const wanted = `@${DEVTOOLS_SOCKET_PREFIX}${pid}`;
    for (const line of procNetUnix.split('\n')) {
        const columns = line.trim().split(/\s+/);
        if (columns.at(-1) === wanted) return wanted.slice(1);
    }
    return null;
}

/** The one process id `pidof` printed; throws when there is none or more than one. */
export function parsePid(output: string, app: string): number {
    const ids = output
        .trim()
        .split(/\s+/)
        .filter((part) => part !== '');
    if (ids.length !== 1) throw new Error(`Expected one process for ${app}, pidof printed "${output.trim()}"`);
    const pid = Number(ids[0]);
    if (!(Number.isInteger(pid) && pid > 0)) throw new Error(`pidof printed "${ids[0]}" for ${app}, which is not a process id`);
    return pid;
}

/** Android's baseline density: a screen of this many dots per inch has one device pixel per CSS pixel. */
const BASELINE_DENSITY = 160;

/**
 * The device pixel ratio a WebView should report, from `wm density`: the override when one is set, else the
 * physical density, over the baseline of 160.
 */
export function densityPixelRatio(output: string): number {
    const read = (label: string): number | null => {
        const match = new RegExp(`^${label} density: (\\d+)$`, 'm').exec(output);
        return match ? Number(match[1]) : null;
    };
    const density = read('Override') ?? read('Physical');
    if (density === null) throw new Error(`wm density printed no density:\n${output}`);
    return density / BASELINE_DENSITY;
}

/** The port adb chose for `adb forward tcp:0 ...`, which it prints alone. */
export function parseForwardPort(output: string): number {
    const port = Number(output.trim());
    if (!(Number.isInteger(port) && port > 0 && port < 65_536)) throw new Error(`adb forward printed "${output.trim()}" instead of a port`);
    return port;
}

/**
 * Whether `adb reverse --list` already maps device port `port` somewhere. Each line is the transport, the
 * device's end and the host's end, such as `emulator-5554 tcp:8090 tcp:8090`.
 */
export function reversesPort(output: string, port: number): boolean {
    return output.split('\n').some((line) => line.trim().split(/\s+/)[1] === `tcp:${port}`);
}

/** What the command line asks for. */
export interface CheckArguments {
    /** The AVD to boot when no device running it is attached; null to use the device already attached. */
    avd: string | null;
}

export const USAGE = 'bun run android:check [--avd <name>]';

/** Reads `--avd <name>`, the only option. */
export function parseArguments(args: readonly string[]): CheckArguments {
    let avd: string | null = null;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;
        if (arg !== '--avd') throw new Error(`Unknown argument ${arg}. Usage: ${USAGE}`);
        if (avd !== null) throw new Error('--avd is given more than once');
        const name = args[++i];
        if (name === undefined || name.startsWith('--') || name === '') throw new Error(`--avd needs the name of an AVD. Usage: ${USAGE}`);
        avd = name;
    }
    return { avd };
}
