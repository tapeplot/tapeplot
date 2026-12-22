import { describe, expect, test } from 'bun:test';
import { DEFAULT_CHART_VIEW, drawingToolAllowed, indicatorPane } from '@tapeplot/core';
import { everyTool } from '../../core/test/drawingFixtures';
import { packBars } from '../src/barBlock';
import {
    readPageMessage,
    readRequest,
    readResult,
    writePageMessage,
    writeRequest,
    type ChartReport,
    type PageMessage,
    type PageRequests,
    type ReplayReport,
    type RequestType
} from '../src/protocol';
import { average, layoutOf, look, risingBars } from './fixtures';

const settings = {
    barIntervalSeconds: 300,
    timeZone: 'America/New_York',
    priceDecimals: null,
    label: null,
    instrument: 'DEMO',
    interval: null,
    behavior: { pinch: false }
};

/** One request of every type. */
const REQUESTS: { readonly [K in RequestType]: PageRequests[K]['params'][] } = {
    look: [look, { ...look, theme: { ...look.theme, crosshairLine: '#abcdef' }, textScale: 1.5 }],
    fonts: [{ faces: [{ family: 'Mono', weight: '400', data: 'AAAA' }] }],
    openChart: [
        { settings, state: null },
        { settings: { ...settings, priceDecimals: 4, label: 'A chart' }, state: { version: 1, layout: layoutOf(average) } }
    ],
    openStory: [
        {
            story: { version: 1 },
            time: null,
            speed: 1,
            playing: false,
            reducedMotion: false,
            blind: false,
            blindFallback: 'refuse',
            call: null,
            companionsShown: true,
            companionBars: null
        },
        {
            story: { version: 1 },
            time: 12.5,
            speed: 2,
            playing: true,
            reducedMotion: true,
            blind: true,
            blindFallback: 'play',
            call: 'pass',
            companionsShown: false,
            companionBars: 20
        }
    ],
    close: [{}],
    setBars: [{ bars: packBars(risingBars(3)) }],
    updateBars: [{ bars: packBars(risingBars(1)) }],
    setBehavior: [{ changes: { dragPan: false } }],
    setReducedMotion: [{ reduced: true }],
    setCompanionsShown: [{ shown: false }],
    dispatch: [{ command: { type: 'undo' } }],
    setStudyData: [
        { study: { id: 'a' }, outputs: { value: { values: [1, null] } } },
        { study: 'a', outputs: {} }
    ],
    setStudyValue: [{ id: 'a', index: 3, values: { value: 1, other: null } }],
    drawings: [
        { action: 'removeSelection' },
        { action: 'editText' },
        { action: 'finishPolyline' },
        { action: 'commitText', text: '' },
        { action: 'setSwitches', switches: { magnet: true } },
        { action: 'setSwitches', switches: {} }
    ],
    replay: [
        { action: 'play' },
        { action: 'seek', time: 10 },
        { action: 'step', direction: -1 },
        { action: 'setSpeed', speed: 0.5 },
        { action: 'call', call: 'short' },
        { action: 'replayBlind' }
    ],
    picture: [{ of: 'screen' }, { of: 'portrait' }],
    setActive: [{ active: false }]
};

describe('requests', () => {
    for (const [type, all] of Object.entries(REQUESTS) as [RequestType, PageRequests[RequestType]['params'][]][])
        test(`${type} is read as it was written`, () => {
            for (const params of all) expect(readRequest(writeRequest(4, type, params))).toEqual({ id: 4, type, params } as never);
        });

    test.each<[string, unknown, number | null, string]>([
        ['no object', [], null, 'request must be an object'],
        ['no id', { type: 'close', params: {} }, null, 'request.id'],
        ['an id that is no whole number', { id: 1.5, type: 'close', params: {} }, null, 'must be a whole number'],
        ['a type the page does not know', { id: 9, type: 'eval', params: {} }, 9, 'request.type'],
        ['a field too many', { id: 9, type: 'close', params: {}, extra: 1 }, 9, 'request.extra'],
        ['a parameter too many', { id: 9, type: 'close', params: { now: true } }, 9, 'close.now'],
        ['a parameter missing', { id: 9, type: 'setActive', params: {} }, 9, 'setActive.active'],
        [
            'a color that is not one',
            { id: 9, type: 'look', params: { ...look, theme: { ...look.theme, bg: 'url(x)' } } },
            9,
            'six-digit hex color'
        ],
        ['a scale out of range', { id: 9, type: 'look', params: { ...look, textScale: 40 } }, 9, 'must be from 0.5 to 3'],
        [
            'an inset below nothing',
            { id: 9, type: 'look', params: { ...look, insets: { ...look.insets, top: -1 } } },
            9,
            'must be 0 or more'
        ],
        ['a command that is no object', { id: 9, type: 'dispatch', params: { command: 'undo' } }, 9, 'dispatch.command must be an object'],
        ['a picture of nothing known', { id: 9, type: 'picture', params: { of: 'square' } }, 9, 'picture.of'],
        ['a step of two', { id: 9, type: 'replay', params: { action: 'step', direction: 2 } }, 9, 'must be 1 or -1'],
        ['text with an action that has none', { id: 9, type: 'drawings', params: { action: 'cancelText', text: 'x' } }, 9, 'drawings.text'],
        [
            'a switch there is not',
            { id: 9, type: 'drawings', params: { action: 'setSwitches', switches: { loud: true } } },
            9,
            'switches.loud'
        ],
        ['a saved chart of another version', { id: 9, type: 'openChart', params: { settings, state: { version: 7 } } }, 9, 'version']
    ])('%s is refused, with the id when it has one', (_name, request, id, problem) => {
        const read = readRequest(JSON.stringify(request));
        if (!('error' in read)) throw new Error('It was read');
        expect(read.id).toBe(id);
        expect(read.error.message).toContain(problem);
    });

    test('what is not JSON is refused', () => {
        expect(readRequest('{')).toMatchObject({ id: null, error: { name: 'ProtocolError' } });
    });
});

const chart: ChartReport = {
    state: { version: 1, layout: layoutOf(average) },
    canUndo: true,
    canRedo: false,
    tool: 'trendLine',
    placed: 1,
    selection: null,
    switches: { keepDrawing: false, magnet: true, hideAll: false },
    pendingStudies: ['average']
};

/** The report of a chart with one drawing, and what else is given. */
const withDrawing = (drawing: unknown, changes: Partial<ChartReport> = {}): unknown => ({
    kind: 'event',
    type: 'chart',
    data: { ...chart, ...changes, state: { ...chart.state, drawings: { version: 1, drawings: [drawing] } } }
});
const polyline = everyTool().find(({ tool }) => tool === 'polyline')!;

const replay: ReplayReport = {
    time: 1200,
    playing: true,
    speed: 2,
    chapter: 1,
    caption: '',
    name: ['DEMO', '5m'],
    basis: null,
    headline: { text: '+1.2%', color: '#00ff00' },
    facts: ['Held 5m'],
    decision: { role: 'rule', label: 'Break', detail: null, lines: ['Over the range'] },
    readings: [{ title: 'RSI', value: null, color: '#ffffff' }],
    blind: null
};

describe('messages of the page', () => {
    const messages: PageMessage[] = [
        { kind: 'ready' },
        { kind: 'reply', id: 3, result: null },
        { kind: 'refusal', id: 3, error: { name: 'ChartStateError', message: '' } },
        { kind: 'fault', error: { name: 'Error', message: 'No' } },
        { kind: 'event', type: 'chart', data: chart },
        { kind: 'event', type: 'chart', data: { ...chart, tool: null, selection: 'd1' } },
        { kind: 'event', type: 'view', data: DEFAULT_CHART_VIEW },
        { kind: 'event', type: 'description', data: '' },
        { kind: 'event', type: 'story', data: { duration: 5, marks: [{ time: 0, kind: null, title: 'Setup' }], label: 'A replay' } },
        { kind: 'event', type: 'replay', data: replay },
        { kind: 'event', type: 'replay', data: { ...replay, decision: null, readings: [] } },
        { kind: 'event', type: 'replay', data: { ...replay, blind: { asking: true, call: null, text: null } } },
        { kind: 'event', type: 'replay', data: { ...replay, blind: { asking: false, call: 'long', text: 'You chose long.' } } },
        { kind: 'event', type: 'companions', data: { titles: ['DEMO · 1D'], shown: true, room: false } },
        { kind: 'event', type: 'textEdit', data: { text: '' } },
        { kind: 'event', type: 'textEdit', data: null },
        { kind: 'event', type: 'touch', data: true }
    ];

    test.each(everyTool().map((drawing) => [drawing.tool, drawing] as const))(
        'a chart with a %s is read as it was written',
        (tool, drawing) => {
            for (const pane of ['price', indicatorPane('rsi')] as const) {
                const there = { ...drawing, pane };
                const read = (): PageMessage => readPageMessage(JSON.stringify(withDrawing(there, { tool, placed: 1 })));
                if (drawingToolAllowed(tool, pane)) expect(read()).toEqual(withDrawing(there, { tool, placed: 1 }) as PageMessage);
                else expect(read).toThrow('pane');
            }
        }
    );

    test('each is read as it was written', () => {
        for (const message of messages) expect(readPageMessage(writePageMessage(message))).toEqual(message);
    });

    test.each<[string, unknown, string]>([
        ['a kind there is not', { kind: 'run', code: 'x' }, 'message.kind'],
        ['a ready with more to it', { kind: 'ready', version: 2 }, 'message.version'],
        ['an event there is not', { kind: 'event', type: 'navigate', data: null }, 'message.type'],
        ['an event without data', { kind: 'event', type: 'touch' }, 'data'],
        [
            'a color that is not one',
            { kind: 'event', type: 'replay', data: { ...replay, headline: { text: '', color: 'red' } } },
            'hex color'
        ],
        [
            'a call there is not',
            { kind: 'event', type: 'replay', data: { ...replay, blind: { asking: false, call: 'both', text: null } } },
            'replay.blind.call'
        ],
        [
            'a blind replay with more to it',
            { kind: 'event', type: 'replay', data: { ...replay, blind: { asking: true, call: null, text: null, side: 'long' } } },
            'replay.blind.side'
        ],
        ['a tool there is not', { kind: 'event', type: 'chart', data: { ...chart, tool: 'laser' } }, 'chart.tool'],
        ['half a point placed', { kind: 'event', type: 'chart', data: { ...chart, placed: 0.5 } }, 'chart.placed'],
        ['a drawing of no tool', withDrawing({ ...polyline, tool: 'laser' }), 'tool'],
        ['a polyline of one point', withDrawing({ ...polyline, anchors: polyline.anchors.slice(0, 1) }), 'anchors'],
        ['a drawing on a pane that is no address', withDrawing({ ...polyline, pane: 'rsi' }), 'pane'],
        [
            'a layout there cannot be',
            { kind: 'event', type: 'chart', data: { ...chart, state: { version: 1, layout: { version: 1, panes: [] } } } },
            'panes'
        ],
        ['an error without a name', { kind: 'fault', error: { message: 'x' } }, 'error.name']
    ])('%s is refused', (_name, message, problem) => {
        expect(() => readPageMessage(JSON.stringify(message))).toThrow(problem);
    });
});

describe('results', () => {
    test('are checked against their request', () => {
        expect(readResult('close', null)).toBeNull();
        expect(() => readResult('close', 'done')).toThrow('close.result must be null');
        expect(readResult('setStudyData', false)).toBe(false);
        expect(() => readResult('setStudyData', null)).toThrow('setStudyData.result must be true or false');
        const picture = { base64: 'AAAA', width: 10, height: 5, description: '' };
        expect(readResult('picture', picture)).toEqual(picture);
        expect(() => readResult('picture', { ...picture, width: 0 })).toThrow('picture.result.width must be above 0');
        expect(() => readResult('picture', { ...picture, url: 'x' })).toThrow('picture.result.url');
    });
});
