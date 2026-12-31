import type { PriceScaleOptions, SeriesHandle, Unsubscribe } from '@tapeplot/core';
import {
    documentOrder,
    type ElementRef,
    type ItemAttachment,
    type ItemKind,
    type ItemPlace,
    type PaneItem,
    type PaneSettings,
    type Placed
} from './controllerModel';
import { atomically, sameContent } from './util';

/** One series, level or scene component's link to the chart. */
export class ItemController<TProps> implements PaneItem {
    readonly name: string;
    readonly unique: boolean;
    private readonly kind: ItemKind<TProps>;
    private readonly marker: ElementRef<Element> | null;
    private props: { value: TProps } | null = null;
    private attachment: ItemAttachment<TProps> | null = null;

    /**
     * @param marker An element the component renders, whose place on the page gives the item's place in
     *   its pane's drawing order; null for an item whose order does not matter.
     */
    constructor(name: string, kind: ItemKind<TProps>, marker: ElementRef<Element> | null, unique = false) {
        this.name = name;
        this.kind = kind;
        this.marker = marker;
        this.unique = unique;
    }

    get series(): SeriesHandle<unknown> | null {
        return this.attachment?.series ?? null;
    }

    element(): Element | null {
        return this.marker?.current ?? null;
    }

    /** Takes the latest props, applying what changed when the item is on a chart. */
    update(props: TProps): void {
        this.props = { value: props };
        this.attachment?.update(props);
    }

    attach(place: ItemPlace): void {
        if (this.attachment) throw new Error(`${this.name} is already on a chart`);
        if (!this.props) throw new Error(`${this.name} was put on a chart before it had props`);
        this.attachment = this.kind(place, this.props.value);
    }

    release(): void {
        const attachment = this.attachment;
        this.attachment = null;
        attachment?.release();
    }

    remove(): void {
        const attachment = this.attachment;
        if (!attachment) return;
        this.attachment = null;
        attachment.release();
        attachment.remove();
    }
}

/** One pane component's link to the chart. */
export class PaneController implements Placed {
    readonly main: boolean;
    /** The id of the editor's pane this is drawn over, for an `<EditorPane>`; null for a pane the component itself adds. */
    readonly id: string | null;
    /** Stable drawing identity for a component-owned lower pane. */
    readonly drawingId: string | undefined;
    private readonly box: ElementRef<HTMLElement>;
    private props: PaneSettings = {};
    private items: PaneItem[] = [];
    /** Where the pane is while it is on a viewport; null otherwise. */
    private place: ItemPlace | null = null;
    /** The host's values last applied to the viewport, so unchanged props are not applied again. */
    private applied: { weight: number | undefined; height: number | null | undefined; scale: Partial<PriceScaleOptions> | undefined } = {
        weight: undefined,
        height: undefined,
        scale: undefined
    };
    /** The pane's weight and fixed height as the host or the user last set them; tell which panes a separator drag changed. */
    knownWeight = 0;
    knownHeight: number | null = null;

    constructor(main: boolean, box: ElementRef<HTMLElement>, id: string | null = null, drawingId?: string) {
        this.main = main;
        this.box = box;
        this.id = id;
        this.drawingId = drawingId;
    }

    get name(): string {
        if (this.id !== null) return '<EditorPane>';
        return this.main ? '<MainPane>' : '<Pane>';
    }

    get settings(): PaneSettings {
        return this.props;
    }

    element(): Element | null {
        return this.box.current;
    }

    /** The weight a new pane is added with: its own, or 1 for a pane of fixed height, which then needs none. */
    newPaneWeight(): number {
        const { weight, height } = this.props;
        if (weight !== undefined) return weight;
        if (height !== undefined && height !== null) return 1;
        throw new Error('A <Pane> needs a weight, its height relative to the other panes, or a fixed height');
    }

    update(props: PaneSettings): void {
        this.props = props;
        this.applyProps();
    }

    register(item: PaneItem): Unsubscribe {
        if (item.unique && this.items.some((other) => other.name === item.name)) {
            throw new Error(`A pane holds one ${item.name}; this ${this.name} has two`);
        }
        this.items.push(item);
        const place = this.place;
        if (place) {
            atomically(
                () => {
                    item.attach(place);
                    this.syncSeriesOrder();
                },
                () => this.unregister(item)
            );
        }
        return () => this.unregister(item);
    }

    /**
     * Puts the pane's props and items on a viewport. The chart has already added the pane.
     * @param weight The pane's weight in the viewport now.
     * @param height The pane's fixed height in the viewport now.
     */
    attach(place: ItemPlace, weight: number, height: number | null): void {
        if (this.place) throw new Error(`${this.name} is already on a chart`);
        this.place = place;
        // A new pane was added with the host's weight; the main pane's weight is the viewport's own until the host sets one.
        this.applied = { weight: this.main ? undefined : weight, height: undefined, scale: undefined };
        this.knownWeight = weight;
        this.knownHeight = height;
        this.applyProps();
        for (const item of this.items) item.attach(place);
        this.syncSeriesOrder();
    }

    /** Leaves the viewport without touching it: it is being destroyed, or is about to remove this pane whole. */
    release(): void {
        this.place = null;
        for (const item of this.items) item.release();
    }

    /** Takes every item off a pane that stays on the chart. */
    clear(): void {
        if (!this.place) return;
        this.place = null;
        for (const item of this.items) item.remove();
    }

    /** Draws the pane's series in the order their components are on the page. */
    syncSeriesOrder(): void {
        const place = this.place;
        if (!place) return;
        const series = this.items.filter((item) => item.series !== null);
        const wanted = documentOrder(series);
        if (wanted.every((item, position) => item === series[position])) return;
        place.viewport.setSeriesOrder(place.pane(), wanted.map(seriesOf));
        this.items = [...this.items.filter((item) => item.series === null), ...wanted];
    }

    private unregister(item: PaneItem): void {
        const at = this.items.indexOf(item);
        if (at < 0) return;
        this.items.splice(at, 1);
        if (this.place) item.remove();
    }

    /**
     * Applies a weight or scale the host changed. Only a change counts, so a user's drag stands until the
     * host sets something new; and a new value the pane already has, such as the user's own change passed
     * back from `onScaleChange`, is not applied again.
     */
    private applyProps(): void {
        const place = this.place;
        if (!place) return;
        const { weight, height, scale } = this.props;
        const { applied } = this;
        if (weight !== undefined && weight !== applied.weight) {
            applied.weight = weight;
            if (weight !== this.knownWeight) place.viewport.setPaneWeight(place.pane(), weight);
            this.knownWeight = weight;
        }
        if (height !== undefined && height !== applied.height) {
            applied.height = height;
            if (height !== this.knownHeight) place.viewport.setPaneHeight(place.pane(), height);
            this.knownHeight = height;
        }
        if (scale !== undefined && !sameContent(scale, applied.scale)) {
            applied.scale = scale;
            const pane = place.pane();
            if (!includes(place.viewport.priceScaleOptions(pane), scale)) place.viewport.setPriceScale(pane, scale);
        }
    }
}

/** Whether every option `part` names has the same value in `whole`. */
function includes(whole: PriceScaleOptions, part: Partial<PriceScaleOptions>): boolean {
    return (Object.keys(part) as (keyof PriceScaleOptions)[]).every((key) => sameContent(whole[key], part[key]));
}

function seriesOf(item: PaneItem): SeriesHandle<unknown> {
    if (!item.series) throw new Error(`${item.name} is not on the chart`);
    return item.series;
}
