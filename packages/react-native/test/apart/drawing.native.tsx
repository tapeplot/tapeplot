import { afterEach, expect, test } from 'bun:test';
import { act, type ReactNode } from 'react';
import { DRAWING_TOOLS, DRAWING_TOOL_NAMES, MAX_DRAWING_TEXT } from '@tapeplot/core/internal';
import type { Drawing, DrawingTool } from '@tapeplot/core';
import { everyTool } from '../../../core/test/drawingFixtures';
import { DrawingToolbar } from '../../src/drawingControls';
import type { ChartReport } from '../../src/protocol';
import { pictureUri, sharePicture } from '../../src/sharePicture';
import { TapeplotCanvas } from '../../src/tapeplotCanvas';
import { useTapeplotSession } from '../../src/useSession';
import { layoutOf } from '../fixtures';
import { loadPage, mount } from './mount';
import { all, control, device, one, press } from './nativeStandIn';

const report: ChartReport = {
    state: { version: 1, layout: layoutOf() },
    canUndo: false,
    canRedo: false,
    tool: null,
    placed: 0,
    selection: null,
    switches: { keepDrawing: false, magnet: false, hideAll: false },
    pendingStudies: []
};

let open: () => Promise<void>;

/** The report with one drawing, which is selected. */
const selecting = (drawing: Drawing): ChartReport => ({
    ...report,
    state: { ...report.state, drawings: { version: 1, drawings: [drawing] } },
    selection: drawing.id
});
const drawingOf = (tool: DrawingTool): Drawing => everyTool().find((drawing) => drawing.tool === tool)!;
const labels = (): unknown[] => all('Pressable').map((props) => props['accessibilityLabel']);

function Screen({ tools }: { tools?: readonly DrawingTool[] }): ReactNode {
    const session = useTapeplotSession();
    open = () => act(() => session.openChart({ barIntervalSeconds: 60, timeZone: 'UTC', bars: [] }));
    return (
        <>
            <TapeplotCanvas session={session} />
            <DrawingToolbar session={session} {...(tools ? { tools } : {})} />
        </>
    );
}

afterEach(() => {
    device.os = 'ios';
    device.shared.length = 0;
});

test('the sheet arms a tool and turns the switches, and the row works on what is selected', async () => {
    const screen = await mount(<Screen tools={['trendLine', 'callout']} />);
    const page = await loadPage();
    expect(control('Draw')['disabled']).toBe(true);
    await open();
    await act(async () => page.event('chart', report));
    await press('Draw');
    expect(labels()).toEqual(expect.arrayContaining(['Trend line', 'Callout', 'Snap to bars', 'Keep drawing']));
    expect(labels()).not.toContain('Ray');
    await press('Snap to bars');
    expect(page.last('drawings').params).toEqual({ action: 'setSwitches', switches: { magnet: true } });
    await press('Trend line');
    expect(page.last('dispatch').params).toEqual({ command: { type: 'armTool', tool: 'trendLine' } });
    expect(all('Modal').filter((props) => props['visible'] === true)).toEqual([]);

    await act(async () => page.event('chart', { ...report, tool: 'trendLine' }));
    await press('Drawing: Trend line. Stop');
    expect(page.last('dispatch').params).toEqual({ command: { type: 'armTool', tool: null } });

    await act(async () => page.event('chart', { ...selecting(drawingOf('trendLine')), canUndo: true }));
    expect(control('Redo')['disabled']).toBe(true);
    for (const [label, asked] of [
        ['Undo', { command: { type: 'undo' } }],
        ['Copy', { action: 'duplicateSelection' }],
        ['Delete', { action: 'removeSelection' }]
    ] as const) {
        await press(label);
        expect(page.requests.at(-1)?.params).toEqual(asked as never);
    }
    await screen.unmount();
});

test('the sheet lists every tool, and each arms its own', async () => {
    const screen = await mount(<Screen />);
    const page = await loadPage();
    await open();
    await act(async () => page.event('chart', report));
    for (const tool of DRAWING_TOOLS) {
        await press('Draw');
        await press(DRAWING_TOOL_NAMES[tool]);
        expect(page.last('dispatch').params).toEqual({ command: { type: 'armTool', tool } });
    }
    await screen.unmount();
});

test('an armed tool says what to touch next, and a polyline is finished once it has two points', async () => {
    const screen = await mount(<Screen />);
    const page = await loadPage();
    await open();
    device.announced.length = 0;
    await act(async () => page.event('chart', { ...report, tool: 'polyline' }));
    expect(labels()).toEqual(['Drawing: Polyline. Stop', 'Undo']);
    await act(async () => page.event('chart', { ...report, tool: 'polyline', placed: 1 }));
    expect(control('Finish')['disabled']).toBe(true);
    await act(async () => page.event('chart', { ...report, tool: 'polyline', placed: 2 }));
    await press('Finish');
    expect(page.last('drawings').params).toEqual({ action: 'finishPolyline' });
    expect(device.announced).toEqual([
        'Drag to draw a polyline',
        'Tap the next point',
        'Tap the next point, or the last one again to finish'
    ]);
    await act(async () => page.event('chart', { ...report, tool: 'pitchfork', placed: 2 }));
    expect(labels()).not.toContain('Finish');
    await screen.unmount();
});

test("the style sheet has the options of the selected drawing's tool, as on the web", async () => {
    const screen = await mount(<Screen />);
    const page = await loadPage();
    await open();
    const LOOK = ['Pencil', 'Ink', 'Blue', 'Violet', 'Pink'];
    const LINES = ['Width 1', 'Width 2', 'Width 3', 'Width 4', 'Solid', 'Dashed', 'Dotted'];
    for (const [tool, options, chosen, changes] of [
        ['ellipse', [...LINES, 'Lock'], 'Dotted', { style: { dash: 'dotted' } }],
        ['textNote', ['Size: small', 'Size: medium', 'Size: large', 'Lock'], 'Size: large', { options: { size: 'large' } }],
        [
            'regressionChannel',
            [...LINES, '1 standard deviation', '2 standard deviations', '3 standard deviations', 'Extend left', 'Extend right', 'Lock'],
            '3 standard deviations',
            { options: { deviations: 3 } }
        ],
        ['pitchfork', [...LINES, 'Inner lines', 'Lock'], 'Lock', { locked: true }]
    ] as const) {
        const drawing = drawingOf(tool);
        await act(async () => page.event('chart', selecting(drawing)));
        await press('Style');
        const shown = labels();
        expect(shown.slice(shown.indexOf('Pencil'))).toEqual([...LOOK, ...options]);
        await press(chosen);
        expect(page.last('dispatch').params).toEqual({
            command: { type: 'drawings', command: { type: 'update', id: drawing.id, changes } }
        });
        await press('Done');
        expect(labels()).not.toContain('Pencil');
    }
    const extension = drawingOf('fibExtension');
    await act(async () => page.event('chart', selecting(extension)));
    await press('Style');
    expect(control('Level 1.618')['accessibilityState']).toEqual({ checked: true });
    await press('Level 1.618');
    const { command } = page.last('dispatch').params as {
        command: { command: { changes: { options: { levels: { ratio: number; visible: boolean }[] } } } };
    };
    expect(command.command.changes.options.levels.find(({ ratio }) => ratio === 1.618)).toMatchObject({ visible: false });
    // The drawing goes away under the sheet.
    await act(async () => page.event('chart', report));
    expect(labels()).not.toContain('Pencil');
    await screen.unmount();
});

test('only a drawing with text has it edited', async () => {
    const screen = await mount(<Screen />);
    const page = await loadPage();
    await open();
    await act(async () => page.event('chart', selecting(drawingOf('ellipse'))));
    expect(labels()).not.toContain('Edit text');
    await act(async () => page.event('chart', selecting(drawingOf('textNote'))));
    await press('Edit text');
    expect(page.last('drawings').params).toEqual({ action: 'editText' });
    await act(async () => page.event('textEdit', { text: 'Range' }));
    expect(one('TextInput')).toMatchObject({ accessibilityLabel: 'Text note text', maxLength: MAX_DRAWING_TEXT });
    await screen.unmount();
});

test("a callout's text is asked for, and kept or left", async () => {
    const screen = await mount(<Screen />);
    const page = await loadPage();
    await open();
    await act(async () => page.event('chart', report));
    for (const [label, asked] of [
        ['Done', { action: 'commitText', text: 'Lower high' }],
        ['Cancel', { action: 'cancelText' }]
    ] as const) {
        await act(async () => page.event('textEdit', { text: 'Note' }));
        expect(one('TextInput')['value']).toBe('Note');
        await act(async () => (one('TextInput')['onChangeText'] as (text: string) => void)('Lower high'));
        await press(label);
        expect(page.last('drawings').params).toEqual(asked);
        await act(async () => page.event('textEdit', null));
        expect(all('TextInput')).toEqual([]);
    }
    await screen.unmount();
});

test('a picture goes to the share sheet, and on Android only by way of the app', async () => {
    const picture = { base64: 'AAAA', width: 2, height: 1, description: 'A chart' };
    expect(pictureUri(picture)).toBe('data:image/png;base64,AAAA');
    await sharePicture(picture, { title: 'My trade' });
    expect(device.shared).toEqual([[{ url: 'data:image/png;base64,AAAA', title: 'My trade' }, { subject: 'My trade' }]]);
    device.os = 'android';
    await expect(sharePicture(picture)).rejects.toThrow('takes no picture on this platform');
    const given: unknown[] = [];
    await sharePicture(picture, { share: async (...all) => void given.push(all) });
    expect(given).toEqual([[picture, 'Chart']]);
});
