import type { LiveResult, PreparedStory } from '@tapeplot/core';
import { BLIND_WORDS, formatDuration } from '@tapeplot/core/internal';
import { AXIS_FONT_FAMILY, STORY_CHROME, STORY_FONT_FAMILY, type CardBox, type ChartTheme, type StoryFrame } from '@tapeplot/web';
import { STORY_LAYOUT_SIZES, storyHeaderText, storyPreviewText } from '@tapeplot/web/internal';
import { Fragment, useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { ValueChip } from './chrome';
import { usePaneBoxes } from './hooks';
import type { StoryLayout } from './storyPlayback';

/** The full layout's height without companions. */
const FULL_HEIGHT = 720;

/** The player's outer box in a layout: its size, padding and colors, with `companions` the height their region adds. */
export function playerRoot(layout: StoryLayout, theme: ChartTheme, style: CSSProperties | undefined, companions: number): CSSProperties {
    const sizes = layout === 'full' ? null : STORY_LAYOUT_SIZES[layout];
    return {
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        gap: layout === 'preview' ? 20 : 12,
        padding: STORY_CHROME.padding[layout],
        background: theme.bg,
        color: theme.text,
        fontFamily: STORY_FONT_FAMILY,
        position: 'relative',
        outline: 'none',
        // Its caption and header change height from chapter to chapter; the page must not scroll to keep up with them.
        overflowAnchor: 'none',
        ...(sizes ? { width: sizes.width, height: sizes.height } : { width: '100%', height: FULL_HEIGHT + companions }),
        ...style
    };
}

/** Uppercase section label styled with `STORY_CHROME.label`. */
export function Label({ children, color, style }: { children: ReactNode; color: string; style?: CSSProperties }): ReactNode {
    const type = STORY_CHROME.label;
    return (
        <span
            style={{
                fontSize: type.size,
                lineHeight: `${type.line}px`,
                fontWeight: type.weight,
                letterSpacing: type.tracking,
                textTransform: 'uppercase',
                color: color,
                ...style
            }}
        >
            {children}
        </span>
    );
}

export const dataText = (color: string): CSSProperties => ({
    fontFamily: AXIS_FONT_FAMILY,
    fontSize: STORY_CHROME.data.size,
    lineHeight: `${STORY_CHROME.data.line}px`,
    color: color,
    fontVariantNumeric: 'tabular-nums'
});

/**
 * A line of items with a dot between them, which wraps only between items: each item stays whole on one line, and one
 * too long for the line (a long strategy name, say) is cut with an ellipsis rather than broken.
 */
export function Items({ items, label }: { items: readonly string[]; label: boolean }): ReactNode {
    return items.map((item, i) => (
        <Fragment key={i}>
            {i > 0 && ' · '}
            <span
                style={{
                    display: 'inline-block',
                    maxWidth: '100%',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    verticalAlign: 'bottom'
                }}
                // A name cut short is still there in full for the pointer.
                {...(label ? { 'data-tapeplot-name-part': '', title: item } : { 'data-tapeplot-fact': '' })}
            >
                {item}
            </span>
        </Fragment>
    ));
}

function resultAriaLabel(blind: boolean, result: LiveResult, headlineText: string): string {
    if (blind) return BLIND_WORDS.hiddenResult;
    if (result.state === 'flat') return 'Result: flat, no position';
    return `Result ${headlineText}${result.state === 'closed' ? ', final' : ', so far'}`;
}

export function StoryHeader(props: {
    prepared: PreparedStory;
    result: LiveResult;
    theme: ChartTheme;
    layout: StoryLayout;
    illustrative: boolean;
    /** Whether the story plays blind and the viewer has not called yet: nothing of the trade shows. */
    blind: boolean;
    /** The viewer's call and how the trade went (`storyCallText`), after a blind replay's call; else null. */
    callText: string | null;
    /**
     * What indexed prices are measured from (`PreparedStory.priceBasis`), said once after the name, with the id the
     * player's region is described by; null for real prices.
     */
    basis: { text: string; id: string } | null;
}): ReactNode {
    const { prepared, result, theme, layout, illustrative, blind, callText, basis } = props;
    const { name, headline, facts } = storyHeaderText({
        prepared,
        result,
        theme,
        illustrative,
        blind,
        basis: basis === null ? null : basis.text
    });
    const type = layout === 'embedded' ? STORY_CHROME.resultEmbedded : STORY_CHROME.result;
    const facted = (
        <span style={{ ...dataText(theme.muted), textAlign: 'right', marginLeft: 'auto', maxWidth: '100%' }} data-tapeplot-facts="">
            <Items items={facts} label={false} />
        </span>
    );
    return (
        <header
            style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'flex-end',
                justifyContent: 'space-between',
                columnGap: 24,
                rowGap: 6
            }}
        >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, maxWidth: '100%' }}>
                <Label color={theme.muted}>
                    <Items items={name} label />
                    {basis && (
                        <>
                            {' · '}
                            <span id={basis.id} style={{ whiteSpace: 'nowrap' }} data-tapeplot-price-basis="">
                                {basis.text}
                            </span>
                        </>
                    )}
                </Label>
                <span
                    aria-label={resultAriaLabel(blind, result, headline.text)}
                    style={{
                        fontSize: type.size,
                        lineHeight: `${type.line}px`,
                        fontWeight: type.weight,
                        letterSpacing: type.tracking,
                        color: headline.color,
                        fontVariantNumeric: 'tabular-nums',
                        whiteSpace: 'nowrap'
                    }}
                    data-tapeplot-result={blind ? 'hidden' : result.state}
                >
                    {headline.text}
                </span>
            </div>
            {callText === null ? (
                facted
            ) : (
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-end',
                        gap: 4,
                        marginLeft: 'auto',
                        maxWidth: '100%'
                    }}
                >
                    <span style={{ ...dataText(theme.text), textAlign: 'right' }} data-tapeplot-call="">
                        {callText}
                    </span>
                    {facted}
                </div>
            )}
        </header>
    );
}

export function Caption(props: { number: number; title: string; caption: string; theme: ChartTheme }): ReactNode {
    const { number, title, caption, theme } = props;
    return (
        <div
            style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 12,
                minHeight: STORY_CHROME.captionTitle.line + STORY_CHROME.captionText.line
            }}
        >
            <Badge number={number} theme={theme} />
            <p style={{ margin: 0, minWidth: 0 }}>
                <span
                    style={{
                        display: 'block',
                        fontSize: STORY_CHROME.captionTitle.size,
                        lineHeight: `${STORY_CHROME.captionTitle.line}px`,
                        fontWeight: STORY_CHROME.captionTitle.weight,
                        letterSpacing: STORY_CHROME.captionTitle.tracking,
                        color: theme.text
                    }}
                >
                    {title}
                </span>
                <span
                    style={{
                        display: 'block',
                        fontSize: STORY_CHROME.captionText.size,
                        lineHeight: `${STORY_CHROME.captionText.line}px`,
                        fontWeight: STORY_CHROME.captionText.weight,
                        color: theme.label
                    }}
                >
                    {caption}
                </span>
            </p>
        </div>
    );
}

/** The chapter's number in a box of the accent, as the badge on the chart shows it. */
function Badge({ number, theme }: { number: number; theme: ChartTheme }): ReactNode {
    return (
        <span
            aria-hidden
            style={{
                flex: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: STORY_CHROME.badge,
                height: STORY_CHROME.badge,
                marginTop: 1,
                borderRadius: STORY_CHROME.radius,
                background: theme.accent,
                color: theme.onAccent,
                fontSize: STORY_CHROME.label.size,
                fontWeight: 700
            }}
        >
            {number}
        </span>
    );
}

/** What a blind player shows for a story that cannot be played blind (`storyDecision` is null): that, and nothing of the trade. */
export function BlindUnavailable(props: {
    prepared: PreparedStory;
    theme: ChartTheme;
    layout: StoryLayout;
    className: string | undefined;
    style: CSSProperties | undefined;
}): ReactNode {
    const { prepared, theme, layout, className, style } = props;
    const { instrument, interval } = prepared.story;
    return (
        <section
            className={className}
            style={{ ...playerRoot(layout, theme, style, 0), justifyContent: 'center', alignItems: 'center', textAlign: 'center' }}
            aria-label={`${instrument.label} trade replay`}
            aria-roledescription="trade replay"
            data-tapeplot-story={layout}
            data-tapeplot-blind="unavailable"
        >
            <Label color={theme.muted}>
                <Items items={[instrument.label, interval.label ?? formatDuration(interval.seconds)]} label />
            </Label>
            <p
                style={{
                    margin: 0,
                    maxWidth: 520,
                    fontSize: STORY_CHROME.captionText.size,
                    lineHeight: `${STORY_CHROME.captionText.line}px`
                }}
            >
                {BLIND_WORDS.unavailable}
            </p>
        </section>
    );
}

export function PreviewFooter(props: { prepared: PreparedStory; theme: ChartTheme; attribution: ReactNode }): ReactNode {
    const { prepared, theme, attribution } = props;
    const { fills, summary } = storyPreviewText(prepared);
    return (
        <footer style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 24 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                <span style={dataText(theme.text)}>{fills}</span>
                {summary !== null && (
                    <span
                        style={{
                            fontSize: STORY_CHROME.captionText.size,
                            lineHeight: `${STORY_CHROME.captionText.line}px`,
                            color: theme.label,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis'
                        }}
                    >
                        {summary}
                    </span>
                )}
            </div>
            {attribution !== undefined && <div style={{ flex: 'none', color: theme.muted }}>{attribution}</div>}
        </footer>
    );
}

/**
 * Each of the story's lower panes' title chip at its top-left corner, as a lower pane's title is in every chart: its
 * title, and its first series' value at the cursor in that series' color. Reports where the chips are (`onBoxes`, from
 * the main pane's top-left corner), for the story's labels and the card to keep off them.
 */
export function StoryPaneTitles({
    panes,
    onBoxes
}: {
    panes: StoryFrame['panes'];
    onBoxes: (boxes: readonly CardBox[]) => void;
}): ReactNode {
    const boxes = usePaneBoxes();
    const holders = useRef(new Map<string, HTMLDivElement>());
    const report = useRef(onBoxes);
    report.current = onBoxes;
    useLayoutEffect(() => {
        const found: CardBox[] = [];
        for (const holder of holders.current.values()) {
            const chip = holder.querySelector('[data-tapeplot-chip]');
            if (!chip) continue;
            const outer = holder.getBoundingClientRect();
            const inner = chip.getBoundingClientRect();
            if (inner.width === 0 || inner.height === 0) continue;
            // The holder stands at the pane's top-left corner, `offsetTop` below the main pane's.
            const left = inner.left - outer.left + holder.offsetLeft;
            const top = inner.top - outer.top + holder.offsetTop;
            found.push({ left, top, right: left + inner.width, bottom: top + inner.height });
        }
        report.current(found);
    });
    useEffect(() => () => report.current([]), []);
    if (!boxes) return null;
    const top = boxes[0]?.top ?? 0;
    return panes.map((pane) => {
        const box = boxes[pane.pane];
        if (!box) return null;
        return (
            <div
                key={pane.id}
                ref={(element) => {
                    if (element) holders.current.set(pane.id, element);
                    else holders.current.delete(pane.id);
                }}
                style={{
                    position: 'absolute',
                    left: 0,
                    top: box.top - top,
                    width: box.width,
                    height: box.height,
                    pointerEvents: 'none'
                }}
                data-tapeplot-story-pane={pane.id}
            >
                <ValueChip variant="title" label={pane.title} value={pane.value} {...(pane.color === null ? {} : { color: pane.color })} />
            </div>
        );
    });
}
