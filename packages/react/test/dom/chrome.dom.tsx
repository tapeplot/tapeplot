import { describe, expect, test } from 'bun:test';
import { MINUS } from '@tapeplot/core/internal';
import { darkTheme, lightTheme, MIN_TEXT_CONTRAST } from '@tapeplot/web';
import { contrastRatio } from '@tapeplot/web/internal';
import { Chart, MainPane, Pane, readableColor, ReadoutTape, ValueChip } from '../../src/index';
import { baseProps, Boundary, boundaryMessage, fakeFactory, minuteBars, mount, only, outside } from './harness';

const bars = minuteBars(10);

/** The color of an element as the browser parsed it, as six-digit hex. */
function hexOf(css: string): string {
    const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(css);
    if (!match) return css.toUpperCase();
    return `#${match
        .slice(1)
        .map((channel) => Number(channel).toString(16).padStart(2, '0'))
        .join('')}`.toUpperCase();
}

describe('value chips', () => {
    test('a legend chip is an outline on the ground, with a dot, the label and the value in the series color', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane>
                    <ValueChip label="SMA 20" value="104.20" color="#5B9BF0" />
                </MainPane>
            </Chart>
        );
        const chip = view.container.querySelector<HTMLElement>('[data-tapeplot-chip="legend"]');
        if (!chip) throw new Error('No legend chip');
        expect(chip.textContent).toBe('SMA 20104.20');
        expect(chip.style.border).toContain('1px solid');
        expect(hexOf(chip.style.background)).toBe(darkTheme.bg);
        const [dot, label, value] = Array.from(chip.children) as HTMLElement[];
        expect(hexOf(dot!.style.background)).toBe('#5B9BF0');
        expect(hexOf(label!.style.color)).toBe(darkTheme.label);
        expect(hexOf(value!.style.color)).toBe('#5B9BF0');
        await view.unmount();
    });

    test("a pane title sits at the pane's corner on the panel color, its label in small capitals, with no dot", async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} theme={lightTheme} bars={bars} createViewport={factory.create}>
                <MainPane />
                <Pane weight={1}>
                    <ValueChip variant="title" label="RSI 14" value="61.2" color="#B08CF0" />
                </Pane>
            </Chart>
        );
        const chip = view.container.querySelector<HTMLElement>('[data-tapeplot-chip="title"]');
        if (!chip) throw new Error('No title chip');
        expect(chip.style.position).toBe('absolute');
        expect(hexOf(chip.style.background)).toBe(lightTheme.panel);
        expect(chip.children).toHaveLength(2);
        const [label, value] = Array.from(chip.children) as HTMLElement[];
        expect(label!.style.textTransform).toBe('uppercase');
        // The pale violet does not read on the light panel, so the value is in the theme's text color.
        expect(contrastRatio('#B08CF0', lightTheme.panel)).toBeLessThan(MIN_TEXT_CONTRAST);
        expect(hexOf(value!.style.color)).toBe(lightTheme.text);
        await view.unmount();
    });

    test('a color is kept for text only where it reads at 4.5:1', () => {
        expect(readableColor(darkTheme.pos, darkTheme.panel, darkTheme)).toBe(darkTheme.pos);
        expect(readableColor('#F4F4F4', lightTheme.bg, lightTheme)).toBe(lightTheme.text);
        expect(readableColor('rgba(0,0,0,0.5)', lightTheme.bg, lightTheme)).toBe(lightTheme.text);
    });

    test('a chip outside a chart says so', async () => {
        const view = await mount(
            <Boundary>
                <ValueChip label="SMA" />
            </Boundary>
        );
        expect(boundaryMessage(view.container)).toBe('<ValueChip> must be inside a <Chart>');
        await view.unmount();
    });
});

describe('the readout tape', () => {
    test('shows the bar under the pointer, its change, volume and series values, and the rest state when it leaves', async () => {
        const factory = fakeFactory();
        const sma = { label: 'SMA 3', color: '#5B9BF0', values: [null, null, 101, 102, 103, 104, 105, 106, 107, 108] };
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane>
                    <ReadoutTape bars={bars} series={[sma]} atRest={<span data-rest="">legend</span>} />
                </MainPane>
            </Chart>
        );
        const viewport = only(factory);
        const tape = (): HTMLElement | null => view.container.querySelector<HTMLElement>('[data-tapeplot-tape]');
        expect(tape()).toBeNull();
        expect(view.container.querySelector('[data-rest]')?.textContent).toBe('legend');
        // The fake spreads 10 bars over 1000 px, so bar i is centered at 100 i + 50.
        await outside(() => viewport.pointer({ pane: 0, x: 350, y: 10 }));
        const text = tape()?.textContent ?? '';
        expect(text).toContain('O 103.00');
        expect(text).toContain('H 104.00');
        expect(text).toContain('L 102.00');
        expect(text).toContain('C 103.00');
        // 102 to 103 is a rise of 0.98%.
        expect(text).toContain('+0.98%');
        expect(text).toContain('Vol 1.0K');
        expect(text).toContain('SMA 3 102.00');
        expect(view.container.querySelector('[data-rest]')).toBeNull();
        await outside(() => viewport.pointer(null));
        expect(tape()).toBeNull();
        await view.unmount();
    });

    test('a fall is written with a minus sign, the first bar has no change, and a missing series value is left out', async () => {
        const factory = fakeFactory();
        const falling = bars.map((bar, i) => ({ ...bar, close: 200 - i }));
        const view = await mount(
            <Chart {...baseProps} bars={falling} createViewport={factory.create}>
                <MainPane>
                    <ReadoutTape bars={falling} volume={false} series={[{ label: 'EMA', color: '#5B9BF0', values: [null] }]} />
                </MainPane>
            </Chart>
        );
        const viewport = only(factory);
        const tape = (): string => view.container.querySelector('[data-tapeplot-tape]')?.textContent ?? '';
        await outside(() => viewport.pointer({ pane: 0, x: 150, y: 10 }));
        expect(tape()).toContain(`${MINUS}0.50%`);
        expect(tape()).not.toContain('Vol');
        expect(tape()).not.toContain('EMA');
        await outside(() => viewport.pointer({ pane: 0, x: 50, y: 10 }));
        expect(tape()).not.toContain('%');
        await view.unmount();
    });

    test("starts with the host's lead, before the time, and only while it shows the bar", async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane>
                    <ReadoutTape bars={bars} lead={<b data-lead="">ACME 1m</b>} atRest={<span data-rest="">legend</span>} />
                </MainPane>
            </Chart>
        );
        const viewport = only(factory);
        expect(view.container.querySelector('[data-lead]')).toBeNull();
        await outside(() => viewport.pointer({ pane: 0, x: 350, y: 10 }));
        const tape = view.container.querySelector<HTMLElement>('[data-tapeplot-tape]');
        if (!tape) throw new Error('No tape');
        const [first, second] = Array.from(tape.children);
        expect(first?.querySelector('[data-lead]')?.textContent).toBe('ACME 1m');
        // The time follows the lead, with no separator between them.
        expect(second?.textContent).toMatch(/\d/);
        expect(second?.getAttribute('aria-hidden')).toBeNull();
        await view.unmount();
    });

    test('puts one separator before the series values even when the first series has none at the bar', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane>
                    <ReadoutTape
                        bars={bars}
                        volume={false}
                        series={[
                            { label: 'SMA 50', color: '#5B9BF0', values: [] },
                            { label: 'EMA 3', color: '#E8A33D', values: bars.map((bar) => bar.close) },
                            { label: 'EMA 5', color: '#B08CF0', values: bars.map((bar) => bar.close) }
                        ]}
                    />
                </MainPane>
            </Chart>
        );
        const viewport = only(factory);
        await outside(() => viewport.pointer({ pane: 0, x: 350, y: 10 }));
        const tape = view.container.querySelector<HTMLElement>('[data-tapeplot-tape]');
        if (!tape) throw new Error('No tape');
        const parts = Array.from(tape.children).map((part) => part.textContent);
        const ema = parts.indexOf('EMA 3 103.00');
        expect(ema).toBeGreaterThan(0);
        expect(parts[ema - 1]).toBe('·');
        expect(parts.filter((part) => part === '·')).toHaveLength(2);
        expect(parts.join(' ')).not.toContain('SMA 50');
        await view.unmount();
    });
});

describe("a pane title's width", () => {
    test('stays inside its pane, cutting a long label short and keeping the value whole', async () => {
        const factory = fakeFactory();
        const view = await mount(
            <Chart {...baseProps} bars={bars} createViewport={factory.create}>
                <MainPane />
                <Pane weight={1}>
                    <ValueChip variant="title" label="Relative performance against the benchmark index" value="61.2" />
                </Pane>
            </Chart>
        );
        const chip = view.container.querySelector<HTMLElement>('[data-tapeplot-chip="title"]');
        if (!chip) throw new Error('No title chip');
        expect(chip.style.maxWidth).toBe('calc(100% - 16px)');
        const [label, value] = Array.from(chip.children) as HTMLElement[];
        expect(label!.style.textOverflow).toBe('ellipsis');
        expect(label!.style.overflow).toBe('hidden');
        // `flex: none`, as the DOM writes it.
        expect(value!.style.flex).toBe('0 0 auto');
        await view.unmount();
    });
});
