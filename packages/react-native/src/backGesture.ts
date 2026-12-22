import { useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { Platform, useWindowDimensions, type View as NativeView } from 'react-native';
import { TOUCH_TARGET } from './controls';

/**
 * How wide a strip at each side of an Android screen may belong to the system's back gesture, in points. A person sets how
 * wide it is, from 18 to 40 (30 as it comes), and React Native tells neither that nor whether gestures are on at all, so the
 * widest is kept clear.
 */
export const BACK_GESTURE_STRIP = 40;

/** What a ref of a `View` holds; some versions of React Native's types make it a class, others a function. */
export type ViewRef = ComponentRef<typeof NativeView>;

/** Where a control lies across its window, in points. */
interface Place {
    readonly left: number;
    readonly right: number;
    readonly window: number;
}

/** How far in from an end of a scrubber its touch area starts, and the middle of its thumb there. */
export interface ScrubberEnd {
    readonly clear: number;
    readonly thumb: number;
}

/** The end `distance` points from the window's edge, for a thumb `radius` points in radius. */
function endAt(distance: number, radius: number): ScrubberEnd {
    return {
        clear: Math.max(0, BACK_GESTURE_STRIP - distance),
        // A finger that means the thumb lands up to half a touch target beside it.
        thumb: Math.max(radius, BACK_GESTURE_STRIP + TOUCH_TARGET / 2 - distance)
    };
}

/**
 * The ends of a scrubber that keep its thumb's touch area out of the back gesture's strips: as far in as its place asks for,
 * so not at all where the screen around it already holds it clear. A place not known, or partly off the window as while its
 * screen slides in, is taken to be at the very edge.
 */
export function clearEnds(place: Place | null, radius: number): { readonly left: ScrubberEnd; readonly right: ScrubberEnd } {
    const known = place !== null && place.left >= 0 && place.right <= place.window;
    return { left: endAt(known ? place.left : 0, radius), right: endAt(known ? place.window - place.right : 0, radius) };
}

/**
 * The ends of the scrubber in `view`, whose thumb is `radius` points in radius. It is measured again after each render, as it
 * may move with what is around it and nothing tells. On iOS, where the system leaves such a drag to the app, it takes its whole width.
 */
export function useScrubberEnds(view: RefObject<ViewRef | null>, radius: number): ReturnType<typeof clearEnds> {
    const { width: window } = useWindowDimensions();
    const [place, setPlace] = useState<Place | null>(null);
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    useEffect(() => {
        if (Platform.OS !== 'android') return;
        view.current?.measureInWindow((left, _top, width) => {
            if (!mounted.current || width === 0) return;
            const right = left + width;
            setPlace((before) =>
                before?.left === left && before.right === right && before.window === window ? before : { left, right, window }
            );
        });
    });
    if (Platform.OS === 'android') return clearEnds(place, radius);
    const end = { clear: 0, thumb: radius };
    return { left: end, right: end };
}
