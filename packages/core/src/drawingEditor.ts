import { applyDrawingCommand, type DrawingCommand } from './drawingCommands';
import {
    EMPTY_DRAWING_DOCUMENT,
    MAX_DRAWING_TEXT,
    isTextDrawing,
    parseDrawingDocument,
    type Drawing,
    type DrawingDocument,
    type DrawingTool
} from './drawingDocument';
import { newDrawingId } from './drawingIds';
import type { DrawingHit, PointerKind } from './drawingHitTest';
import {
    IDLE_STATE,
    drawingCursor,
    measureDrawing,
    placementDrawing,
    stepDrawings,
    type DrawingSpace,
    type InteractionEvent,
    type InteractionSettings,
    type InteractionState
} from './drawingInteraction';
import { UNDO_DEPTH, UndoHistory } from './undoHistory';
import type { Unsubscribe } from './types';

/** Options of a `DrawingEditor`: the document it starts with, who owns it, the undo depth and how ids are made. */
export interface DrawingEditorOptions {
    /** The document to start with; empty by default. */
    document?: DrawingDocument;
    /** Whether the host owns the document (see above). */
    controlled?: boolean;
    /** How many steps can be undone. */
    historyDepth?: number;
    /**
     * Makes the id of each new drawing. `newDrawingId` by default: ids no other editor, tab or device makes, and none
     * used before. A host or test that needs known ids passes its own; an id already in the document is asked for again.
     */
    newId?: () => string;
}

/**
 * What keeps the document and the undo history of a `DrawingEditor` that is part of something larger, as a `ChartEditor`
 * does for the drawings of its chart. See `DrawingEditor.setOwner`.
 */
export interface DrawingOwner {
    /** The document now. */
    readonly document: DrawingDocument;
    readonly canUndo: boolean;
    readonly canRedo: boolean;
    /** Applies a command to the document as one step of history, or throws. */
    apply(command: DrawingCommand): void;
    undo(): void;
    redo(): void;
    /** Calls back after the document, or what can be undone, has changed. */
    onChange(listener: () => void): Unsubscribe;
}

/** One step of an editor's own history: the command applied and the command that undoes it exactly. */
interface HistoryStep {
    readonly command: DrawingCommand;
    readonly inverse: DrawingCommand;
}

/** What one event did, for the web layer. */
export interface DrawingEventResult {
    /** Whether the drawings took the event, so the chart must not act on it. */
    handled: boolean;
}

/** The switches a person sets. Hiding all drawings is a view switch, not part of the document. */
export interface DrawingSwitches {
    keepDrawing: boolean;
    magnet: boolean;
    hideAll: boolean;
}

/** How many ids the editor asks its generator for before taking it for one that cannot give a new id. */
const MAX_ID_ATTEMPTS = 100;

type Listener<T> = (value: T) => void;

class Listeners<T> {
    private readonly set = new Set<Listener<T>>();

    add(listener: Listener<T>): Unsubscribe {
        this.set.add(listener);
        return () => {
            this.set.delete(listener);
        };
    }

    emit(value: T): void {
        for (const listener of [...this.set]) listener(value);
    }
}

/**
 * The drawings of one chart: the document, its undo history, the selection, the armed tool, the switches, and the state
 * of the pointer and keys, with a listener for each. It holds no pixels and no DOM: the web layer hands it each event
 * with the pane's coordinates and draws what `shownDrawings` gives. A host without React or a DOM (an agent, a test, a
 * mobile host) can drive it with commands alone.
 *
 * Uncontrolled, the editor owns the document: a change is applied, recorded in history and announced. Controlled, the
 * host owns it: a change is proposed to the document listeners and takes effect when the host passes that same document
 * object back to `setDocument`. Any other document the host passes is taken as a new document and clears history.
 *
 * Owned (see `setOwner`), something larger keeps the document and the history, and every change and undo goes to it.
 */
export class DrawingEditor {
    private current: DrawingDocument;
    private controlled: boolean;
    /** Counts the changes to anything drawn, so a renderer can tell a frame's drawings are as they were. */
    private changes = 0;
    /** Documents proposed to a controlled host and not yet passed back, oldest first. */
    private pending: DrawingDocument[] = [];
    private readonly history: UndoHistory<HistoryStep>;
    /** What keeps the document and history in place of this editor, and how to stop listening to it. */
    private owner: { readonly keeper: DrawingOwner; readonly release: Unsubscribe } | null = null;
    private interaction: InteractionState = IDLE_STATE;
    private settings: InteractionSettings = { keepDrawing: false, magnet: false, shortcuts: null };
    private hidden = false;
    private readonly makeId: () => string;
    /** The document's drawings with a drag's draft in place of its drawing; rebuilt when either changes. */
    private shownBase: readonly Drawing[] | null = null;
    private readonly shown: Drawing[] = [];
    private readonly documentListeners = new Listeners<DrawingDocument>();
    private readonly selectionListeners = new Listeners<string | null>();
    private readonly toolListeners = new Listeners<DrawingTool | null>();
    private readonly switchListeners = new Listeners<DrawingSwitches>();
    private readonly editingListeners = new Listeners<string | null>();
    private readonly viewListeners = new Listeners<void>();

    constructor(options: DrawingEditorOptions = {}) {
        this.current = options.document === undefined ? EMPTY_DRAWING_DOCUMENT : checked(options.document);
        this.controlled = options.controlled ?? false;
        this.history = new UndoHistory(options.historyDepth ?? UNDO_DEPTH);
        this.makeId = options.newId ?? newDrawingId;
    }

    /** Whether the host owns the document. */
    get isControlled(): boolean {
        return this.controlled;
    }

    /**
     * Makes the host the document's owner, or the editor. Proposals not yet passed back are forgotten; the document
     * and history stay.
     */
    setControlled(controlled: boolean): void {
        this.assertNotOwned();
        this.controlled = controlled;
        this.pending = [];
    }

    /** Whether something larger keeps the document and the history (see `setOwner`). */
    get isOwned(): boolean {
        return this.owner !== null;
    }

    /**
     * Hands the document and the history to an owner, whose document replaces this editor's; null takes them back, with the
     * document as it is and nothing to undo. While there is an owner, `apply`, `undo` and `redo` go to it, and its document
     * is the one drawn. Throws for an editor whose document a host already controls, or that has another owner.
     */
    setOwner(owner: DrawingOwner | null): void {
        if (owner && this.owner) throw new Error('These drawings already have an owner; take it away with setOwner(null) first');
        if (owner && this.controlled)
            throw new Error('These drawings are controlled by a host that passes their document, so they cannot have an owner');
        this.owner?.release();
        // A draft, selection or text edit belongs to the old owner, even if the new one reuses its ids.
        if ((owner || this.owner) && this.interaction !== IDLE_STATE) this.setInteraction(IDLE_STATE);
        this.history.clear();
        this.pending = [];
        this.owner = owner && { keeper: owner, release: owner.onChange(() => this.followOwner(owner)) };
        if (owner) this.followOwner(owner);
        else this.viewListeners.emit();
    }

    /** A number that changes whenever anything drawn may have changed: the document, the selection, a gesture, a switch. */
    get revision(): number {
        return this.changes;
    }

    /** The document as it is drawn: a controlled host's latest, or the editor's own. */
    get document(): DrawingDocument {
        return this.current;
    }

    /**
     * The document the next command will change. This is `document` unless a controlled host has proposals pending,
     * in which case it is the newest proposal. Check ids and positions against it when acting on a list that still
     * shows the host's last accepted document.
     */
    get commandDocument(): DrawingDocument {
        return this.pending[this.pending.length - 1] ?? this.current;
    }

    /**
     * Sets the document. Throws a `DrawingDocumentError` for one that does not parse. Controlled, passing back a proposed
     * document accepts it; any other replaces the document and clears history, as uncontrolled any document does. Throws
     * while the drawings have an owner, which is where their document is set.
     */
    setDocument(document: DrawingDocument): void {
        this.assertNotOwned();
        if (document === this.current) return;
        const proposed = this.pending.indexOf(document);
        if (proposed >= 0) {
            this.pending.splice(0, proposed + 1);
        } else {
            checked(document);
            this.pending = [];
            this.history.clear();
        }
        this.current = document;
        this.documentChanged();
    }

    /** Applies a command (see `applyDrawingCommand`) as one step of history. Throws for a command that does not apply. */
    apply(command: DrawingCommand): void {
        if (this.owner) {
            this.owner.keeper.apply(command);
            return;
        }
        const { document, inverse } = applyDrawingCommand(this.commandDocument, command);
        this.history.record({ command, inverse });
        this.commit(document);
    }

    get canUndo(): boolean {
        return (this.owner?.keeper ?? this.history).canUndo;
    }

    get canRedo(): boolean {
        return (this.owner?.keeper ?? this.history).canRedo;
    }

    /** Takes back the latest step. Throws when there is none. */
    undo(): void {
        if (this.owner) {
            this.owner.keeper.undo();
            return;
        }
        const step = this.history.undoStep;
        if (!step) throw new Error('There is nothing to undo');
        const { document } = applyDrawingCommand(this.commandDocument, step.inverse);
        this.history.undone();
        this.commit(document);
    }

    /** Applies the latest undone step again. Throws when there is none. */
    redo(): void {
        if (this.owner) {
            this.owner.keeper.redo();
            return;
        }
        const step = this.history.redoStep;
        if (!step) throw new Error('There is nothing to redo');
        const { document } = applyDrawingCommand(this.commandDocument, step.command);
        this.history.redone();
        this.commit(document);
    }

    /** Removes every drawing as one step, which undo puts back. Does nothing to an empty document. */
    removeAll(): void {
        if (this.commandDocument.drawings.length > 0) this.apply({ type: 'replaceAll', drawings: [] });
    }

    get selection(): string | null {
        return this.interaction.selection;
    }

    /** The selected drawing, or null. */
    get selectedDrawing(): Drawing | null {
        return this.find(this.interaction.selection);
    }

    /** Selects a drawing by id, or nothing. Throws for an id no drawing has. */
    select(id: string | null): void {
        this.step({ type: 'select', id }, null, noHit);
    }

    get tool(): DrawingTool | null {
        return this.interaction.tool;
    }

    /** Arms a tool, or the pointer with null. */
    arm(tool: DrawingTool | null): void {
        this.step({ type: 'arm', tool }, null, noHit);
    }

    get switches(): DrawingSwitches {
        return { keepDrawing: this.settings.keepDrawing, magnet: this.settings.magnet, hideAll: this.hidden };
    }

    /** Changes some of the switches. Hiding all drawings clears the selection. */
    setSwitches(changes: Partial<DrawingSwitches>): void {
        const before = this.switches;
        const next = { ...before, ...changes };
        if (next.keepDrawing === before.keepDrawing && next.magnet === before.magnet && next.hideAll === before.hideAll) return;
        this.settings = { ...this.settings, keepDrawing: next.keepDrawing, magnet: next.magnet };
        this.hidden = next.hideAll;
        this.switchListeners.emit(this.switches);
        if (this.hidden) {
            const { gesture } = this.interaction;
            this.setInteraction({
                ...this.interaction,
                selection: null,
                hot: null,
                editing: null,
                gesture: gesture.kind === 'pressed' || gesture.kind === 'dragging' ? { kind: 'held' } : gesture
            });
        }
        this.invalidate();
    }

    /** Single-letter keys that arm tools, lower case, with `pointer` to disarm; null (the default) for none. */
    setShortcuts(shortcuts: Readonly<Record<string, DrawingTool | 'pointer'>> | null): void {
        if (shortcuts) {
            for (const key of Object.keys(shortcuts)) {
                if (key.length !== 1 || key !== key.toLowerCase())
                    throw new Error(`A drawing shortcut is one lower-case character, got "${key}"`);
            }
        }
        this.settings = { ...this.settings, shortcuts };
        // Nothing drawn changes, but controls that show the keys do.
        this.viewListeners.emit();
    }

    get shortcuts(): Readonly<Record<string, DrawingTool | 'pointer'>> | null {
        return this.settings.shortcuts;
    }

    /** The interaction state: gesture, what is hot, what is selected. */
    get state(): InteractionState {
        return this.interaction;
    }

    /** The callout or text note whose text is being edited, or null. */
    get editing(): string | null {
        return this.interaction.editing;
    }

    /** Starts editing a callout's or a text note's text. Throws for an id that is neither. */
    editText(id: string): void {
        const drawing = this.find(id);
        if (!drawing || !isTextDrawing(drawing)) throw new Error(`"${id}" is not a callout or a text note in the document`);
        this.setInteraction({ ...this.interaction, selection: id, editing: id });
    }

    /**
     * Ends editing with new text, as one step of history. Text that is blank or unchanged changes nothing; text longer
     * than a drawing holds is cut to it.
     */
    commitText(text: string): void {
        const id = this.interaction.editing;
        if (id === null) throw new Error('No text is being edited');
        this.setInteraction({ ...this.interaction, editing: null });
        const drawing = this.find(id);
        if (!drawing || !isTextDrawing(drawing)) return;
        const next = text.slice(0, MAX_DRAWING_TEXT);
        if (next.trim() === '' || next === drawing.options.text) return;
        this.apply({ type: 'update', id, changes: { options: { text: next } } });
    }

    /** Ends editing and keeps the text as it was. */
    cancelText(): void {
        if (this.interaction.editing !== null) this.setInteraction({ ...this.interaction, editing: null });
    }

    /**
     * Hands an event to the drawings with the pane's coordinates (null while it has no slots) and the hit test of the last
     * frame, applies what it does, and says whether the drawings took it.
     */
    handle(
        event: InteractionEvent,
        space: DrawingSpace | null,
        hit: (x: number, y: number, pointer: PointerKind) => DrawingHit | null
    ): DrawingEventResult {
        return this.step(event, space, this.hidden ? noHit : hit);
    }

    /** The cursor the pointer should show, or null to leave it to the chart. */
    get cursor(): string | null {
        return drawingCursor(this.interaction, this.current);
    }

    /**
     * The drawings in this pane, in drawing order, including a drag's draft, a placement in progress or a quick measure.
     * With null, returns all panes without previews. The next call reuses the returned array.
     */
    shownDrawings(space: DrawingSpace | null): readonly Drawing[] {
        if (!this.shownBase) {
            const { gesture } = this.interaction;
            const draft = gesture.kind === 'dragging' ? gesture.draft : null;
            this.shownBase = this.hidden
                ? []
                : draft
                  ? this.current.drawings.map((drawing) => (drawing.id === draft.id ? draft : drawing))
                  : this.current.drawings;
        }
        const shown = this.shown;
        shown.length = 0;
        for (const drawing of this.shownBase) {
            if (!space || drawing.pane === (space.pane ?? 'price')) shown.push(drawing);
        }
        if (space) {
            const preview = placementDrawing(this.interaction, space);
            if (preview) shown.push(preview);
            const measure = measureDrawing(this.interaction, space);
            if (measure) shown.push(measure);
        }
        return shown;
    }

    /** Called with each new document: uncontrolled, after a change; controlled, with the change proposed. */
    onDocumentChange(listener: (document: DrawingDocument) => void): Unsubscribe {
        return this.documentListeners.add(listener);
    }

    onSelectionChange(listener: (id: string | null) => void): Unsubscribe {
        return this.selectionListeners.add(listener);
    }

    onToolChange(listener: (tool: DrawingTool | null) => void): Unsubscribe {
        return this.toolListeners.add(listener);
    }

    onSwitchesChange(listener: (switches: DrawingSwitches) => void): Unsubscribe {
        return this.switchListeners.add(listener);
    }

    onEditingChange(listener: (id: string | null) => void): Unsubscribe {
        return this.editingListeners.add(listener);
    }

    /** Called whenever anything drawn may have changed, to ask for a frame. */
    onViewChange(listener: () => void): Unsubscribe {
        return this.viewListeners.add(listener);
    }

    /** A new drawing's id, from the editor's generator (`DrawingEditorOptions.newId`), that no drawing in the document has. */
    newId(): string {
        const taken = new Set(this.commandDocument.drawings.map((drawing) => drawing.id));
        for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt++) {
            const id = this.makeId();
            if (!taken.has(id)) return id;
        }
        throw new Error(`The drawing id generator gave only ids the document already has, ${MAX_ID_ATTEMPTS} times`);
    }

    private find(id: string | null): Drawing | null {
        if (id === null) return null;
        return this.current.drawings.find((drawing) => drawing.id === id) ?? null;
    }

    private step(
        event: InteractionEvent,
        space: DrawingSpace | null,
        hit: (x: number, y: number, pointer: PointerKind) => DrawingHit | null
    ): DrawingEventResult {
        const outcome = stepDrawings(this.interaction, event, {
            // Commands are worked out from the latest document, so two changes before a controlled host answers both count.
            document: this.commandDocument,
            space,
            hit,
            settings: this.settings,
            canUndo: this.canUndo,
            canRedo: this.canRedo,
            newId: () => this.newId()
        });
        this.setInteraction(outcome.state);
        if (outcome.command) this.apply(outcome.command);
        if (outcome.history === 'undo') this.undo();
        if (outcome.history === 'redo') this.redo();
        return { handled: outcome.handled };
    }

    private assertNotOwned(): void {
        if (this.owner) throw new Error('These drawings have an owner, such as a ChartEditor, which keeps their document; set it there');
    }

    /** Draws the owner's document, and tells the controls what can be undone now. */
    private followOwner(owner: DrawingOwner): void {
        const { document } = owner;
        if (document === this.current) {
            this.viewListeners.emit();
            return;
        }
        this.current = document;
        this.documentChanged();
        this.documentListeners.emit(document);
    }

    private commit(document: DrawingDocument): void {
        if (this.controlled) {
            this.pending.push(document);
            this.documentListeners.emit(document);
            return;
        }
        this.current = document;
        this.documentChanged();
        this.documentListeners.emit(document);
    }

    /** Clears what refers to removed or hidden drawings, and redraws. */
    private documentChanged(): void {
        const state = this.interaction;
        const has = (id: string | null): boolean => this.find(id)?.hidden === false;
        const { gesture } = state;
        const active = gesture.kind === 'dragging' || gesture.kind === 'pressed';
        const target = active ? this.find(gesture.id) : null;
        const lost =
            active && (!target || target.hidden || target.locked || (gesture.kind === 'dragging' && gesture.original.pane !== target.pane));
        const next: InteractionState = {
            ...state,
            selection: has(state.selection) ? state.selection : null,
            editing: has(state.editing) ? state.editing : null,
            hot: state.hot && has(state.hot.id) ? state.hot : null,
            gesture: lost ? { kind: 'held' } : gesture
        };
        const changed =
            next.selection !== state.selection ||
            next.editing !== state.editing ||
            next.hot !== state.hot ||
            next.gesture !== state.gesture;
        if (changed) this.setInteraction(next);
        this.invalidate();
    }

    private setInteraction(next: InteractionState): void {
        const before = this.interaction;
        if (next === before) return;
        this.interaction = next;
        if (next.gesture !== before.gesture) this.shownBase = null;
        if (next.selection !== before.selection) this.selectionListeners.emit(next.selection);
        if (next.tool !== before.tool) this.toolListeners.emit(next.tool);
        if (next.editing !== before.editing) this.editingListeners.emit(next.editing);
        this.changes++;
        this.viewListeners.emit();
    }

    private invalidate(): void {
        this.shownBase = null;
        this.changes++;
        this.viewListeners.emit();
    }
}

const noHit = (): DrawingHit | null => null;

function checked(document: DrawingDocument): DrawingDocument {
    parseDrawingDocument(document);
    return document;
}
