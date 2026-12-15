/**
 * One price axis width for a group of charts: the widest any of them needs. Each member's need is kept as it
 * reports it, and every member is given the widest as its floor whenever that changes, so the group never asks
 * a chart for a need it has not reported. A chart's need grows only between measures of its own data, and a
 * floor never lowers it, so a group whose members widen one another settles once the widest need stops growing:
 * there is no loop in which a narrower floor makes a chart need more and a wider one makes it need less.
 */
export class SharedAxisWidth<TMember> {
    private readonly needs = new Map<TMember, number>();
    private readonly give: (member: TMember, width: number | null) => void;
    private shared: number | null = null;

    /** @param give Sets a member's floor, or with null takes it away. */
    constructor(give: (member: TMember, width: number | null) => void) {
        this.give = give;
    }

    /** The width every member is given now; null while the group is empty. */
    get width(): number | null {
        return this.shared;
    }

    /** Takes a member's need, joining it to the group if it is new, and gives every member the widest need when that changed. */
    need(member: TMember, width: number): void {
        if (!(Number.isFinite(width) && width >= 0)) throw new Error(`A chart cannot need a price axis ${width} pixels wide`);
        const known = this.needs.get(member);
        if (known === width) return;
        this.needs.set(member, width);
        // A member that just joined has no floor yet, even when the widest need did not change.
        this.spread(known === undefined ? member : null);
    }

    /** Ends the group: every member's floor is taken away at once, so each goes back to the width it needs itself. */
    dissolve(): void {
        const members = [...this.needs.keys()];
        this.needs.clear();
        this.shared = null;
        for (const member of members) this.give(member, null);
    }

    /** Gives every member the widest need when it changed, and `joined` its floor whether or not it did. */
    private spread(joined: TMember | null): void {
        let widest: number | null = null;
        for (const width of this.needs.values()) widest = widest === null ? width : Math.max(widest, width);
        if (widest === this.shared) {
            if (joined !== null && widest !== null) this.give(joined, widest);
            return;
        }
        this.shared = widest;
        for (const member of this.needs.keys()) this.give(member, widest);
    }
}
