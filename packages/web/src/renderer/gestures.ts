/**
 * Turns raw pointer, wheel and key events on the chart's canvas into intents: drag, pinch, glide,
 * click, hover, wheel and key. It knows nothing about bars, prices or panes; whoever creates it
 * supplies the handlers and decides what each intent means, such as whether a drag moves time, a
 * price scale or a separator, by what lies under the point where it began.
 */

/** A position in CSS pixels from the canvas's top-left corner. */
export interface ChartPoint {
    x: number;
    y: number;
}

export type PointerKind = 'mouse' | 'touch' | 'pen';

/** The modifier keys held during a pointer event. */
export interface KeyModifiers {
    shift: boolean;
    alt: boolean;
    ctrl: boolean;
    meta: boolean;
}

/** What kind of pointer made a press, click or hover, and the keys held with it. */
export interface PointerDetails {
    pointerType: PointerKind;
    modifiers: KeyModifiers;
}

/**
 * What a press may become, settled by the handlers when it lands and kept until it ends, whatever changes meanwhile.
 * A mouse's press is a click or a drag whatever `page` and `holds` say.
 */
export interface PressTerms {
    /**
     * What a moving finger or pen may do to the page: nothing, the gesture being wholly the chart's; `vertical`, scroll it
     * by a swipe mainly up or down, while one mainly sideways is the chart's; or `any`, whatever the browser takes it for.
     */
    page: 'none' | 'vertical' | 'any';
    /** Whether a finger or pen held still brings up the crosshair. */
    holds: boolean;
    /**
     * Whether the press places something where it ends: it is then a drag from the moment it lands, however little it
     * moves, and never a click or a hold; and a second finger takes it back, so its `end` comes canceled.
     */
    places: boolean;
}

/** A key pressed while the chart has focus, as the browser names it, with the modifiers held. */
interface RawKey {
    key: string;
    modifiers: KeyModifiers;
}

/** A gesture that runs over time reports `start` once, then `move` any number of times, then `end` once. */
type GesturePhase = 'start' | 'move' | 'end';

export interface DragIntent {
    phase: GesturePhase;
    pointerType: PointerKind;
    /** Where the press began, so a drag can be routed by what lies under its start. */
    origin: ChartPoint;
    /** Where the pointer is now. */
    point: ChartPoint;
    /**
     * Movement since the previous intent of this drag. The `start` intent carries everything moved
     * since the press, so the sum over a drag is the whole way the pointer traveled. Zero on `end`.
     */
    dx: number;
    dy: number;
    /** The modifier keys held now. */
    modifiers: KeyModifiers;
    /**
     * On `end`: whether the browser canceled the pointer, rather than the user releasing it, or a second finger took back a
     * press that places something (`PressTerms.places`).
     */
    canceled: boolean;
}

/** One frame of the coasting that follows a flick. */
export interface GlideIntent {
    /** Where the press of the flick began. */
    origin: ChartPoint;
    /** Sideways distance to move this frame, in the direction the drag went. */
    dx: number;
}

export interface PinchIntent {
    phase: GesturePhase;
    /** Midpoint of the two fingers when the second landed. */
    origin: ChartPoint;
    /** Midpoint of the two fingers now. */
    center: ChartPoint;
    /** Movement of the midpoint since the previous intent of this pinch. */
    dx: number;
    dy: number;
    /**
     * Distance between the fingers now over the distance when the pinch began. It is measured from
     * the start rather than step by step, so a pinch held at a zoom limit does not drift.
     */
    scale: number;
}

export type WheelIntent =
    /** An up or down scroll, or a trackpad pinch (`pinch`, which arrives with Control held). `factor` above 1 zooms in. */
    | { kind: 'zoom'; point: ChartPoint; factor: number; pinch: boolean }
    /** A sideways scroll: move the content right by `dx` pixels. */
    | { kind: 'pan'; point: ChartPoint; dx: number };

export type KeyIntent =
    /**
     * `direction` 1 moves towards newer bars. A page is whatever the handler decides is a sensible step.
     * While the keyboard crosshair is on, the handler moves the crosshair instead of the view.
     */
    | { kind: 'scroll'; direction: -1 | 1; unit: 'page' | 'bar' }
    /** `direction` 1 zooms in. */
    | { kind: 'zoom'; direction: -1 | 1 }
    | { kind: 'jump'; to: 'oldest' | 'newest' }
    | { kind: 'fit' }
    /** Turns the keyboard crosshair on or off, so a keyboard user can inspect one bar at a time. */
    | { kind: 'inspect' }
    /** Turns the keyboard crosshair off; unused, and left to the page, while it is not on. */
    | { kind: 'leave' };

export interface GestureHandlers {
    /** Where the crosshair belongs, or null when there is none: a mouse or pen hovering, or a touch hold. */
    hover(point: ChartPoint | null, details?: PointerDetails): void;
    /**
     * A single pointer went down, before it is known to be a click, a drag or a hold. Returns what it may become; a
     * handler that takes presses, such as drawings, decides here whether the drag that may follow is its own.
     */
    press(point: ChartPoint, details: PointerDetails): PressTerms;
    /** A press and release that moved less than the click threshold. */
    click(point: ChartPoint, details?: PointerDetails): void;
    doubleClick(point: ChartPoint, details?: PointerDetails): void;
    /**
     * Returns whether the drag moves the chart through time, which is what a flick carries on: a glide
     * follows the release of a fast drag only when the value returned for its `end` intent is true.
     */
    drag(intent: DragIntent): boolean;
    /** Returns whether anything moved. A glide that moves nothing, such as one at the edge of the data, stops. */
    glide(intent: GlideIntent): boolean;
    pinch(intent: PinchIntent): void;
    /** Returns whether the wheel was used. Only then is the page kept from scrolling. */
    wheel(intent: WheelIntent): boolean;
    /** Returns whether the key was used. Only then is the browser's default for it prevented. */
    key(intent: KeyIntent): boolean;
    /**
     * Optional: every key pressed while the chart has focus, modifiers and all, before the chart's own key map. Returns
     * whether it was used, in which case its default is prevented and the chart's own map does not see it.
     */
    rawKey?(key: RawKey): boolean;
    /** Asks for an animation frame, in which the owner must call `advance`. */
    requestFrame(): void;
}

/** A pointer that travels less than this many pixels between press and release is a click. Fingers wobble more. */
const CLICK_SLOP: Record<PointerKind, number> = { mouse: 4, pen: 8, touch: 8 };
/** A finger or pen held this long without moving brings up the crosshair. */
const HOLD_DELAY = 350;
const WHEEL_ZOOM_RATE = 0.0015;
const WHEEL_LINE_HEIGHT = 16;
/** After a flick the chart keeps moving; its speed falls to about a third every this many milliseconds. */
const GLIDE_TIME_CONSTANT = 325;
/** Speeds in pixels per millisecond: the slowest release that starts a glide, and where a glide ends. */
const GLIDE_START_SPEED = 0.15;
const GLIDE_STOP_SPEED = 0.02;
/** A pointer held still this long before release was stopped on purpose, so no glide follows. */
const GLIDE_PAUSE = 80;
/** The longest step one frame of a glide may take, so a stalled tab does not jump on its return. */
const GLIDE_MAX_STEP = 64;

interface Press {
    id: number;
    type: PointerKind;
    point: ChartPoint;
}

/**
 * What the pressed pointers are doing.
 * - `pending`: one pointer is down and has not yet moved far enough to be a drag; it may still be a click or a hold. A
 *   finger that has moved, but mainly up or down where that is the page's, waits here for the browser to take it.
 * - `drag`, `hold`, `pinch`: the pointers have been recognized as that gesture.
 */
type Mode =
    | { kind: 'idle' }
    | { kind: 'pending'; origin: ChartPoint; travel: number; clickable: boolean }
    | { kind: 'drag'; origin: ChartPoint }
    | { kind: 'hold' }
    | { kind: 'pinch'; origin: ChartPoint; center: ChartPoint; distance: number };

const IDLE: Mode = { kind: 'idle' };
/** The terms before any press, which nothing reads until one sets its own. */
const NO_TERMS: PressTerms = { page: 'none', holds: false, places: false };

function pointerKind(type: string): PointerKind {
    if (type === 'mouse' || type === 'touch' || type === 'pen') return type;
    // The Pointer Events spec gives an empty type when the browser cannot tell the device; it is treated as a mouse.
    if (type === '') return 'mouse';
    throw new Error(`Unknown pointer type "${type}"`);
}

const midpoint = (a: ChartPoint, b: ChartPoint): ChartPoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

const modifiersOf = (event: MouseEvent | KeyboardEvent): KeyModifiers => ({
    shift: event.shiftKey,
    alt: event.altKey,
    ctrl: event.ctrlKey,
    meta: event.metaKey
});

const NO_KEYS: KeyModifiers = { shift: false, alt: false, ctrl: false, meta: false };

/** Whether a key event comes from somewhere the user types, whose keys are never the chart's. */
function typing(target: EventTarget | null): boolean {
    if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
    return (
        target.isContentEditable ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
    );
}

/** The key map. Returns null for keys the chart does not use, which are left to the browser. */
function keyIntent(key: string, shift: boolean): KeyIntent | null {
    switch (key) {
        case 'ArrowLeft':
            return { kind: 'scroll', direction: -1, unit: shift ? 'bar' : 'page' };
        case 'ArrowRight':
            return { kind: 'scroll', direction: 1, unit: shift ? 'bar' : 'page' };
        case 'ArrowUp':
        case '+':
        case '=':
            return { kind: 'zoom', direction: 1 };
        case 'ArrowDown':
        case '-':
            return { kind: 'zoom', direction: -1 };
        case 'Home':
            return { kind: 'jump', to: 'oldest' };
        case 'End':
            return { kind: 'jump', to: 'newest' };
        case '0':
            return { kind: 'fit' };
        case 'Enter':
            return { kind: 'inspect' };
        case 'Escape':
            return { kind: 'leave' };
        default:
            return null;
    }
}

export class Gestures {
    private readonly canvas: HTMLCanvasElement;
    private readonly handlers: GestureHandlers;
    private readonly listeners = new AbortController();
    /** Pressed pointers by id: one is a click, drag or hold, two are a pinch. Further pointers are ignored. */
    private readonly presses = new Map<number, Press>();
    private mode: Mode = IDLE;
    /** What the press under way may become. */
    private terms: PressTerms = NO_TERMS;
    /** Whether the browser may scroll the page with the touch under way unless it is told not to (see `onTouch`). */
    private browserMayScroll = false;
    private holdTimer: ReturnType<typeof setTimeout> | null = null;
    /** Sideways speed of the press in pixels per millisecond, smoothed, and when it was last measured. */
    private speed = 0;
    private speedTime = 0;
    private glideState: { origin: ChartPoint; speed: number; time: number } | null = null;
    /** The modifier keys held at the latest pointer event, which a drag's intents carry. */
    private modifiers: KeyModifiers = NO_KEYS;
    private destroyed = false;

    constructor(canvas: HTMLCanvasElement, handlers: GestureHandlers) {
        this.canvas = canvas;
        this.handlers = handlers;
        const listen = { signal: this.listeners.signal };
        canvas.addEventListener('pointerdown', (event) => this.onPointerDown(event), listen);
        canvas.addEventListener('pointermove', (event) => this.onPointerMove(event), listen);
        canvas.addEventListener('pointerup', (event) => this.onPointerUp(event, true), listen);
        canvas.addEventListener('pointercancel', (event) => this.onPointerUp(event, false), listen);
        canvas.addEventListener('pointerleave', () => this.onPointerLeave(), listen);
        // Never passive: the browser settles what `touch-action` allows when a touch begins, before the chart can know that
        // it is a hold or a pinch, so a touch that turns out to be the chart's has to be kept from the page as it goes.
        // Pointer events come before the touch events of the same movement, so the gesture is known by then.
        canvas.addEventListener('touchstart', (event) => this.onTouch(event), { ...listen, passive: false });
        canvas.addEventListener('touchmove', (event) => this.onTouch(event), { ...listen, passive: false });
        canvas.addEventListener('wheel', (event) => this.onWheel(event), { ...listen, passive: false });
        canvas.addEventListener(
            'dblclick',
            (event) => this.handlers.doubleClick(this.localPoint(event), { pointerType: 'mouse', modifiers: modifiersOf(event) }),
            listen
        );
        canvas.addEventListener('keydown', (event) => this.onKeyDown(event), listen);
        canvas.addEventListener('contextmenu', (event) => this.onContextMenu(event), listen);
    }

    /** Moves a glide on to `now`, slowing it as it goes. Call it from the frame that `requestFrame` asked for. */
    advance(now: number): void {
        const glide = this.glideState;
        if (!glide || this.destroyed) return;
        const elapsed = Math.min(GLIDE_MAX_STEP, Math.max(0, now - glide.time));
        // The distance covered is the speed, falling off exponentially, summed over the elapsed time.
        const decay = Math.exp(-elapsed / GLIDE_TIME_CONSTANT);
        const distance = glide.speed * GLIDE_TIME_CONSTANT * (1 - decay);
        glide.speed *= decay;
        glide.time = now;
        const moved = this.handlers.glide({ origin: glide.origin, dx: distance });
        if (Math.abs(glide.speed) < GLIDE_STOP_SPEED || (elapsed > 0 && !moved)) this.glideState = null;
        else this.handlers.requestFrame();
    }

    /** Ends a glide where it is, for a view the host set: one it asked for is not to be carried away. */
    stopGlide(): void {
        this.glideState = null;
    }

    /** Removes every listener and timer. No handler is called afterwards. */
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.listeners.abort();
        this.cancelHold();
        this.presses.clear();
        this.mode = IDLE;
        this.glideState = null;
    }

    private localPoint(event: MouseEvent): ChartPoint {
        const box = this.canvas.getBoundingClientRect();
        return { x: event.clientX - box.left, y: event.clientY - box.top };
    }

    private onPointerDown(event: PointerEvent): void {
        const type = pointerKind(event.pointerType);
        if (type === 'mouse' && event.button !== 0) return;
        const point = this.localPoint(event);
        this.glideState = null;
        this.modifiers = modifiersOf(event);
        const first = [...this.presses.values()][0];
        if (first) {
            // A second finger makes a pinch. A mouse never pinches, and a third finger is ignored.
            if (this.presses.size > 1 || type === 'mouse' || first.type === 'mouse') return;
            this.canvas.setPointerCapture(event.pointerId);
            this.presses.set(event.pointerId, { id: event.pointerId, type, point });
            this.endSinglePointer();
            const distance = Math.hypot(point.x - first.point.x, point.y - first.point.y);
            const center = midpoint(first.point, point);
            this.mode = { kind: 'pinch', origin: center, center, distance };
            this.handlers.pinch({ phase: 'start', origin: center, center, dx: 0, dy: 0, scale: 1 });
            return;
        }
        this.canvas.setPointerCapture(event.pointerId);
        this.presses.set(event.pointerId, { id: event.pointerId, type, point });
        this.mode = { kind: 'pending', origin: point, travel: 0, clickable: true };
        this.speed = 0;
        this.speedTime = event.timeStamp;
        // Read before the press can change it: the browser goes by what it was as the touch began.
        this.browserMayScroll = type !== 'mouse' && this.canvas.style.touchAction !== 'none';
        this.terms = this.handlers.press(point, { pointerType: type, modifiers: this.modifiers });
        if (this.terms.places) {
            this.startDrag({ id: event.pointerId, type, point }, point);
            return;
        }
        // A finger cannot hover, so holding it still is how it asks for the crosshair.
        if (type !== 'mouse' && this.terms.holds) this.holdTimer = setTimeout(() => this.onHold(), HOLD_DELAY);
    }

    private onHold(): void {
        this.holdTimer = null;
        const press = [...this.presses.values()][0];
        if (this.mode.kind !== 'pending' || this.presses.size !== 1 || !press) {
            throw new Error(`A hold fired while the gesture was "${this.mode.kind}" with ${this.presses.size} pointers down`);
        }
        this.mode = { kind: 'hold' };
        this.handlers.hover(press.point);
    }

    private onPointerMove(event: PointerEvent): void {
        const point = this.localPoint(event);
        this.modifiers = modifiersOf(event);
        const press = this.presses.get(event.pointerId);
        if (!press) {
            // A mouse or a hovering pen; a pointer this layer is ignoring is not tracked either.
            if (this.presses.size === 0)
                this.handlers.hover(point, { pointerType: pointerKind(event.pointerType), modifiers: this.modifiers });
            return;
        }
        const dx = point.x - press.point.x;
        const dy = point.y - press.point.y;
        press.point = point;
        const mode = this.mode;
        switch (mode.kind) {
            case 'pending':
            case 'drag': {
                const elapsed = event.timeStamp - this.speedTime;
                if (elapsed > 0) {
                    this.speed = 0.6 * (dx / elapsed) + 0.4 * this.speed;
                    this.speedTime = event.timeStamp;
                }
                if (mode.kind === 'drag') {
                    this.handlers.drag({
                        phase: 'move',
                        pointerType: press.type,
                        origin: mode.origin,
                        point,
                        dx,
                        dy,
                        modifiers: this.modifiers,
                        canceled: false
                    });
                } else if (press.type !== 'mouse' && this.terms.page === 'vertical') {
                    this.sharedMove(press, mode);
                } else {
                    mode.travel += Math.abs(dx) + Math.abs(dy);
                    if (mode.travel >= CLICK_SLOP[press.type]) this.startDrag(press, mode.origin);
                }
                // A mouse keeps its crosshair while it drags; a finger's would sit under the finger.
                if (press.type === 'mouse') this.handlers.hover(point, { pointerType: press.type, modifiers: this.modifiers });
                return;
            }
            case 'hold':
                this.handlers.hover(point);
                return;
            case 'pinch': {
                const [a, b] = [...this.presses.values()];
                if (!a || !b) throw new Error(`A pinch is tracking ${this.presses.size} pointers instead of two`);
                const center = midpoint(a.point, b.point);
                const distance = Math.hypot(a.point.x - b.point.x, a.point.y - b.point.y);
                const previous = mode.center;
                mode.center = center;
                this.handlers.pinch({
                    phase: 'move',
                    origin: mode.origin,
                    center,
                    dx: center.x - previous.x,
                    dy: center.y - previous.y,
                    // Fingers a pixel apart or less would make the ratio meaningless.
                    scale: Math.max(1, distance) / Math.max(1, mode.distance)
                });
                return;
            }
            case 'idle':
                throw new Error(`Pointer ${event.pointerId} is pressed while no gesture is in progress`);
        }
    }

    /**
     * A finger moved that the page may yet scroll with: once it is past the click slop, mainly sideways is the chart's
     * drag, and mainly up or down is left for the browser, which cancels the pointer when it starts to scroll. Nothing is
     * moved meanwhile, so a swipe past the chart does not nudge it. Where the page has nothing to scroll no cancel comes,
     * and the finger can still turn into a sideways drag.
     */
    private sharedMove(press: Press, mode: Extract<Mode, { kind: 'pending' }>): void {
        const x = Math.abs(press.point.x - mode.origin.x);
        const y = Math.abs(press.point.y - mode.origin.y);
        if (Math.hypot(x, y) < CLICK_SLOP[press.type]) return;
        if (x > y) {
            this.startDrag(press, mode.origin);
            return;
        }
        this.cancelHold();
        mode.clickable = false;
    }

    /**
     * Keeps the browser from scrolling or zooming the page with a touch that is the chart's. A single finger's
     * `touchstart` is never prevented, as that would also take the tap's focus and double click; its first `touchmove` is
     * in time, as the browser scrolls only once the finger has moved.
     */
    private onTouch(event: TouchEvent): void {
        if (!this.browserMayScroll || !event.cancelable) return;
        if (event.type === 'touchstart' ? this.mode.kind === 'pinch' && this.terms.page !== 'any' : this.ownsTouch())
            event.preventDefault();
    }

    /** Whether the gesture under way is the chart's alone, as `terms` allow. */
    private ownsTouch(): boolean {
        if (this.mode.kind === 'idle') return false;
        return this.mode.kind === 'pending' ? this.terms.page === 'none' : this.terms.page !== 'any';
    }

    private startDrag(press: Press, origin: ChartPoint): void {
        this.cancelHold();
        this.mode = { kind: 'drag', origin };
        if (press.type !== 'mouse') this.handlers.hover(null);
        this.handlers.drag({
            phase: 'start',
            pointerType: press.type,
            origin,
            point: press.point,
            dx: press.point.x - origin.x,
            dy: press.point.y - origin.y,
            modifiers: this.modifiers,
            canceled: false
        });
    }

    /** Ends whatever a single pointer was doing, because a second one has landed. */
    private endSinglePointer(): void {
        this.cancelHold();
        const mode = this.mode;
        const press = [...this.presses.values()][0];
        if (mode.kind === 'drag' && press) {
            this.handlers.drag({
                phase: 'end',
                pointerType: press.type,
                origin: mode.origin,
                point: press.point,
                dx: 0,
                dy: 0,
                modifiers: this.modifiers,
                canceled: this.terms.places
            });
        } else if (mode.kind === 'hold') {
            this.handlers.hover(null);
        }
    }

    private onPointerUp(event: PointerEvent, completed: boolean): void {
        const press = this.presses.get(event.pointerId);
        if (!press) return;
        // A browser behind with its frames may let go without reporting the last of the way, as Android's WebView does. A
        // canceled pointer says nothing of where it was.
        const { x, y } = this.localPoint(event);
        if (completed && (x !== press.point.x || y !== press.point.y)) this.onPointerMove(event);
        this.presses.delete(event.pointerId);
        const mode = this.mode;
        switch (mode.kind) {
            case 'pending':
                this.cancelHold();
                this.mode = IDLE;
                if (completed && mode.clickable)
                    this.handlers.click(this.localPoint(event), { pointerType: press.type, modifiers: this.modifiers });
                return;
            case 'drag': {
                this.mode = IDLE;
                const glides = this.handlers.drag({
                    phase: 'end',
                    pointerType: press.type,
                    origin: mode.origin,
                    point: press.point,
                    dx: 0,
                    dy: 0,
                    modifiers: this.modifiers,
                    canceled: !completed
                });
                const flicked = event.timeStamp - this.speedTime < GLIDE_PAUSE && Math.abs(this.speed) >= GLIDE_START_SPEED;
                if (completed && glides && flicked) {
                    this.glideState = { origin: mode.origin, speed: this.speed, time: performance.now() };
                    this.handlers.requestFrame();
                }
                return;
            }
            case 'hold':
                this.mode = IDLE;
                this.handlers.hover(null);
                return;
            case 'pinch': {
                this.handlers.pinch({ phase: 'end', origin: mode.origin, center: mode.center, dx: 0, dy: 0, scale: 1 });
                // The finger still down carries on as a drag of the chart from where it is: no longer a click, and never the page's.
                const remaining = [...this.presses.values()][0];
                if (!remaining) throw new Error('A pinch ended with no finger left down');
                this.mode = { kind: 'pending', origin: remaining.point, travel: 0, clickable: false };
                this.terms = { page: this.terms.page === 'any' ? 'any' : 'none', holds: false, places: false };
                this.speed = 0;
                this.speedTime = event.timeStamp;
                return;
            }
            case 'idle':
                throw new Error(`Pointer ${event.pointerId} was released while no gesture was in progress`);
        }
    }

    private onPointerLeave(): void {
        if (this.presses.size === 0) this.handlers.hover(null);
    }

    /** A long press on a touch screen opens the context menu, which would cover the crosshair. */
    private onContextMenu(event: MouseEvent): void {
        const press = [...this.presses.values()][0];
        if (press && press.type !== 'mouse') event.preventDefault();
    }

    private onWheel(event: WheelEvent): void {
        this.glideState = null;
        const point = this.localPoint(event);
        // Wheel distances can come in pixels, lines or whole pages.
        const page = event.deltaMode === WheelEvent.DOM_DELTA_PAGE;
        const line = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE_HEIGHT : 1;
        const scaleX = page ? this.canvas.clientWidth : line;
        const scaleY = page ? this.canvas.clientHeight : line;
        // A sideways scroll moves through time; an up or down scroll (or a trackpad pinch, which arrives with Control held) zooms.
        const intent: WheelIntent =
            !event.ctrlKey && Math.abs(event.deltaX) > Math.abs(event.deltaY)
                ? { kind: 'pan', point, dx: -event.deltaX * scaleX }
                : { kind: 'zoom', point, factor: Math.exp(-event.deltaY * scaleY * WHEEL_ZOOM_RATE), pinch: event.ctrlKey };
        if (this.handlers.wheel(intent)) event.preventDefault();
    }

    private onKeyDown(event: KeyboardEvent): void {
        if (event.isComposing || typing(event.target)) return;
        if (this.handlers.rawKey?.({ key: event.key, modifiers: modifiersOf(event) })) {
            event.preventDefault();
            return;
        }
        // Shortcuts with Control, Alt or Command belong to the browser and the page.
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        const intent = keyIntent(event.key, event.shiftKey);
        if (!intent) return;
        this.glideState = null;
        if (this.handlers.key(intent)) event.preventDefault();
    }

    private cancelHold(): void {
        if (this.holdTimer === null) return;
        clearTimeout(this.holdTimer);
        this.holdTimer = null;
    }
}
