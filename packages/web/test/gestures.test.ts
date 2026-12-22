import { describe, expect, test } from 'bun:test';
import { DEFAULT_BEHAVIOR, type ViewportBehavior } from '@tapeplot/core';
import { PaneStack, SlotAxis } from '@tapeplot/core/internal';
import { Window } from 'happy-dom';
import { syncTouchAction } from '../src/renderer/canvasAccess';
import { GestureRouter } from '../src/renderer/gestureRouting';
import { Gestures, type DragIntent, type GestureHandlers, type PointerKind, type PressTerms } from '../src/renderer/gestures';
import type { ChartHit } from '../src/renderer/hitTest';

// What a finger's press becomes, and which touches are kept from the page. The events are made here, in the order a
// browser sends them: the pointer event, then the touch event of the same movement, which says whether it was prevented.
// Only a browser can show that the page then scrolls or stays; the browser tests in the playground do.

const HOLD = 350;

interface Finger {
    id: number;
    x: number;
    y: number;
}

function setUp(terms: PressTerms, touchAction = 'pan-y', glides = false) {
    const page = new Window({ url: 'http://localhost/' });
    const canvas = page.document.createElement('canvas') as unknown as HTMLCanvasElement;
    canvas.setPointerCapture = () => undefined;
    canvas.style.touchAction = touchAction;
    const log: string[] = [];
    const drags: DragIntent[] = [];
    const handlers: GestureHandlers = {
        hover: (point) => void log.push(point ? `hover ${point.x},${point.y}` : 'leave'),
        press: () => {
            log.push('press');
            return terms;
        },
        click: () => void log.push('click'),
        doubleClick: () => void log.push('doubleClick'),
        drag: (intent) => {
            drags.push(intent);
            log.push(`drag ${intent.phase}${intent.canceled ? ' canceled' : ''}`);
            return glides;
        },
        glide: () => false,
        pinch: (intent) => void log.push(`pinch ${intent.phase}`),
        wheel: () => false,
        key: () => false,
        requestFrame: () => undefined
    };
    const gestures = new Gestures(canvas, handlers);
    const send = (type: string, finger: Finger, pointerType: PointerKind = 'touch'): void => {
        canvas.dispatchEvent(
            new page.PointerEvent(type, {
                pointerId: finger.id,
                pointerType,
                clientX: finger.x,
                clientY: finger.y,
                button: 0
            }) as unknown as Event
        );
    };
    /** Sends a touch event and says whether the chart kept it from the page. */
    const touch = (type: 'touchstart' | 'touchmove', cancelable = true): boolean => {
        const event = new page.Event(type, { cancelable, bubbles: true }) as unknown as Event;
        canvas.dispatchEvent(event);
        return event.defaultPrevented;
    };
    return {
        log,
        drags,
        gestures,
        send,
        touch,
        down: (finger: Finger): boolean => {
            send('pointerdown', finger);
            return touch('touchstart');
        },
        move: (finger: Finger): boolean => {
            send('pointermove', finger);
            return touch('touchmove');
        }
    };
}

const SHARED: PressTerms = { page: 'vertical', holds: true, places: false };
const CHART: PressTerms = { page: 'none', holds: true, places: false };
const PAGE: PressTerms = { page: 'any', holds: true, places: false };
const PLACES: PressTerms = { page: 'none', holds: false, places: true };

const at = (x: number, y: number, id = 1): Finger => ({ id, x, y });

describe('a finger on a chart the page scrolls past', () => {
    test('a swipe mainly up or down moves nothing and is left to the page, which cancels it', () => {
        const h = setUp(SHARED);
        expect(h.down(at(100, 100))).toBe(false);
        expect(h.move(at(103, 106))).toBe(false);
        expect(h.move(at(106, 130))).toBe(false);
        h.send('pointercancel', at(106, 130));
        expect(h.log).toEqual(['press']);
    });

    test('a swipe mainly sideways drags the chart, and every later move is kept from the page', () => {
        const h = setUp(SHARED);
        h.down(at(100, 100));
        expect(h.move(at(104, 102))).toBe(false);
        expect(h.move(at(115, 106))).toBe(true);
        expect(h.move(at(116, 160))).toBe(true);
        h.send('pointerup', at(116, 160));
        expect(h.log).toEqual(['press', 'leave', 'drag start', 'drag move', 'drag end']);
        expect(h.drags[0]).toMatchObject({ dx: 15, dy: 6 });
    });

    test('a drag ends where the finger let go, even when the browser held back its last move', () => {
        const h = setUp(SHARED);
        h.down(at(100, 100));
        h.move(at(115, 106));
        h.send('pointerup', at(150, 120));
        expect(h.log).toEqual(['press', 'leave', 'drag start', 'drag move', 'drag end']);
        expect(h.drags.at(-2)).toMatchObject({ phase: 'move', point: { x: 150, y: 120 }, dx: 35, dy: 14 });
        expect(h.drags.at(-1)).toMatchObject({ phase: 'end', point: { x: 150, y: 120 } });
        // A canceled finger's place says nothing: some browsers give 0, 0.
        const canceled = setUp(SHARED);
        canceled.down(at(100, 100));
        canceled.move(at(115, 106));
        canceled.send('pointercancel', at(0, 0));
        expect(canceled.drags.at(-1)).toMatchObject({ phase: 'end', point: { x: 115, y: 106 }, canceled: true });
    });

    test('a finger that rocks in place is still a tap', () => {
        const h = setUp(SHARED);
        h.down(at(100, 100));
        for (let i = 0; i < 10; i++) h.move(at(100 + (i % 2) * 4, 100));
        h.send('pointerup', at(100, 100));
        expect(h.log).toEqual(['press', 'click']);
    });

    test('where the page takes no swipe, one that turns sideways still becomes a drag, and one that does not is no click', () => {
        const turned = setUp(SHARED);
        turned.down(at(100, 100));
        turned.move(at(100, 112));
        expect(turned.move(at(130, 112))).toBe(true);
        expect(turned.log).toEqual(['press', 'leave', 'drag start']);
        const straight = setUp(SHARED);
        straight.down(at(100, 100));
        straight.move(at(100, 130));
        straight.move(at(100, 101));
        straight.send('pointerup', at(100, 101));
        expect(straight.log).toEqual(['press']);
    });

    test('held still it brings up the crosshair, which follows it every way without the page', async () => {
        const h = setUp(SHARED);
        h.down(at(100, 100));
        h.move(at(101, 101));
        await Bun.sleep(HOLD + 50);
        expect(h.log).toEqual(['press', 'hover 101,101']);
        expect(h.move(at(101, 160))).toBe(true);
        expect(h.move(at(40, 20))).toBe(true);
        h.send('pointerup', at(40, 20));
        expect(h.log.slice(2)).toEqual(['hover 101,160', 'hover 40,20', 'leave']);
    });

    test('a swipe the page is taking never turns into the crosshair', async () => {
        const h = setUp(SHARED);
        h.down(at(100, 100));
        h.move(at(100, 120));
        await Bun.sleep(HOLD + 50);
        expect(h.log).toEqual(['press']);
    });

    test('a second finger keeps the page from both, and the one left pans every way', () => {
        const h = setUp(SHARED);
        expect(h.down(at(100, 100))).toBe(false);
        expect(h.down(at(200, 100, 2))).toBe(true);
        expect(h.move(at(100, 140))).toBe(true);
        h.send('pointerup', at(200, 100, 2));
        expect(h.move(at(100, 160))).toBe(true);
        h.send('pointerup', at(100, 160));
        expect(h.log).toEqual(['press', 'pinch start', 'pinch move', 'pinch end', 'leave', 'drag start', 'drag end']);
    });

    test('a touch the browser no longer lets go of is not argued with', () => {
        const h = setUp(SHARED);
        h.down(at(100, 100));
        h.send('pointermove', at(130, 100));
        expect(h.touch('touchmove', false)).toBe(false);
    });
});

describe('a finger on what is the chart’s alone', () => {
    test('moves are kept from the page from the first, but not the landing, whose tap and double click stay', () => {
        const h = setUp(CHART);
        expect(h.down(at(100, 100))).toBe(false);
        expect(h.move(at(100, 102))).toBe(true);
        expect(h.move(at(100, 120))).toBe(true);
        expect(h.log).toEqual(['press', 'leave', 'drag start']);
    });

    test('nothing is prevented where touch-action already keeps the browser out, or where every touch is the page’s', () => {
        for (const h of [setUp(CHART, 'none'), setUp(PAGE, 'pan-x pan-y')]) {
            h.down(at(100, 100));
            expect(h.move(at(100, 120))).toBe(false);
            expect(h.down(at(200, 100, 2))).toBe(false);
            expect(h.move(at(210, 100, 2))).toBe(false);
        }
    });
});

describe('a finger that places something', () => {
    test('drags from the moment it lands, and is never a click or a hold', async () => {
        const h = setUp(PLACES, 'none');
        h.down(at(100, 100));
        expect(h.log).toEqual(['press', 'leave', 'drag start']);
        h.move(at(101, 100));
        await Bun.sleep(HOLD + 50);
        h.send('pointerup', at(101, 100));
        expect(h.log.slice(3)).toEqual(['drag move', 'drag end']);
    });

    test('a second finger or the browser takes it back, and the finger left only pans', () => {
        const h = setUp(PLACES, 'none');
        h.down(at(100, 100));
        h.down(at(200, 100, 2));
        expect(h.log.slice(3)).toEqual(['drag end canceled', 'pinch start']);
        h.send('pointerup', at(100, 100));
        h.send('pointermove', at(230, 100, 2));
        h.send('pointerup', at(230, 100, 2));
        expect(h.log.slice(5)).toEqual(['pinch end', 'leave', 'drag start', 'drag end']);
        expect(h.drags.at(-1)!.canceled).toBe(false);
        const canceled = setUp(PLACES, 'none');
        canceled.down(at(100, 100));
        canceled.send('pointercancel', at(100, 100));
        expect(canceled.log.at(-1)).toBe('drag end canceled');
    });

    test('a drag of anything else that a second finger ends is not canceled', () => {
        const h = setUp(CHART, 'none');
        h.down(at(100, 100));
        h.move(at(130, 100));
        h.down(at(200, 100, 2));
        expect(h.log).toContain('drag end');
    });
});

describe('a mouse', () => {
    test('drags up or down as any other way, whatever the page may do with a finger', () => {
        const h = setUp(SHARED);
        h.send('pointerdown', at(100, 100), 'mouse');
        h.send('pointermove', at(100, 110), 'mouse');
        expect(h.log).toEqual(['press', 'drag start', 'hover 100,110']);
    });
});

describe('who a press belongs to', () => {
    const touch = { pointerType: 'touch', modifiers: { shift: false, alt: false, ctrl: false, meta: false } } as const;
    const mouse = { ...touch, pointerType: 'mouse' } as const;
    const PANE: ChartHit = { kind: 'pane', pane: 0, x: 50, y: 50 };

    function router(behavior: Partial<ViewportBehavior>, hit: ChartHit) {
        const axis = new SlotAxis();
        const panes = new PaneStack(axis, 2, () => undefined);
        panes.setBars(Array.from({ length: 50 }, (_, i) => ({ time: i * 60, open: 10, high: 12, low: 8, close: 11, volume: 1 })));
        panes.setScaleOptions(0, { range: { min: 0, max: 20 } });
        panes.fit({ from: 0, to: 49 });
        let view = { from: 0, slotWidth: 10 };
        const made = new GestureRouter(
            {
                view: () => view,
                setView: (next) => {
                    view = next;
                    return true;
                },
                fitAll: () => undefined,
                paneWidth: () => 300,
                panesHeight: () => 200,
                pixelRatio: () => 1,
                boxes: () => [{ top: 0, height: 200 }],
                hit: () => hit,
                settle: () => true,
                behavior: () => ({ ...DEFAULT_BEHAVIOR, ...behavior }),
                emit: () => undefined,
                invalidate: () => undefined,
                setCursor: () => undefined
            },
            panes,
            axis,
            { min: 1, max: 64 }
        );
        return { router: made, panes, view: () => view };
    }

    const pageOf = (behavior: Partial<ViewportBehavior>, hit: ChartHit): PressTerms['page'] =>
        router(behavior, hit).router.press({ x: 0, y: 0 }, touch).page;

    test('up and down are the page’s in a pane and on the time axis, and the chart’s on a price axis or a separator', () => {
        expect(pageOf({}, PANE)).toBe('vertical');
        expect(pageOf({}, { kind: 'timeAxis', x: 10 })).toBe('vertical');
        expect(pageOf({}, { kind: 'priceAxis', pane: 0, y: 10 })).toBe('none');
        expect(pageOf({}, { kind: 'separator', above: 0 })).toBe('none');
        // An axis that does not drag is no reason to stop the page.
        expect(pageOf({ priceAxisDrag: false }, { kind: 'priceAxis', pane: 0, y: 10 })).toBe('vertical');
        expect(pageOf({ touchPageScroll: false }, PANE)).toBe('none');
        expect(pageOf({ dragPan: false, pinch: false }, PANE)).toBe('any');
        expect(pageOf({ dragPan: false, pinch: false, touchPageScroll: false }, PANE)).toBe('any');
    });

    test('a sideways finger never moves a price scale set by hand, unless the chart takes every touch; a mouse does', () => {
        for (const [details, behavior, moves] of [
            [touch, {}, false],
            [touch, { touchPageScroll: false }, true],
            [mouse, {}, true]
        ] as const) {
            const h = router(behavior, PANE);
            h.router.press({ x: 50, y: 50 }, details);
            const base = {
                pointerType: details.pointerType,
                modifiers: details.modifiers,
                origin: { x: 50, y: 50 },
                point: { x: 80, y: 70 },
                canceled: false
            };
            h.router.drag({ ...base, phase: 'start', dx: 30, dy: 20 });
            expect(h.view().from).toBe(-3);
            expect(h.panes.scaleOptions(0).range).toEqual(moves ? { min: 2, max: 22 } : { min: 0, max: 20 });
        }
    });

    test('touch-action says the same to the browser, and nothing is the page’s while a tool is armed', () => {
        const canvas = new Window({ url: 'http://localhost/' }).document.createElement('canvas') as unknown as HTMLCanvasElement;
        const action = (behavior: Partial<ViewportBehavior>, armed = false): string => {
            syncTouchAction(canvas, { ...DEFAULT_BEHAVIOR, ...behavior }, armed);
            return canvas.style.touchAction;
        };
        expect(action({})).toBe('pan-y');
        expect(action({ pinch: false })).toBe('pan-y');
        expect(action({ touchPageScroll: false })).toBe('none');
        expect(action({ dragPan: false, pinch: false })).toBe('pan-x pan-y');
        expect(action({}, true)).toBe('none');
        expect(action({ dragPan: false, pinch: false }, true)).toBe('none');
    });
});
