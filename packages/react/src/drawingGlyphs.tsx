import type { DrawingTool } from '@tapeplot/core';
import type { ReactNode } from 'react';

/**
 * The drawing tools' glyphs: Tapeplot's own, drawn on a 16-pixel grid with 1.5-pixel strokes in the current text
 * color, so a button colors its glyph. Each is decorative: the button around it carries its name.
 */

export type DrawingGlyphName =
    | DrawingTool
    | 'pointer'
    | 'magnet'
    | 'keepDrawing'
    | 'hideAll'
    | 'removeAll'
    | 'lock'
    | 'unlock'
    | 'duplicate'
    | 'delete'
    | 'extendLeft'
    | 'extendRight'
    | 'measure'
    | 'levels'
    | 'text'
    | 'axisLabel'
    | 'midline'
    | 'logSpacing'
    | 'confirm'
    | 'cancel';

const dot = (cx: number, cy: number): ReactNode => <circle cx={cx} cy={cy} r={1.5} fill="currentColor" stroke="none" />;

const PATHS: Readonly<Record<DrawingGlyphName, ReactNode>> = {
    pointer: <path d="M4 2.5v10l2.75-2.5 1.75 4 1.75-.75-1.75-4H12z" strokeLinejoin="round" />,
    trendLine: (
        <>
            <path d="M3.5 12.5l9-9" />
            {dot(3.5, 12.5)}
            {dot(12.5, 3.5)}
        </>
    ),
    ray: (
        <>
            <path d="M3.5 12.5L14 2" />
            <path d="M10.5 2H14v3.5" />
            {dot(3.5, 12.5)}
        </>
    ),
    extendedLine: (
        <>
            <path d="M1.5 14.5l13-13" />
            {dot(5, 11)}
            {dot(11, 5)}
        </>
    ),
    horizontalLine: (
        <>
            <path d="M1.5 8h13" />
            {dot(8, 8)}
        </>
    ),
    horizontalRay: (
        <>
            <path d="M3 8h11M11.5 5.5L14 8l-2.5 2.5" />
            {dot(3, 8)}
        </>
    ),
    verticalLine: (
        <>
            <path d="M8 1.5v13" />
            {dot(8, 8)}
        </>
    ),
    arrow: (
        <>
            <path d="M3 13l6.5-6.5" />
            <path d="M13.5 2.5l-2 7-5-5z" fill="currentColor" strokeWidth={1} strokeLinejoin="round" />
        </>
    ),
    polyline: (
        <>
            <path d="M2.5 12.5L6 5.5l4 4 3.5-6" strokeLinejoin="round" />
            {dot(2.5, 12.5)}
            {dot(6, 5.5)}
            {dot(10, 9.5)}
            {dot(13.5, 3.5)}
        </>
    ),
    zone: <rect x={2.5} y={4.5} width={11} height={7} rx={0.5} />,
    ellipse: <ellipse cx={8} cy={8} rx={6} ry={4.25} />,
    parallelChannel: (
        <>
            <path d="M1.5 10.5l9-6" />
            <path d="M5.5 13.5l9-6" />
        </>
    ),
    regressionChannel: (
        <>
            <path d="M1.5 8l13-6" />
            <path d="M1.5 14l13-6" />
            {dot(4.5, 10)}
            {dot(8, 7)}
            {dot(11.5, 6.5)}
        </>
    ),
    pitchfork: <path d="M1.5 8h13M5.5 3v10M5.5 3h9M5.5 13h9" />,
    fibRetracement: <path d="M2 3h12M2 6.5h9M2 9.5h11M2 13h12" />,
    fibExtension: (
        <>
            <path d="M1.5 13.5l3-7 2.5 4" strokeLinejoin="round" />
            <path d="M9 10.5h5.5M9 7h5.5M9 2.5h5.5" />
        </>
    ),
    position: (
        <>
            <rect x={2.5} y={2.5} width={11} height={11} rx={0.5} />
            <path d="M2.5 9h11" />
        </>
    ),
    anchoredVwap: (
        <>
            <path d="M3.5 11.5c2-4 3.5 1 5.5-2.5s2.5-4 5-4" />
            {dot(3.5, 11.5)}
        </>
    ),
    ruler: <path d="M2 10.5l8.5-8.5 3.5 3.5L5.5 14zM5 9.5l1.25 1.25M7 7.5l1.25 1.25M9 5.5l1.25 1.25" strokeLinejoin="round" />,
    callout: <path d="M2.5 3.5h11v7h-6l-3 3v-3h-2z" strokeLinejoin="round" />,
    textNote: <path d="M3.5 5V3h9v2M8 3v10M6.25 13h3.5" />,
    magnet: <path d="M4 2.5v5.5a4 4 0 0 0 8 0V2.5M4 5.5h2.5M9.5 5.5H12M6.5 2.5v5.5a1.5 1.5 0 0 0 3 0V2.5" />,
    keepDrawing: (
        <>
            <path d="M3 13l1-3.5 6.5-6.5 2.5 2.5L6.5 12z" strokeLinejoin="round" />
            <path d="M9 4.5l2.5 2.5" />
        </>
    ),
    hideAll: (
        <>
            <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
            <path d="M2.5 13.5l11-11" />
        </>
    ),
    removeAll: <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.75 9h6.5l.75-9M6.75 7v4.5M9.25 7v4.5" strokeLinejoin="round" />,
    lock: (
        <>
            <rect x={3.5} y={7} width={9} height={6.5} rx={1} />
            <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
        </>
    ),
    unlock: (
        <>
            <rect x={3.5} y={7} width={9} height={6.5} rx={1} />
            <path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7" />
        </>
    ),
    duplicate: (
        <>
            <rect x={5.5} y={5.5} width={8} height={8} rx={1} />
            <path d="M10.5 3.5v-.5a.5.5 0 0 0-.5-.5H3a.5.5 0 0 0-.5.5v7a.5.5 0 0 0 .5.5h.5" />
        </>
    ),
    delete: <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.75 9h6.5l.75-9" strokeLinejoin="round" />,
    extendLeft: <path d="M14 8H2.5M5.5 5L2.5 8l3 3M14 5.5v5" />,
    extendRight: <path d="M2 8h11.5M10.5 5l3 3-3 3M2 5.5v5" />,
    measure: <path d="M2.5 13.5l11-11M9 2.5h4.5V7M2.5 9v4.5H7" />,
    levels: <path d="M2 3.5h12M2 8h12M2 12.5h12M4 2v3M7 6.5v3M10 11v3" />,
    text: <path d="M3 3.5h10M8 3.5v10M6 13.5h4" />,
    axisLabel: (
        <>
            <path d="M1.5 8h7" />
            <rect x={9} y={5} width={5.5} height={6} rx={1} />
        </>
    ),
    midline: <path d="M2 3.5h12M2 12.5h12M2 8h2M6 8h2M10 8h2M14 8h0" />,
    logSpacing: <path d="M2 2.5h12M2 6h12M2 8.5h12M2 10.5h12M2 12h12M2 13.25h12" />,
    confirm: <path d="M3 8.5l3 3 7-7" />,
    cancel: <path d="M4 4l8 8M12 4l-8 8" />
};

/** A glyph, 16 by 16 CSS pixels, hidden from assistive technology. */
export function DrawingGlyph({ name, size = 16 }: { name: DrawingGlyphName; size?: number }): ReactNode {
    return (
        <svg
            aria-hidden
            focusable={false}
            width={size}
            height={size}
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            style={{ display: 'block', flex: 'none' }}
        >
            {PATHS[name]}
        </svg>
    );
}
