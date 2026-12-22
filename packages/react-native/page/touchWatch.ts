/**
 * Tells the app when a touch is the chart's own, so that a list around the chart does not scroll with it. The chart says so
 * itself, in one of two ways. While every touch is its own, as with a drawing tool armed, its canvas has a `touch-action` of
 * `none` as the touch begins. Otherwise it prevents the default of each touch move it uses, and of none that it leaves to the
 * page, as a vertical swipe with `touchPageScroll`. A touch is the chart's from then until every finger is off.
 */
export class TouchWatch {
    private readonly report: (held: boolean) => void;
    private held = false;

    constructor(container: HTMLElement, report: (held: boolean) => void) {
        this.report = report;
        // On the container, so the canvas's own listeners have run and decided.
        const begin = (event: TouchEvent): void => {
            if (event.defaultPrevented || (event.target instanceof Element && getComputedStyle(event.target).touchAction === 'none'))
                this.set(true);
        };
        const move = (event: TouchEvent): void => {
            if (event.defaultPrevented) this.set(true);
        };
        const end = (event: TouchEvent): void => {
            if (event.touches.length === 0) this.set(false);
        };
        container.addEventListener('touchstart', begin, { passive: true });
        container.addEventListener('touchmove', move, { passive: true });
        container.addEventListener('touchend', end, { passive: true });
        container.addEventListener('touchcancel', end, { passive: true });
    }

    private set(held: boolean): void {
        if (held === this.held) return;
        this.held = held;
        this.report(held);
    }
}
