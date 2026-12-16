/**
 * Undo and redo, kept as steps that hold whatever it takes to go back and forth. One gesture is one step: a whole drag, a
 * placement, a text edit, a nudge. A new step clears what could be redone. Selection, the armed tool and the switches are
 * not part of history.
 */

/** How many steps can be undone; the oldest is forgotten past this. */
export const UNDO_DEPTH = 100;

export class UndoHistory<TStep> {
    private past: TStep[] = [];
    private future: TStep[] = [];
    readonly depth: number;

    constructor(depth = UNDO_DEPTH) {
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
    get undoStep(): TStep | null {
        return this.past[this.past.length - 1] ?? null;
    }

    /** The step redo would apply again; null when there is none. */
    get redoStep(): TStep | null {
        return this.future[this.future.length - 1] ?? null;
    }

    /** Records a new step, clearing redo and forgetting the oldest step past the depth. */
    record(step: TStep): void {
        this.past.push(step);
        if (this.past.length > this.depth) this.past.shift();
        this.future.length = 0;
    }

    /** Moves the latest step to redo, once it has been taken back. Throws when there is none. */
    undone(): TStep {
        const step = this.past.pop();
        if (!step) throw new Error('There is nothing to undo');
        this.future.push(step);
        return step;
    }

    /** Moves the latest undone step back, once it has been made again. Throws when there is none. */
    redone(): TStep {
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

    /** Every step that can be undone or redone. */
    *steps(): Iterable<TStep> {
        yield* this.past;
        yield* this.future;
    }

    /** Replaces every step by what `revise` makes of it, forgetting those it gives null for. */
    revise(revise: (step: TStep) => TStep | null): void {
        const revised = (steps: readonly TStep[]): TStep[] => steps.map(revise).filter((step) => step !== null);
        this.past = revised(this.past);
        this.future = revised(this.future);
    }
}
