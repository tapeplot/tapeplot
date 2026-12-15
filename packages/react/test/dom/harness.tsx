import type { Bar } from '@tapeplot/core';
import { darkTheme, type CanvasViewportOptions, type DrawingBox } from '@tapeplot/web';
import { act, Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { FakeViewport } from './fakeViewport';

/** Makes fake viewports for `<Chart createViewport>` and keeps every one it made. */
export function fakeFactory(): {
    create: (options: CanvasViewportOptions) => FakeViewport;
    made: FakeViewport[];
    live: () => FakeViewport[];
} {
    const made: FakeViewport[] = [];
    return {
        create: (options) => {
            const viewport = new FakeViewport(options);
            made.push(viewport);
            return viewport;
        },
        made,
        live: () => made.filter((viewport) => !viewport.destroyed)
    };
}

/** The one viewport still alive; throws when there is not exactly one. */
export function only(factory: { live: () => FakeViewport[] }): FakeViewport {
    const live = factory.live();
    if (live.length !== 1) throw new Error(`Expected one live viewport, found ${live.length}`);
    return live[0]!;
}

/** One-minute bars from a fixed time, closing at 100, 101, 102… */
export function minuteBars(count: number, first = 0): Bar[] {
    return Array.from({ length: count }, (_, i) => ({
        time: 1_700_000_000 + (first + i) * 60,
        open: 100 + first + i,
        high: 101 + first + i,
        low: 99 + first + i,
        close: 100 + first + i,
        volume: 1000 + i
    }));
}

export const baseProps = { theme: darkTheme, barIntervalSeconds: 60, timeZone: 'UTC' } as const;

/** A mounted React tree, rendered and changed inside `act` so every effect has run when a call returns. */
export interface Mounted {
    container: HTMLElement;
    render(ui: ReactNode): Promise<void>;
    unmount(): Promise<void>;
    /** Errors React reported as caught by an error boundary. */
    caught: unknown[];
    /** Where React puts the style elements it hoists: the page's document, or the tree's own shadow root. */
    hoisted: ParentNode;
}

/**
 * Mounts `ui` in a new element in the page. With `shadow`, the tree goes inside a shadow root of its own: React keeps
 * the style elements it hoists per document or shadow root, even after the tree unmounts, so a test of those elements
 * starts afresh there.
 */
export async function mount(ui: ReactNode, { shadow = false }: { shadow?: boolean } = {}): Promise<Mounted> {
    const host = document.createElement('div');
    document.body.append(host);
    let container = host;
    let hoisted: ParentNode = document;
    if (shadow) {
        const root = host.attachShadow({ mode: 'open' });
        container = document.createElement('div');
        root.append(container);
        hoisted = root;
    }
    const caught: unknown[] = [];
    // Errors an error boundary caught are collected rather than printed.
    const root = createRoot(container, { onCaughtError: (error) => caught.push(error) });
    const render = async (next: ReactNode): Promise<void> => {
        await act(async () => root.render(next));
    };
    await render(ui);
    return {
        container,
        render,
        unmount: async () => {
            await act(async () => root.unmount());
            host.remove();
        },
        caught,
        hoisted
    };
}

/** Runs a change from outside React, such as a feed update or a viewport event, and lets React finish with it. */
export async function outside(change: () => void): Promise<void> {
    await act(async () => change());
}

/** Gives the fake's drawings fixed boxes on screen, as a drawn chart would, and announces a frame. */
export async function drawn(viewport: FakeViewport, box: DrawingBox): Promise<void> {
    viewport.drawings.attachView({ bounds: () => box, calloutBox: () => box, space: () => null });
    await outside(() => viewport.drawings.framed());
}

/** The button under `container` with this name, given by a label or by its own text. Throws when there is none. */
export function button(container: HTMLElement, name: string): HTMLButtonElement {
    const found = Array.from(container.querySelectorAll('button')).find(
        (element) => (element.getAttribute('aria-label') ?? element.textContent) === name
    );
    if (!found) throw new Error(`No button named "${name}"`);
    return found;
}

export async function click(element: HTMLElement): Promise<void> {
    await outside(() => element.click());
}

/** Shows the message of the error that reached it. */
export class Boundary extends Component<{ children: ReactNode }, { failed: { error: unknown } | null }> {
    override state: { failed: { error: unknown } | null } = { failed: null };

    static getDerivedStateFromError(error: unknown): { failed: { error: unknown } } {
        return { failed: { error } };
    }

    override render(): ReactNode {
        const { failed } = this.state;
        if (!failed) return this.props.children;
        return <p data-error="">{failed.error instanceof Error ? failed.error.message : String(failed.error)}</p>;
    }
}

/** The message an error boundary in the container shows, or null. */
export function boundaryMessage(container: HTMLElement): string | null {
    return container.querySelector('[data-error]')?.textContent ?? null;
}
