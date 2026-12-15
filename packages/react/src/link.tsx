import type { Unsubscribe } from '@tapeplot/core';
import { linkCharts, type CanvasViewportHandle, type LinkChartsOptions } from '@tapeplot/web';
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { LinkContext } from './context';
import { atomically } from './util';

/**
 * The charts inside one `<LinkedCharts>`, linked with `linkCharts` while there are at least two. Each
 * change of membership undoes the link and makes it again, so a chart leaves the link before its viewport
 * is destroyed, as `linkCharts` requires.
 */
export class LinkGroup {
    /** The viewports in the order they joined; the first one's range is copied to the others. */
    private readonly members: CanvasViewportHandle[] = [];
    /** The provider's options while it is mounted; null otherwise, and nothing is linked. */
    private options: LinkChartsOptions | null = null;
    private unlink: (() => void) | null = null;

    add(viewport: CanvasViewportHandle): Unsubscribe {
        this.members.push(viewport);
        const leave = (): void => {
            const at = this.members.indexOf(viewport);
            if (at < 0) return;
            this.members.splice(at, 1);
            this.relink();
        };
        atomically(() => this.relink(), leave);
        return leave;
    }

    activate(options: LinkChartsOptions): void {
        this.options = options;
        this.relink();
    }

    deactivate(): void {
        this.options = null;
        this.relink();
    }

    private relink(): void {
        this.unlink?.();
        this.unlink = null;
        if (this.options && this.members.length >= 2) this.unlink = linkCharts(this.members, this.options);
    }
}

/** The props of `LinkedCharts`: what the charts inside it share (`LinkChartsOptions`), and the charts. */
export interface LinkedChartsProps extends LinkChartsOptions {
    children?: ReactNode;
}

/**
 * Links every `<Chart>` inside it, however deep: the time under the pointer on one is marked on the
 * others. With `visibleRange`, panning or zooming one moves the others too; that suits charts of one bar
 * interval. With `sharePriceAxisWidth`, every chart's price axis is as wide as the widest any of them needs,
 * so charts of one width that show the same range put each time at the same x. Charts may come and go; the
 * link follows, and a chart that leaves stops widening the others.
 */
export function LinkedCharts({ visibleRange = false, sharePriceAxisWidth = false, children }: LinkedChartsProps): ReactNode {
    const [group] = useState(() => new LinkGroup());
    useLayoutEffect(() => {
        group.activate({ visibleRange, sharePriceAxisWidth });
        return () => group.deactivate();
    }, [group, visibleRange, sharePriceAxisWidth]);
    return <LinkContext value={group}>{children}</LinkContext>;
}
