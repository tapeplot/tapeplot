import { sameBox } from '@tapeplot/core/internal';
import {
    decisionCardFits,
    decisionCardPlacement,
    STORY_CARD,
    STORY_CHROME,
    STORY_FONT_FAMILY,
    type CanvasViewportHandle,
    type CardBox,
    type ChartTheme,
    type StoryFrame
} from '@tapeplot/web';
import { storyCardAvoid, VISUALLY_HIDDEN } from '@tapeplot/web/internal';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode } from 'react';
import { useStackPoint, useViewport } from './hooks';
import { Label } from './storyChromeParts';

const FLOAT = STORY_CARD.float;
const DOCK = STORY_CARD.dock;

/** A card's text at a size and line height of `STORY_CARD`. */
const sized = ([size, line]: readonly [number, number]): CSSProperties => ({ fontSize: size, lineHeight: `${line}px` });

/** How the chapter's decision card shows: floating over the chart at a box from the main pane's top-left corner, or docked under it. */
export type CardShown = { kind: 'float'; box: CardBox } | { kind: 'dock' };

export const sameShown = (a: CardShown | null, b: CardShown | null): boolean =>
    a === b || (a !== null && b !== null && (a.kind === 'dock' ? b.kind === 'dock' : b.kind === 'float' && sameBox(a.box, b.box)));

interface UndockedRoom {
    stage: number;
    width: number;
    room: number;
}

interface CardPlacementInput {
    viewport: CanvasViewportHandle | null;
    card: NonNullable<StoryFrame['card']>;
    point: ReturnType<typeof useStackPoint>;
    chips: readonly CardBox[];
    height: number;
    stage: number;
    docked: { chart: number; dock: number } | null;
    undocked: MutableRefObject<UndockedRoom | null>;
}

interface PlacedCard {
    shown: CardShown;
    left: number;
    top: number;
    side: string;
}

function resolveUndockedRoom(
    paneWidth: number,
    paneHeight: number,
    stage: number,
    docked: { chart: number; dock: number } | null,
    undocked: MutableRefObject<UndockedRoom | null>
): number {
    if (docked === null) {
        undocked.current = { stage, width: paneWidth, room: paneHeight };
        return paneHeight;
    }
    const kept = undocked.current;
    if (kept && kept.stage === stage && kept.width === paneWidth) return kept.room;
    // The dock takes its height from every pane alike.
    const room = docked.chart > 0 ? (paneHeight * (docked.chart + docked.dock)) / docked.chart : paneHeight;
    undocked.current = { stage, width: paneWidth, room };
    return room;
}

function computeCardPlacement(input: CardPlacementInput): PlacedCard | null {
    const { viewport, card, point, chips, height, stage, docked, undocked } = input;
    const pane = viewport?.paneSizes()[0];
    if (!point || !pane || !viewport) return null;
    const width = STORY_CHROME.cardWidth;
    const paneHeight = card.pane === 0 ? pane.height : point.stackHeight;
    const room = resolveUndockedRoom(pane.width, paneHeight, stage, docked, undocked);
    const margin = STORY_CARD.margin;
    const fits = decisionCardFits({
        width,
        height,
        paneWidth: pane.width,
        paneHeight: room,
        maxShare: STORY_CHROME.cardMaxShare,
        margin
    });
    if (!fits) return { shown: { kind: 'dock' }, left: 0, top: 0, side: 'docked' };
    const found = storyCardAvoid(viewport, card, point, chips);
    if (found === null) return null;
    // Only what lies in the height the card may take: a lower pane's chip or label is no reason to move a card above it.
    const within = (entry: CardBox): boolean => entry.bottom > 0 && entry.top < paneHeight;
    const placement = decisionCardPlacement({
        x: point.x,
        y: point.y,
        width,
        height,
        paneWidth: pane.width,
        paneHeight,
        avoid: found.avoid.filter(within),
        keepOff: found.keepOff.filter(within),
        protect: found.protect.filter(within),
        margin
    });
    const { left, top } = placement;
    return { shown: { kind: 'float', box: { left, top, right: left + width, bottom: top + height } }, left, top, side: placement.side };
}

function floatingCardStyle(placed: PlacedCard | null, visible: boolean, rule: boolean, theme: ChartTheme): CSSProperties {
    return {
        position: 'absolute',
        left: visible && placed ? placed.left : 0,
        top: visible && placed ? placed.top : 0,
        width: STORY_CHROME.cardWidth,
        boxSizing: 'border-box',
        padding: FLOAT.padding,
        borderRadius: STORY_CHROME.radius,
        background: theme.panel,
        border: `1px solid ${rule ? theme.accent : theme.chipLine}`,
        fontFamily: STORY_FONT_FAMILY,
        pointerEvents: 'none',
        ...(visible ? {} : { visibility: 'hidden' })
    };
}

/**
 * The chapter's decision card, beside the bar and value its evidence is anchored at, off the chapter's bars, the
 * frame's lit marks and labels in every pane (`StoryFrame.card.clear`) and the lower panes' title chips where there is
 * room; covering the least of them where there is none. Anchored in the price pane it stays inside that pane; anchored
 * in a lower pane it may use the height of every pane, from the price pane's top to the last pane's bottom.
 *
 * It floats over the chart only when it fits inside it and takes at most `STORY_CHROME.cardMaxShare` of the pane's area;
 * else it is docked under the chart (`DockedCard`) and drawn here only, unseen, to be measured. While it is docked the
 * chart is shorter by the dock, so the card is judged against the pane's height before it docked, kept for as long as
 * the stage (`stage`, the height of the chart with the dock) keeps its height: the dock never decides itself away.
 * Should the stage change while docked, the pane's height without the dock is told from `docked`, the chart's height
 * and the room the dock takes.
 */
export function DecisionCard(props: {
    frame: StoryFrame;
    theme: ChartTheme;
    chips: readonly CardBox[];
    stage: number;
    docked: { chart: number; dock: number } | null;
    onShown: (shown: CardShown | null) => void;
}): ReactNode {
    const { frame, theme, chips, stage, docked, onShown } = props;
    const card = frame.card!;
    const viewport = useViewport();
    const point = useStackPoint(card.pane, card.index, card.price);
    const box = useRef<HTMLDivElement>(null);
    const [height, setHeight] = useState(120);
    useLayoutEffect(() => {
        const measured = box.current?.offsetHeight ?? 0;
        if (measured > 0 && measured !== height) setHeight(measured);
    });
    const report = useRef(onShown);
    report.current = onShown;
    const undocked = useRef<UndockedRoom | null>(null);
    const placed = computeCardPlacement({ viewport, card, point, chips, height, stage, docked, undocked });
    const next = placed ? placed.shown : null;
    useLayoutEffect(() => report.current(next));
    useEffect(() => () => report.current(null), []);
    const { evidence } = card;
    const rule = evidence.role === 'rule';
    const visible = placed !== null && placed.shown.kind === 'float' && docked === null;
    const accessibility = visible ? { role: 'note' as const, 'aria-label': `Decision: ${evidence.label}` } : { 'aria-hidden': true };
    return (
        <div
            ref={box}
            {...accessibility}
            style={floatingCardStyle(placed, visible, rule, theme)}
            data-tapeplot-card={visible ? placed.side : 'measure'}
        >
            <Label color={rule ? theme.accent : theme.muted} style={sized(FLOAT.kind)}>
                {rule ? 'Rule' : 'Context'}
            </Label>
            <div style={{ ...sized(FLOAT.label), fontWeight: 700, color: theme.text, marginTop: FLOAT.gap }}>{evidence.label}</div>
            {evidence.detail && <div style={{ ...sized(FLOAT.detail), color: theme.label, marginTop: FLOAT.gap }}>{evidence.detail}</div>}
            {evidence.lines && (
                <ul style={{ listStyle: 'none', margin: `${FLOAT.linesGap}px 0 0`, padding: 0, ...sized(FLOAT.lines), color: theme.label }}>
                    {evidence.lines.map((line, i) => (
                        <li key={i} style={{ marginTop: i === 0 ? 0 : FLOAT.lineGap }}>
                            {line}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

/**
 * A decision card docked between the chart and the caption, where it does not fit over the chart: its kind and label on
 * one line, then its detail and its lines while the dock stays within `maxHeight`, the detail first. What does not fit
 * is still read out: it stays in the note, hidden from sight only.
 */
export function DockedCard(props: {
    frame: StoryFrame;
    theme: ChartTheme;
    maxHeight: number;
    onHeight: (height: number) => void;
}): ReactNode {
    const { frame, theme, maxHeight, onHeight } = props;
    const dock = useRef<HTMLDivElement>(null);
    const report = useRef(onHeight);
    report.current = onHeight;
    useLayoutEffect(() => report.current(dock.current?.offsetHeight ?? 0));
    useEffect(() => () => report.current(0), []);
    const { evidence } = frame.card!;
    const rule = evidence.role === 'rule';
    const measure = useRef<HTMLDivElement>(null);
    const [fit, setFit] = useState({ detail: true, lines: true });
    useLayoutEffect(() => {
        const element = measure.current;
        if (!element) return;
        const part = (name: string): number => element.querySelector<HTMLElement>(`[data-part="${name}"]`)?.offsetHeight ?? 0;
        // The frame of the dock (its padding and border) and the header always show.
        let used = DOCK.paddingY * 2 + 2 + part('header');
        const detail = evidence.detail !== undefined && used + DOCK.gap + part('detail') <= maxHeight;
        if (detail) used += DOCK.gap + part('detail');
        const lines = detail && evidence.lines !== undefined && used + DOCK.gap + part('lines') <= maxHeight;
        setFit((previous) => (previous.detail === detail && previous.lines === lines ? previous : { detail, lines }));
    });
    const parts = (shown: { detail: boolean; lines: boolean } | null): ReactNode => (
        <>
            <div data-part="header" style={{ display: 'flex', alignItems: 'baseline', gap: DOCK.kindGap, minWidth: 0 }}>
                <Label color={rule ? theme.accent : theme.muted} style={{ ...sized(DOCK.kind), flex: 'none' }}>
                    {rule ? 'Rule' : 'Context'}
                </Label>
                <span style={{ ...sized(DOCK.label), fontWeight: 700, color: theme.text, minWidth: 0 }}>{evidence.label}</span>
            </div>
            {evidence.detail && (
                <div
                    data-part="detail"
                    style={{
                        ...sized(DOCK.detail),
                        color: theme.label,
                        ...(shown && !shown.detail ? VISUALLY_HIDDEN : { marginTop: DOCK.gap })
                    }}
                >
                    {evidence.detail}
                </div>
            )}
            {evidence.lines && (
                <ul
                    data-part="lines"
                    style={{
                        listStyle: 'none',
                        margin: `${DOCK.gap}px 0 0`,
                        padding: 0,
                        ...sized(DOCK.lines),
                        color: theme.label,
                        ...(shown && !shown.lines ? VISUALLY_HIDDEN : {})
                    }}
                >
                    {evidence.lines.map((line, i) => (
                        <li key={i}>{line}</li>
                    ))}
                </ul>
            )}
        </>
    );
    const frameStyle: CSSProperties = {
        boxSizing: 'border-box',
        padding: `${DOCK.paddingY}px ${DOCK.paddingX}px`,
        borderRadius: STORY_CHROME.radius,
        background: theme.panel,
        border: `1px solid ${rule ? theme.accent : theme.chipLine}`,
        fontFamily: STORY_FONT_FAMILY
    };
    return (
        <div ref={dock} style={{ position: 'relative', flex: 'none' }} data-tapeplot-card="docked">
            <div role="note" aria-label={`Decision: ${evidence.label}`} style={frameStyle}>
                {parts(fit)}
            </div>
            {/* Every part at full size, unseen, to tell what fits. */}
            <div
                ref={measure}
                aria-hidden
                style={{ ...frameStyle, position: 'absolute', left: 0, right: 0, top: 0, visibility: 'hidden', pointerEvents: 'none' }}
            >
                {parts(null)}
            </div>
        </div>
    );
}
