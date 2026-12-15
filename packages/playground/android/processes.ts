import { execFile } from 'node:child_process';

// Running the SDK's and the JDK's command-line tools, and waiting on a device.

export interface RunOptions {
    cwd?: string;
    /** Milliseconds before the command is killed and counted as failed. */
    timeout?: number;
}

/** Runs a program to completion and returns what it printed; throws with its output when it fails or cannot start. */
export function run(file: string, args: readonly string[], options: RunOptions = {}): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile(
            file,
            args,
            { cwd: options.cwd, timeout: options.timeout ?? 120_000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' },
            (error, stdout, stderr) => {
                if (!error) {
                    resolve(stdout);
                    return;
                }
                const missing = 'code' in error && error.code === 'ENOENT';
                const reason = missing ? 'it was not found' : `it failed (${error.message.split('\n')[0]})`;
                const printed = [stdout.trim(), stderr.trim()].filter((part) => part !== '').join('\n');
                reject(new Error(`Running ${[file, ...args].join(' ')}: ${reason}${printed ? `\n${printed}` : ''}`));
            }
        );
    });
}

/**
 * What a run has to undo, such as an emulator it booted or a port it mapped, undone last first. Every step runs
 * even when one before it fails; the failures are returned, so the run can report them and fail.
 */
export class Cleanups {
    private readonly steps: { label: string; action: () => Promise<void> }[] = [];

    add(label: string, action: () => Promise<void>): void {
        this.steps.push({ label, action });
    }

    async runAll(): Promise<Error[]> {
        const failures: Error[] = [];
        for (let step = this.steps.pop(); step; step = this.steps.pop()) {
            try {
                await step.action();
            } catch (error) {
                failures.push(new Error(`Could not ${step.label}: ${error instanceof Error ? error.message : String(error)}`));
            }
        }
        return failures;
    }
}

export const sleep = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * Asks `probe` every `interval` milliseconds until it returns something other than null, and returns that;
 * throws naming `what` once `timeout` milliseconds have passed. `what` may be a function, read only then, to
 * say what the probe last saw.
 */
export async function waitFor<T>(
    what: string | (() => string),
    timeout: number,
    probe: () => Promise<T | null>,
    interval = 500
): Promise<T> {
    const deadline = Date.now() + timeout;
    for (;;) {
        const found = await probe();
        if (found !== null) return found;
        if (Date.now() > deadline) {
            throw new Error(`Timed out after ${Math.round(timeout / 1000)} s waiting for ${typeof what === 'string' ? what : what()}`);
        }
        await sleep(interval);
    }
}
