import { useCallback, useLayoutEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import type { ChartDrawings, ChartTheme } from '@tapeplot/web';
import { ControlsStyle, DRAWING_CHROME } from './drawingChrome';
import { sameContent } from './util';

/**
 * Where the selected drawing's controls go: `floating` beside the drawing, or `docked` along the chart's bottom edge,
 * with targets the size of a finger. This file decides between the two and holds what is docked in its place.
 */

/**
 * `floating` puts the selected drawing's toolbar by the drawing, `docked` along the bottom of the chart (the top if
 * the row would cover the selection and there is room above). `auto` docks
 * it where the primary pointer is a finger or the chart is narrower than `DRAWING_CHROME.dockedBelow`, and follows a
 * change of either.
 */
export type DrawingToolbarLayout = 'auto' | 'floating' | 'docked';

type Edge = 'top' | 'right' | 'bottom' | 'left';

/** What the controls need to know of the box they are in. */
interface ChartBox {
    /** Vertical limits for the dock, in chart coordinates after allowing for the device's safe area. */
    safeTop: number;
    safeBottom: number;
    /** Narrower than `DRAWING_CHROME.dockedBelow`. A box with no width is not laid out, and is not narrow. */
    narrow: boolean;
    /** How far each edge of the box is from the same edge of the window, in whole CSS pixels and at most `FAR`. */
    edges: Readonly<Record<Edge, number>>;
}

/** Farther from the window's edge than any safe area reaches, so a box there needs none and is not measured closer. */
const FAR = 100;
const UNMEASURED: ChartBox = { safeTop: 0, safeBottom: 0, narrow: false, edges: { top: FAR, right: FAR, bottom: FAR, left: FAR } };

// Let the browser resolve the same insets for hit clearance that it uses to lay out the controls.
const safeArea = {
    '--tapeplot-safe-top': 'env(safe-area-inset-top, 0px)',
    '--tapeplot-safe-bottom': 'env(safe-area-inset-bottom, 0px)'
} as CSSProperties;

function readBox(element: HTMLElement, probe: HTMLElement): ChartBox {
    const box = element.getBoundingClientRect();
    const distance = (pixels: number): number => Math.min(FAR, Math.round(Math.abs(pixels)));
    const top = distance(box.top);
    const bottom = distance(window.innerHeight - box.bottom);
    const css = window.getComputedStyle(probe);
    const inset = (edge: 'top' | 'bottom'): number => parseFloat(css.getPropertyValue(`--tapeplot-safe-${edge}`)) || 0;
    return {
        safeTop: Math.max(0, inset('top') - top),
        safeBottom: element.clientHeight - Math.max(0, inset('bottom') - bottom),
        narrow: element.clientWidth > 0 && element.clientWidth < DRAWING_CHROME.dockedBelow,
        edges: {
            top,
            right: distance(window.innerWidth - box.right),
            bottom,
            left: distance(box.left)
        }
    };
}

/**
 * Measures the parent of the element its ref is given to, the box the controls keep inside: before paint, and again
 * when the box changes size or moves in the window. A component re-renders only when what it reads changes.
 */
export function useChartBox(): [ref: (element: HTMLElement | null) => (() => void) | undefined, box: ChartBox] {
    const [box, setBox] = useState(UNMEASURED);
    const ref = useCallback((element: HTMLElement | null) => {
        if (!element) return undefined;
        const parent = element.parentElement;
        if (!parent) throw new Error('The drawing controls have no parent element to be placed in');
        const read = (): void => {
            const next = readBox(parent, element);
            setBox((previous) => (sameContent(previous, next) ? previous : next));
        };
        read();
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
        // Crossing the docking breakpoint mounts new controls during a resize delivery. Measure immediately
        // above, but start observing next frame so the same box isn't observed again inside that delivery.
        const start = observer ? window.requestAnimationFrame(() => observer.observe(parent)) : null;
        // Scrolling moves the box in the window, whichever element scrolls, so it is heard on its way down.
        const scrolled = { capture: true, passive: true };
        window.addEventListener('resize', read);
        window.addEventListener('scroll', read, scrolled);
        return () => {
            if (start !== null) window.cancelAnimationFrame(start);
            observer?.disconnect();
            window.removeEventListener('resize', read);
            window.removeEventListener('scroll', read, scrolled);
        };
    }, []);
    return [ref, box];
}

/** The element `useChartBox` measures from: it takes no room, no pointer and no reader's attention. */
export function BoxProbe({ measure }: { measure: (element: HTMLElement | null) => (() => void) | undefined }): ReactNode {
    return <div ref={measure} aria-hidden style={{ ...safeArea, position: 'absolute', width: 0, height: 0, pointerEvents: 'none' }} />;
}

const COARSE_POINTER = '(pointer: coarse)';
const nothing = (): void => undefined;

function watchPointer(listener: () => void): () => void {
    if (typeof matchMedia !== 'function') return nothing;
    const query = matchMedia(COARSE_POINTER);
    query.addEventListener('change', listener);
    return () => query.removeEventListener('change', listener);
}

const pointerIsCoarse = (): boolean => typeof matchMedia === 'function' && matchMedia(COARSE_POINTER).matches;

/** Whether the primary pointer is a finger, which the controls' buttons are larger for. */
export const useCoarsePointer = (): boolean => useSyncExternalStore(watchPointer, pointerIsCoarse, () => false);

/** Whether `layout` puts the controls along the chart's bottom edge, for a chart that is `narrow` and a pointer that is `coarse` or not. */
export const isDocked = (layout: DrawingToolbarLayout, narrow: boolean, coarse: boolean): boolean =>
    layout === 'auto' ? coarse || narrow : layout === 'docked';

/**
 * The part of the window's safe area (a phone's home indicator or notch) that lies over the box at one edge, as a CSS
 * length: all of it where the box reaches that edge of the window, less for each pixel it stops short, and none for a
 * box elsewhere on the page.
 */
export function safeInset(edge: Edge, distance: number): string {
    return distance >= FAR ? '0px' : `max(0px, env(safe-area-inset-${edge}, 0px) - ${distance}px)`;
}

/** The height of a docked row with its frame: what a rail at the chart's side leaves free for it. */
export const DOCKED_ROW_HEIGHT = DRAWING_CHROME.dockedButton + 2 * (DRAWING_CHROME.padding + 1);

/** Keep a low handle reachable. The rail and toolbar change ends together, only when the selection needs the space. */
export function useDockAtTop(drawings: ChartDrawings | null, { safeTop, safeBottom }: ChartBox): boolean {
    const [atTop, setAtTop] = useState(false);
    useLayoutEffect(() => {
        if (!drawings) return;
        const clearance = DOCKED_ROW_HEIGHT + 2 * DRAWING_CHROME.toolbarGap;
        // A document edit invalidates the selection's old bounds. Wait for the next drawn frame before
        // changing ends, so editing a color or locking a line cannot send the controls back and forth.
        const place = (): void => {
            const box = drawings.selectionBounds();
            setAtTop(
                drawings.editing === null && box !== null && box.top >= safeTop + clearance && box.top + box.height > safeBottom - clearance
            );
        };
        place();
        return drawings.onFramed(place);
    }, [drawings, safeTop, safeBottom]);
    return drawings !== null && atTop;
}

/** The height of the chart's time axis, which a docked row lies over. */
export const TIME_AXIS_HEIGHT = 26;

/**
 * The place along the chart's edge that the docked toolbar and the prompt share. It covers the chart without
 * taking its presses, so what is in it can grow up to the chart's top and no further. A row there covers the time axis,
 * and the margin beside and below it is cleared so that no cut-off piece of a time shows there.
 */
export function Dock({
    name,
    drawings,
    theme,
    nonce,
    className,
    style,
    children
}: {
    /** The controls' name in `data-tapeplot-controls`; absent while there is nothing to see in the dock. */
    name: string | undefined;
    /** A toolbar may move to the top to keep its selection clear. The prompt always stays at the bottom. */
    drawings?: ChartDrawings;
    theme: ChartTheme;
    nonce: string | undefined;
    className: string | undefined;
    style: CSSProperties | undefined;
    children: ReactNode;
}): ReactNode {
    const [measure, box] = useChartBox();
    const atTop = useDockAtTop(drawings ?? null, box);
    const inset = (edge: Edge): string => `calc(${DRAWING_CHROME.toolbarGap}px + ${safeInset(edge, box.edges[edge])})`;
    return (
        <div
            ref={measure}
            data-tapeplot-controls={name}
            data-tapeplot-dock=""
            className={className}
            style={{
                ...safeArea,
                position: 'absolute',
                top: inset('top'),
                right: inset('right'),
                bottom: inset('bottom'),
                left: inset('left'),
                display: 'flex',
                flexDirection: atTop ? 'column-reverse' : 'column',
                justifyContent: 'flex-end',
                gap: DRAWING_CHROME.groupGap,
                pointerEvents: 'none',
                isolation: 'isolate',
                ...style
            }}
        >
            <ControlsStyle nonce={nonce} />
            {name !== undefined && !atTop && (
                <div
                    aria-hidden
                    style={{
                        position: 'absolute',
                        right: `calc(-1 * ${inset('right')})`,
                        bottom: `calc(-1 * ${inset('bottom')})`,
                        left: `calc(-1 * ${inset('left')})`,
                        height: `max(${TIME_AXIS_HEIGHT}px, ${inset('bottom')})`,
                        zIndex: -1,
                        background: theme.bg
                    }}
                />
            )}
            {children}
        </div>
    );
}

/**
 * Gives the keyboard's focus to the chart that `control` lies over, for a control about to go from the page. A chart
 * that takes no keys (behavior `keyboard` off) cannot have the focus, and is left without it.
 */
export function focusChart(control: Element): void {
    for (let at = control.parentElement; at; at = at.parentElement) {
        const canvas = at.querySelector('canvas');
        if (!canvas) continue;
        if (canvas.tabIndex >= 0) canvas.focus({ preventScroll: true });
        return;
    }
}
