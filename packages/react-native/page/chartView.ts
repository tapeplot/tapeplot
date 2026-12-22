import {
    ChartEditor,
    type ChartAction,
    type ChartCommand,
    type ChartInteraction,
    type ChartViewState,
    type Study,
    type Unsubscribe
} from '@tapeplot/core';
import { placedPoints } from '@tapeplot/core/internal';
import { bindChart, createCanvasViewport, type CanvasViewportHandle, type ChartBinding } from '@tapeplot/web';
import { unpackBars, type BarBlock } from '../src/barBlock';
import {
    readStudyOutputs,
    type ChartPicture,
    type DrawingRequest,
    type PageLook,
    type PageRequests,
    type PictureOf
} from '../src/protocol';
import type { PageReports, PageView } from './chartPage';
import { DescriptionReports, Settled } from './reports';
import { pictureOf } from './pictures';

/** How long the view is still before the app is told of it, in milliseconds, and the longest it waits while it moves. */
const VIEW_REPORT = { quietMs: 150, maxWaitMs: 1000 };

/** An editable chart: a viewport drawn from a `ChartEditor`, which the app drives with chart commands. */
export class ChartView implements PageView {
    private readonly viewport: CanvasViewportHandle;
    private readonly editor: ChartEditor;
    private readonly binding: ChartBinding;
    private readonly reports: PageReports;
    private readonly descriptions: DescriptionReports;
    private readonly viewReport: Settled<ChartViewState>;
    private readonly stops: Unsubscribe[];
    private reportDue = false;
    private placed = 0;
    private destroyed = false;

    constructor(container: HTMLElement, reports: PageReports, look: PageLook, { settings, state }: PageRequests['openChart']['params']) {
        this.reports = reports;
        this.editor = new ChartEditor(
            state === null
                ? {}
                : {
                      layout: state.layout,
                      ...(state.view ? { view: state.view } : {}),
                      ...(state.drawings ? { drawings: state.drawings } : {})
                  }
        );
        this.viewport = createCanvasViewport({
            container,
            theme: look.theme,
            barIntervalSeconds: settings.barIntervalSeconds,
            timeZone: settings.timeZone,
            ...(settings.priceDecimals === null ? {} : { priceDecimals: settings.priceDecimals }),
            ...(settings.label === null ? {} : { label: settings.label }),
            access: { instrument: settings.instrument, interval: settings.interval },
            // A finger works the chart and the app's own view speaks for it, so its description offers no keys.
            behavior: { keyboard: false, ...settings.behavior }
        });
        try {
            this.binding = bindChart(this.viewport, this.editor, { theme: look.theme });
        } catch (error) {
            this.viewport.destroy();
            throw error;
        }
        this.descriptions = new DescriptionReports(
            () => this.viewport.description().text,
            (text) => reports.event('description', text)
        );
        this.descriptions.watch([this.viewport]);
        this.viewReport = new Settled(VIEW_REPORT, (view) => reports.event('view', view));
        const { drawings } = this.viewport;
        const changed = (): void => this.reportSoon();
        this.stops = [
            this.editor.onChange(changed),
            this.editor.onStudyDataChange(({ index }) => {
                if (index === null) changed();
            }),
            this.editor.onViewChange((view) => this.viewReport.set(view)),
            drawings.onSelectionChange(changed),
            drawings.onToolChange(changed),
            drawings.onSwitchesChange(changed),
            drawings.onViewChange(() => this.placedChanged()),
            drawings.onTextEditRequest((request) => reports.event('textEdit', request ? { text: request.text } : null))
        ];
        this.reportSoon();
    }

    setBars(block: BarBlock): null {
        const bars = unpackBars(block);
        this.viewport.setBars(bars);
        this.editor.clearStudyData();
        this.reportSoon();
        return null;
    }

    updateBars(block: BarBlock): null {
        for (const bar of unpackBars(block)) this.viewport.updateBar(bar);
        return null;
    }

    setBehavior(changes: Readonly<Record<string, unknown>>): null {
        this.viewport.setBehavior(changes);
        return null;
    }

    dispatch(command: unknown): null {
        // The editor checks a command as `parseChartCommand` does, whatever it is given.
        this.editor.dispatch(command as ChartCommand | Exclude<ChartAction, ChartInteraction> | ChartInteraction);
        return null;
    }

    setStudyData(study: unknown, outputs: PageRequests['setStudyData']['params']['outputs']): boolean {
        return this.editor.setStudyData(study as Study | string, readStudyOutputs(outputs));
    }

    setStudyValue({ id, index, values }: PageRequests['setStudyValue']['params']): boolean {
        return this.editor.setStudyValue(
            id,
            index,
            Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value ?? Number.NaN]))
        );
    }

    drawing(request: DrawingRequest): null {
        const { drawings } = this.viewport;
        switch (request.action) {
            case 'removeSelection':
                drawings.removeSelection();
                break;
            case 'duplicateSelection':
                drawings.duplicateSelection();
                break;
            case 'editText':
                if (drawings.selection === null) throw new Error('No drawing is selected to edit the text of');
                drawings.editText(drawings.selection);
                break;
            case 'finishPolyline':
                drawings.finishPolyline();
                break;
            case 'commitText':
                drawings.commitText(request.text);
                break;
            case 'cancelText':
                drawings.cancelText();
                break;
            case 'setSwitches':
                drawings.setSwitches(request.switches);
        }
        return null;
    }

    setLook(look: PageLook): void {
        this.binding.setTheme(look.theme);
    }

    redraw(): void {
        this.viewport.measurePriceAxis();
    }

    /** A chart has nothing that runs on its own, so nothing stops while the app is away. */
    setActive(): void {}

    async picture(of: PictureOf): Promise<ChartPicture> {
        if (of !== 'screen') throw new Error(`Only a replay has a "${of}" picture; a chart has "screen"`);
        return pictureOf(this.viewport.captureFrame(), this.viewport.description().text);
    }

    destroy(): void {
        this.destroyed = true;
        for (const stop of this.stops) stop();
        this.viewReport.stop();
        this.descriptions.stop();
        this.binding.release();
        this.viewport.destroy();
    }

    /** A point placed changes no document, and every move of the pointer changes the view, so only another count is reported. */
    private placedChanged(): void {
        const placed = placedPoints(this.viewport.drawings.state.gesture);
        if (placed === this.placed) return;
        this.placed = placed;
        this.reportSoon();
    }

    /** Reports the chart once what is happening now has finished: one command may change several of the things reported. */
    private reportSoon(): void {
        if (this.reportDue) return;
        this.reportDue = true;
        queueMicrotask(() => {
            this.reportDue = false;
            if (this.destroyed) return;
            const { drawings } = this.viewport;
            const { layout, drawings: document } = this.editor;
            this.reports.event('chart', {
                state: { version: 1, layout, drawings: document },
                canUndo: this.editor.canUndo,
                canRedo: this.editor.canRedo,
                tool: drawings.tool,
                placed: this.placed,
                selection: drawings.selection,
                switches: drawings.switches,
                pendingStudies: this.editor.pendingStudies.map((study) => study.id)
            });
        });
    }
}
