import type { PanedViewportEvents, Unsubscribe } from '@tapeplot/core';

type Listeners = { [K in keyof PanedViewportEvents]: Set<(payload: PanedViewportEvents[K]) => void> };

/** The viewport's listeners, by event, and the reporting of each event to them. */
export class EventHub {
    private readonly listeners: Listeners = {
        visibleRangeChange: new Set(),
        pointerMove: new Set(),
        click: new Set(),
        priceScaleChange: new Set(),
        paneResize: new Set(),
        draw: new Set(),
        neededPriceAxisWidthChange: new Set(),
        itemHover: new Set(),
        itemClick: new Set(),
        crosshairChange: new Set()
    };

    on<K extends keyof PanedViewportEvents>(event: K, handler: (payload: PanedViewportEvents[K]) => void): Unsubscribe {
        const handlers: Set<(payload: PanedViewportEvents[K]) => void> = this.listeners[event];
        handlers.add(handler);
        return () => {
            handlers.delete(handler);
        };
    }

    emit<K extends keyof PanedViewportEvents>(event: K, payload: PanedViewportEvents[K]): void {
        const handlers: Set<(payload: PanedViewportEvents[K]) => void> = this.listeners[event];
        for (const handler of handlers) handler(payload);
    }

    /** Whether anything listens for this event, so work done only to report it can be skipped. */
    heard(event: keyof PanedViewportEvents): boolean {
        return this.listeners[event].size > 0;
    }

    clear(): void {
        for (const handlers of Object.values(this.listeners)) handlers.clear();
    }
}
