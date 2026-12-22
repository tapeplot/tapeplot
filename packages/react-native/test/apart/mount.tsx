import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { FakePage } from '../fakePage';
import { device, one } from './nativeStandIn';

/** Renders `ui`, and changes or removes it, with every effect run when a call returns. */
export async function mount(ui: ReactNode): Promise<{ text(): string; render(next: ReactNode): Promise<void>; unmount(): Promise<void> }> {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const render = (next: ReactNode): Promise<void> => act(async () => root.render(next));
    await render(ui);
    return { text: () => container.textContent, render, unmount: () => act(async () => root.unmount()) };
}

/** A page in the one WebView mounted now. It answers every request, and says it is ready. */
export async function loadPage(): Promise<FakePage> {
    const { onMessage } = one('WebView');
    const page = new FakePage((data) => (onMessage as (event: unknown) => void)({ nativeEvent: { data } }));
    const view = device.webViews.at(-1)!;
    // Once what the app posts is read, it is as if the page had posted it from its own turn.
    const { frames } = view;
    frames.push = (frame: string) => {
        page.take(frame);
        return frames.length;
    };
    await act(async () => page.say({ kind: 'ready' }));
    return page;
}
