import { afterEach, expect, test } from 'bun:test';
import { act, type ReactNode } from 'react';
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
    selection: null,
    switches: { keepDrawing: false, magnet: false, hideAll: false },
    pendingStudies: []
};

let open: () => Promise<void>;

function Screen(): ReactNode {
    const session = useTapeplotSession();
    open = () => act(() => session.openChart({ barIntervalSeconds: 60, timeZone: 'UTC', bars: [] }));
    return (
        <>
            <TapeplotCanvas session={session} />
            <DrawingToolbar session={session} tools={['trendLine', 'callout']} />
        </>
    );
}

afterEach(() => {
    device.os = 'ios';
    device.shared.length = 0;
});

test('the sheet arms a tool and turns the switches, and the row works on what is selected', async () => {
    const screen = await mount(<Screen />);
    const page = await loadPage();
    expect(control('Draw')['disabled']).toBe(true);
    await open();
    await act(async () => page.event('chart', report));
    await press('Draw');
    expect(all('Pressable').map((props) => props['accessibilityLabel'])).toEqual(
        expect.arrayContaining(['Trend line', 'Callout', 'Snap to bars', 'Keep drawing'])
    );
    await press('Snap to bars');
    expect(page.last('drawings').params).toEqual({ action: 'setSwitches', switches: { magnet: true } });
    await press('Trend line');
    expect(page.last('dispatch').params).toEqual({ command: { type: 'armTool', tool: 'trendLine' } });
    expect(one('Modal')['visible']).toBe(false);

    await act(async () => page.event('chart', { ...report, tool: 'trendLine' }));
    await press('Drawing: Trend line. Stop');
    expect(page.last('dispatch').params).toEqual({ command: { type: 'armTool', tool: null } });

    await act(async () => page.event('chart', { ...report, canUndo: true, selection: 'line' }));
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
