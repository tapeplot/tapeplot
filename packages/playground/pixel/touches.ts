import type { Page } from './pixelTest';

// Touches for the pixel tests, one or more fingers at once, in every engine the suite runs in.

export interface TouchPoint {
    x: number;
    y: number;
}

type TouchPhase = 'touchStart' | 'touchMove' | 'touchEnd';

/** Sends where every finger now is, or with `touchEnd` and no points that they have all lifted. */
type SendTouches = (phase: TouchPhase, points: readonly TouchPoint[]) => Promise<void>;

/**
 * Touches, one or more fingers at once; the page needs `hasTouch`. Playwright has no multi-touch helper. In
 * Chrome real touches go through the DevTools protocol; Firefox and WebKit offer no such way in, so there the page
 * is sent the pointer events a touch screen gives (see `scriptedTouches`).
 */
export async function touchScreen(page: Page) {
    const send = await touchSender(page);
    let fingers: readonly TouchPoint[] = [];
    return {
        async down(...points: TouchPoint[]): Promise<void> {
            fingers = points;
            await send('touchStart', points);
        },
        /** Moves every finger in a straight line to its target, in `steps` events. */
        async move(targets: readonly TouchPoint[], steps = 5): Promise<void> {
            if (targets.length !== fingers.length)
                throw new Error(`${fingers.length} fingers are down but ${targets.length} targets were given`);
            const from = fingers;
            for (let step = 1; step <= steps; step++) {
                const t = step / steps;
                await send(
                    'touchMove',
                    from.map((point, finger) => {
                        const target = targets[finger];
                        if (!target) throw new Error(`No target for finger ${finger}`);
                        return { x: point.x + (target.x - point.x) * t, y: point.y + (target.y - point.y) * t };
                    })
                );
            }
            fingers = targets;
            // Chrome delivers touch moves with the next animation frame; wait until the last has arrived.
            await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        },
        async up(): Promise<void> {
            fingers = [];
            await send('touchEnd', []);
        }
    };
}

async function touchSender(page: Page): Promise<SendTouches> {
    const engine = page.context().browser()?.browserType().name();
    if (!engine) throw new Error('The page belongs to no browser, so its engine is unknown');
    if (engine !== 'chromium') return (phase, points) => page.evaluate(scriptedTouches, { phase, points });
    const cdp = await page.context().newCDPSession(page);
    return async (phase, points) => {
        await cdp.send('Input.dispatchTouchEvent', {
            type: phase,
            touchPoints: points.map((point, id) => ({ x: point.x, y: point.y, id }))
        });
    };
}

declare global {
    interface Window {
        /** The element each finger of `scriptedTouches` landed on and where the finger is now, by pointer id. */
        tapeplotTouches?: Map<number, { target: Element; point: TouchPoint }>;
    }
}

/**
 * Runs in the page: the pointer events a touch screen sends for these fingers, finger `i` being pointer `i + 1`. A
 * finger lands on the element under it and every later event of that finger goes to the same element, as a touch
 * pointer is captured by the element it landed on, each finger moving in an event of its own. A pointer made by
 * script is not one the browser knows, so `setPointerCapture` would throw `NotFoundError` for it (measured in all
 * three engines); the element's capture methods are made to do nothing, which loses nothing, since every event is
 * sent to that element already.
 */
function scriptedTouches({ phase, points }: { phase: TouchPhase; points: readonly TouchPoint[] }): void {
    const touches = (window.tapeplotTouches ??= new Map());
    const send = (type: string, id: number, target: Element, point: TouchPoint, pressed: boolean): void => {
        target.dispatchEvent(
            new PointerEvent(type, {
                pointerId: id,
                pointerType: 'touch',
                isPrimary: id === 1,
                clientX: point.x,
                clientY: point.y,
                button: type === 'pointermove' ? -1 : 0,
                buttons: pressed ? 1 : 0,
                bubbles: true,
                cancelable: true,
                composed: true
            })
        );
    };
    if (phase === 'touchEnd') {
        for (const [id, finger] of touches) send('pointerup', id, finger.target, finger.point, false);
        touches.clear();
        return;
    }
    points.forEach((point, index) => {
        const id = index + 1;
        const finger = touches.get(id);
        if (finger) {
            finger.point = point;
            send('pointermove', id, finger.target, point, true);
            return;
        }
        const target = document.elementFromPoint(point.x, point.y);
        if (!(target instanceof HTMLElement)) throw new Error(`No element under the finger at ${point.x}, ${point.y}`);
        target.setPointerCapture = () => {};
        target.releasePointerCapture = () => {};
        touches.set(id, { target, point });
        send('pointerdown', id, target, point, true);
    });
}
