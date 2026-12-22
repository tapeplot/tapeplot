import type { PreparedCompanion, PriceFormat, UnixSeconds } from '@tapeplot/core';
import { CompanionChart, createCanvasViewport, type CanvasViewportHandle, type ChartTheme } from '@tapeplot/web';
import { STORY_COMPANIONS, STORY_TITLE_CHIP, companionArrangement, companionTitle, replayBehavior } from '@tapeplot/web/internal';

/** Where the companions go under a story's chart, and how tall each is. */
export interface CompanionPlaces {
    readonly arrangement: 'row' | 'column';
    readonly height: number;
}

/**
 * The least of a stacked companion and of the story's chart above a stack, in CSS pixels. A phone has less room than a page, and two
 * companions stay on a common one when the result above the chart takes more lines.
 */
const STACKED = { companion: 80, chart: 150 } as const;

/**
 * Where `count` companions go in an area they share with the story's chart: in the row of the web player's embedded layout
 * where that fits, else stacked under the chart, as tall as the room allows up to that layout's height; null with no room.
 */
export function companionPlaces(count: number, area: { width: number; height: number }): CompanionPlaces | null {
    if (count === 0) return null;
    const tallest = STORY_COMPANIONS.height.embedded;
    if (companionArrangement('embedded', count, area) === 'row') return { arrangement: 'row', height: tallest };
    const height = Math.min(tallest, Math.floor((area.height - STACKED.chart) / count) - STORY_COMPANIONS.gap);
    return height >= STACKED.companion ? { arrangement: 'column', height } : null;
}

/** An element that fills `box`, for a chart: a chart takes the size of the element it is in. */
export function filling(box: HTMLElement): HTMLElement {
    const element = document.createElement('div');
    Object.assign(element.style, { position: 'absolute', inset: '0' });
    box.append(element);
    return element;
}

/** What each companion of a region is made of. */
interface CompanionPart {
    readonly title: string;
    readonly box: HTMLElement;
    readonly chip: HTMLElement;
    readonly viewport: CanvasViewportHandle;
    readonly chart: CompanionChart;
}

export interface CompanionRegionOptions {
    /** What the region is put in, as its last child. */
    readonly parent: HTMLElement;
    readonly companions: readonly PreparedCompanion[];
    /** Each one's price format in their order, null for real prices: its own, or a blind replay's (`StoryDecision.companionFormats`). */
    readonly formats: readonly (PriceFormat | null)[];
    readonly timeZone: string;
    readonly theme: ChartTheme;
    /** Bar slots in view in each; the library's own number when null. */
    readonly bars: number | null;
}

/** A story's companions under its chart: small charts at the story's cursor time, each named by a chip. */
export class CompanionRegion {
    private readonly element = document.createElement('div');
    readonly parts: readonly CompanionPart[];

    constructor(options: CompanionRegionOptions, places: CompanionPlaces) {
        const { parent, companions, formats, timeZone, theme, bars } = options;
        const parts: CompanionPart[] = [];
        this.parts = parts;
        // On the page at its size before the charts are made: a chart reads its size then, and fits its bars to it.
        this.place(places, companions.length);
        parent.append(this.element);
        try {
            companions.forEach((companion, i) => {
                const { instrument, interval } = companion.companion;
                const title = companionTitle(companion);
                const box = document.createElement('div');
                Object.assign(box.style, { position: 'relative', flex: '1 1 0', minWidth: '0', minHeight: '0' });
                this.element.append(box);
                const chip = document.createElement('span');
                chip.textContent = title;
                const viewport = createCanvasViewport({
                    container: filling(box),
                    theme,
                    barIntervalSeconds: interval.seconds,
                    timeZone,
                    label: `${title} price chart, at the replay's time`,
                    behavior: { ...replayBehavior(companion.prices), keyboard: false },
                    priceDecimals: instrument.decimals ?? 2
                });
                const format = formats[i];
                if (format) viewport.setPriceScale(0, { format });
                const chart = new CompanionChart(viewport, companion, theme, bars === null ? {} : { bars });
                parts.push({ title, box, chip, viewport, chart });
                box.append(chip);
            });
        } catch (error) {
            this.destroy();
            throw error;
        }
        this.colorChips(theme);
    }

    place({ arrangement, height }: CompanionPlaces, count = this.parts.length): void {
        const { gap } = STORY_COMPANIONS;
        const stacked = arrangement === 'row' ? 1 : count;
        Object.assign(this.element.style, {
            display: 'flex',
            flexDirection: arrangement,
            gap: `${gap}px`,
            flex: 'none',
            height: `${stacked * height + (stacked - 1) * gap}px`
        });
    }

    /** Draws each at the story's cursor time; without `trade`, none of the trade's marks (`CompanionChart.show`). */
    show(cursorTime: UnixSeconds, trade: boolean): void {
        for (const { chart } of this.parts) chart.show(cursorTime, trade);
    }

    setTheme(theme: ChartTheme): void {
        for (const { chart } of this.parts) chart.setTheme(theme);
        this.colorChips(theme);
    }

    destroy(): void {
        for (const { chart, viewport } of this.parts) {
            chart.dispose();
            viewport.destroy();
        }
        this.element.remove();
    }

    private colorChips(theme: ChartTheme): void {
        const { height, paddingX, radius, insetTop, insetLeft, title } = STORY_TITLE_CHIP;
        for (const { chip } of this.parts)
            Object.assign(chip.style, {
                position: 'absolute',
                top: `${insetTop}px`,
                left: `${insetLeft}px`,
                maxWidth: `calc(100% - ${2 * insetLeft}px)`,
                boxSizing: 'border-box',
                padding: `0 ${paddingX}px`,
                borderRadius: `${radius}px`,
                background: theme.panel,
                color: theme.label,
                fontFamily: title.family,
                fontSize: `${title.size}px`,
                lineHeight: `${height}px`,
                fontWeight: String(title.weight),
                letterSpacing: title.tracking,
                textTransform: 'uppercase',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                pointerEvents: 'none'
            });
    }
}
