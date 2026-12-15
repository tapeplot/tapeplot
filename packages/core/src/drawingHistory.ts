import type { DrawingCommand } from './drawingCommands';

/**
 * Undo and redo of a drawings document, kept as commands: each step is the command that was applied and its inverse
 * (see `applyDrawingCommand`). Undo applies a step's inverse and redo its command again, so both give back exactly the
 * document they had. One gesture is one step: a whole drag, a placement, a text edit, a nudge. A new step clears what
 * could be redone. Selection, the armed tool and the switches are not part of history.
 */

/** How many steps can be undone; the oldest is forgotten past this. */
export const DRAWING_HISTORY_DEPTH = 100;

/** One step: the command applied and the command that undoes it. */
interface HistoryStep {
    command: DrawingCommand;
    inverse: DrawingCommand;
}

export class DrawingHistory {
    private readonly past: HistoryStep[] = [];
    private readonly future: HistoryStep[] = [];
    readonly depth: number;

    constructor(depth = DRAWING_HISTORY_DEPTH) {
        if (!(Number.isInteger(depth) && depth > 0)) throw new Error(`History depth must be a whole number above 0, got ${depth}`);
        this.depth = depth;
    }

    get canUndo(): boolean {
        return this.past.length > 0;
    }

    get canRedo(): boolean {
        return this.future.length > 0;
    }

    /** The step undo would take back; null when there is none. */
    get undoStep(): HistoryStep | null {
        return this.past[this.past.length - 1] ?? null;
    }

    /** The step redo would apply again; null when there is none. */
    get redoStep(): HistoryStep | null {
        return this.future[this.future.length - 1] ?? null;
    }

    /** Records a new step, clearing redo and forgetting the oldest step past the depth. */
    record(step: HistoryStep): void {
        this.past.push(step);
        if (this.past.length > this.depth) this.past.shift();
        this.future.length = 0;
    }

    /** Moves the latest step to redo, once its inverse has been applied. Throws when there is none. */
    undone(): HistoryStep {
        const step = this.past.pop();
        if (!step) throw new Error('There is nothing to undo');
        this.future.push(step);
        return step;
    }

    /** Moves the latest undone step back, once its command has been applied again. Throws when there is none. */
    redone(): HistoryStep {
        const step = this.future.pop();
        if (!step) throw new Error('There is nothing to redo');
        this.past.push(step);
        return step;
    }

    /** Forgets every step, as when a host loads another document. */
    clear(): void {
        this.past.length = 0;
        this.future.length = 0;
    }
}
