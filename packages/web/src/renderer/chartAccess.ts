import type { ChartAccessSettings, ChartDescription } from '@tapeplot/core';
import { deepFreeze } from '@tapeplot/core/internal';

/*
 * How the chart speaks to assistive technology: the canvas's accessible name, a description it points at with
 * `aria-describedby`, and a polite live region for what the keyboard does. The viewport supplies the text
 * (`AccessHost`); this decides when it is written, so a live chart neither floods a screen reader nor falls behind.
 *
 * The description is rewritten once changes pause (`ACCESS_TIMING`), only when its text changed, and not while the
 * canvas has focus, as some screen readers read a focused element's description again on every change. Announcements
 * follow keys only: the bar under the keyboard's crosshair is said once the keys settle, so a held arrow key runs along
 * the bars in silence. Both elements are visually hidden (`VISUALLY_HIDDEN`).
 */

/** When the description is rewritten and when an announcement is made, in milliseconds. */
export const ACCESS_TIMING = /* @__PURE__ */ deepFreeze({
    /** The description waits until what the chart shows has not changed for this long… */
    describeQuietMs: 400,
    /** …but no longer than this after the first change it has not yet written. */
    describeMaxWaitMs: 2000,
    /** An announcement is made once no key has come for this long, so a held key announces only where it stops. */
    announceSettleMs: 300
} as const);

/**
 * Styles that take an element off the screen and out of the layout while keeping it in the accessibility tree: one pixel,
 * clipped, absolutely placed. Camel-cased, so it serves `element.style` and a React `style` alike.
 */
export const VISUALLY_HIDDEN: Readonly<Record<string, string>> = /* @__PURE__ */ deepFreeze({
    position: 'absolute',
    width: '1px',
    height: '1px',
    margin: '-1px',
    padding: '0',
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    whiteSpace: 'nowrap',
    border: '0'
});

/** What the access layer reads of the viewport: the description now, and the text of an announcement when it is due. */
interface AccessHost {
    describe(): ChartDescription;
}

/** Timers the access layer runs on; the window's by default, a test's own to step through time. */
export interface AccessTimers {
    setTimeout(run: () => void, ms: number): number;
    clearTimeout(id: number): void;
    now(): number;
}

/** What the canvas is called and how the chart speaks. */
interface AccessState {
    /** The host's own accessible name; null to take the words' name for the subject. */
    label: string | null;
    settings: ChartAccessSettings;
}

let nextId = 0;

/** Whether the description is written (`current`) or a rewrite is waiting (`pending`), on `data-tapeplot-description`. */
type DescriptionState = 'current' | 'pending';

export class ChartAccess {
    readonly description: HTMLElement;
    readonly live: HTMLElement;
    private readonly canvas: HTMLElement;
    private readonly container: HTMLElement;
    private readonly host: AccessHost;
    private readonly timers: AccessTimers;
    private state: AccessState;
    private focused = false;
    /** The pending rewrite's timer and when its first unwritten change came; null when the description is current. */
    private rewrite: { timer: number; since: number } | null = null;
    /** The pending announcement's timer and what it will say, worked out when it is due; null when none is waiting. */
    private announcement: { timer: number; text: () => string | null } | null = null;
    private readonly listeners = new AbortController();
    private destroyed = false;

    constructor(container: HTMLElement, canvas: HTMLElement, host: AccessHost, state: AccessState, timers?: AccessTimers) {
        const page = container.ownerDocument;
        const view = page.defaultView;
        const own = timers ?? (view ? windowTimers(view) : null);
        if (!own) throw new Error('The chart is in a document without a window, so it has no timers to time its descriptions');
        this.canvas = canvas;
        this.host = host;
        this.state = state;
        this.timers = own;
        this.description = page.createElement('div');
        this.description.id = `tapeplot-description-${++nextId}`;
        this.live = page.createElement('div');
        this.live.setAttribute('role', 'status');
        this.live.setAttribute('aria-live', 'polite');
        this.live.setAttribute('aria-atomic', 'true');
        for (const element of [this.description, this.live]) Object.assign(element.style, VISUALLY_HIDDEN);
        this.live.dataset.tapeplotAnnouncements = '';
        this.container = container;
        // The live region joins the page only while the chart takes keys (`takeKeys`): a chart that cannot announce
        // anything, such as a replay's, adds no second status region beside its host's.
        container.append(this.description);
        canvas.setAttribute('aria-describedby', this.description.id);
        const listen = { signal: this.listeners.signal };
        canvas.addEventListener('focus', () => this.onFocus(), listen);
        canvas.addEventListener('blur', () => this.onBlur(), listen);
        this.syncName();
        // Written once its host is ready to be read, after the quiet period, or at once if the canvas gains focus first.
        this.changed();
    }

    /** The settings and name now. */
    get current(): AccessState {
        return this.state;
    }

    /** Takes new settings: the name is written at once, the description as soon as it may be, and silence takes effect at once. */
    set(state: AccessState): void {
        this.assertAlive();
        this.state = state;
        this.syncName();
        if (!state.settings.announce) {
            this.cancelAnnouncement();
            this.live.textContent = '';
        }
        this.changed();
    }

    /** What the chart shows may have changed: the description is rewritten as the timing above allows. */
    changed(): void {
        if (this.destroyed) return;
        if (this.focused) {
            this.markPending();
            return;
        }
        const now = this.timers.now();
        const since = this.rewrite?.since ?? now;
        if (this.rewrite) this.timers.clearTimeout(this.rewrite.timer);
        const wait = Math.max(0, Math.min(ACCESS_TIMING.describeQuietMs, since + ACCESS_TIMING.describeMaxWaitMs - now));
        this.rewrite = { timer: this.timers.setTimeout(() => this.write(), wait), since };
        this.description.dataset.tapeplotDescription = 'pending' satisfies DescriptionState;
    }

    /**
     * A key the chart used: `text` is said once no further key has come for `announceSettleMs`, worked out then, so it
     * reads the chart as it stands when said. A later key replaces it. Nothing is said while announcements are off, or
     * by a chart that takes no keys.
     */
    keyed(text: () => string | null): void {
        this.assertAlive();
        if (!this.state.settings.announce || !this.live.isConnected) return;
        this.cancelAnnouncement();
        this.announcement = {
            timer: this.timers.setTimeout(() => this.announce(), ACCESS_TIMING.announceSettleMs),
            text
        };
    }

    /**
     * Whether the chart takes keys. The live region is on the page only while it does, so that it is there before
     * anything is said in it, as screen readers need, and absent from a chart that will never say anything.
     */
    takeKeys(keyboard: boolean): void {
        this.assertAlive();
        if (keyboard === this.live.isConnected) return;
        if (keyboard) {
            this.container.append(this.live);
            return;
        }
        this.cancelAnnouncement();
        this.live.textContent = '';
        this.live.remove();
    }

    /** The pointer took the crosshair: what a key was about to announce is not said. */
    cancelAnnouncement(): void {
        if (!this.announcement) return;
        this.timers.clearTimeout(this.announcement.timer);
        this.announcement = null;
    }

    /** Writes the description now, whatever the timing: for a host that reads it. */
    flush(): ChartDescription {
        this.assertAlive();
        return this.write();
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.listeners.abort();
        if (this.rewrite) this.timers.clearTimeout(this.rewrite.timer);
        this.cancelAnnouncement();
        this.canvas.removeAttribute('aria-describedby');
        this.description.remove();
        this.live.remove();
    }

    private onFocus(): void {
        this.focused = true;
        // The screen reader reads the description once this focus event has run, so it is brought up to date first.
        this.write();
    }

    private onBlur(): void {
        this.focused = false;
        this.cancelAnnouncement();
        if (this.description.dataset.tapeplotDescription === 'pending') this.changed();
    }

    /** Marks the description out of date without timing a rewrite: one comes when focus leaves. */
    private markPending(): void {
        if (this.rewrite) {
            this.timers.clearTimeout(this.rewrite.timer);
            this.rewrite = null;
        }
        this.description.dataset.tapeplotDescription = 'pending' satisfies DescriptionState;
    }

    private write(): ChartDescription {
        if (this.rewrite) {
            this.timers.clearTimeout(this.rewrite.timer);
            this.rewrite = null;
        }
        const description = this.host.describe();
        if (this.description.textContent !== description.text) this.description.textContent = description.text;
        this.description.dataset.tapeplotDescription = 'current' satisfies DescriptionState;
        return description;
    }

    private announce(): void {
        const pending = this.announcement;
        this.announcement = null;
        if (!pending || !this.state.settings.announce) return;
        const text = pending.text();
        if (text === null) return;
        // Written even when it is the same as before, so a key pressed at the first or last bar says again where it stands.
        this.live.textContent = text;
    }

    private syncName(): void {
        const { label, settings } = this.state;
        this.canvas.setAttribute(
            'aria-label',
            label ?? settings.words.name({ instrument: settings.instrument, interval: settings.interval })
        );
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error("This chart's accessibility layer has been destroyed");
    }
}

function windowTimers(view: Window): AccessTimers {
    return {
        setTimeout: (run, ms) => view.setTimeout(run, ms),
        clearTimeout: (id) => view.clearTimeout(id),
        now: () => view.performance.now()
    };
}
