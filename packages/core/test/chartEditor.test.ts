import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
    ChartEditor,
    ChartStateError,
    createDrawing,
    EMPTY_CHART_LAYOUT,
    indicatorPane,
    parseChartCommand,
    parseChartState,
    type ChartCommand,
    type ChartLayout,
    type Drawing,
    type DrawingDocument,
    type LayoutCommand,
    type Study
} from '../src/index';
import { everyField, lineOf, paneOf, studyOf } from './chartFixtures';
import { checkDispatchedCommands } from './commandAgreement';
import { mulberry32 } from './seededRandom';

// Every command these tests dispatch is one the published schema takes too.
let stopChecking: () => void;
beforeAll(() => {
    stopChecking = checkDispatchedCommands();
});
afterAll(() => stopChecking());

const line = (id: string, price = 100): Drawing => createDrawing('horizontalLine', id, [{ time: 60, price }], 60);
const addLine = (id: string): ChartCommand => ({ type: 'drawings', command: { type: 'add', drawing: line(id) } });
const shape = (layout: ChartLayout): string[] =>
    layout.panes.map((pane) => `${pane.id}:${pane.studies.map((study) => study.id).join(',')}`);

/** An RSI in a pane of its own under an SMA on the main pane. */
const twoPanes = (): ChartLayout => ({
    version: 1,
    panes: [{ ...EMPTY_CHART_LAYOUT.panes[0]!, studies: [studyOf('sma-20'), studyOf('sma-50')] }, paneOf('rsi', studyOf('rsi-14'))]
});
const { studies: _, ...atrPane } = paneOf('atr');

function randomStudyCommand(
    layout: ChartLayout,
    pane: ChartLayout['panes'][number],
    studies: readonly Study[],
    kind: number,
    random: () => number,
    fresh: () => string
): LayoutCommand {
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const { panes } = layout;
    const study = studies.length > 0 ? pick(studies) : null;
    if (!study || kind < 6) {
        if (studies.length > 60) return { type: 'removeStudy', id: study!.id };
        const added = studyOf(fresh(), { levels: random() < 0.5 ? [{ id: 'mid', value: 50, color: 'neutral', style: 'dashed' }] : [] });
        return panes.length < 10 && random() < 0.4
            ? { type: 'addStudy', study: added, newPane: { ...atrPane, id: fresh() } }
            : { type: 'addStudy', study: added, pane: pane.id, index: Math.floor(random() * (pane.studies.length + 1)) };
    }
    if (kind < 8) return { type: 'removeStudy', id: study.id };
    if (kind === 8)
        return { type: 'updateStudy', id: study.id, changes: { hidden: random() < 0.5, params: { length: Math.floor(random() * 99) } } };
    if (kind === 9 && study.series.length > 0)
        return {
            type: 'updateSeries',
            study: study.id,
            id: 'line',
            changes: random() < 0.5 ? { dash: 'dotted', width: 2 } : { dash: null }
        };
    return panes.length < 10 && random() < 0.3
        ? { type: 'moveStudy', id: study.id, newPane: { ...atrPane, id: fresh() } }
        : { type: 'moveStudy', id: study.id, pane: pane.id };
}

/** A random command that applies to the layout. */
function randomCommand(layout: ChartLayout, random: () => number, fresh: () => string): LayoutCommand {
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const { panes } = layout;
    const pane = pick(panes);
    const lower = panes.slice(1);
    const studies = panes.flatMap((holder) => holder.studies);
    const kind = Math.floor(random() * 13);
    if (kind === 12) return { type: 'setBarStyle', style: pick(['candles', 'hollowCandles', 'ohlc'] as const) };
    if (panes.length < 10 && kind === 0) return { type: 'addPane', pane: paneOf(fresh()), index: 1 + Math.floor(random() * panes.length) };
    if (lower.length > 0 && kind === 1) return { type: 'removePane', id: pick(lower).id };
    if (lower.length > 0 && kind === 2) return { type: 'movePane', id: pick(lower).id, index: 1 + Math.floor(random() * lower.length) };
    if (kind === 3) {
        const scale =
            random() < 0.5 ? { floor: random(), decimals: null } : { floor: null, decimals: 3, range: { min: 0, max: 1 + random() } };
        return { type: 'updatePane', id: pane.id, changes: { size: { weight: 1 + random() }, scale } };
    }
    return randomStudyCommand(layout, pane, studies, kind, random, fresh);
}

describe('undo', () => {
    test('a saved chart keeps the style and signed indicator levels together through a batch, undo and reload', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        const initial = editor.state;
        const level = createDrawing('horizontalLine', 'below-zero', [{ time: 60, price: -0.375 }], 60, indicatorPane('macd'));
        editor.dispatch({
            type: 'batch',
            commands: [
                { type: 'setBarStyle', style: 'hollowCandles' },
                { type: 'addPane', pane: paneOf('macd', studyOf('macd')) },
                { type: 'drawings', command: { type: 'add', drawing: level } }
            ]
        });
        const saved = JSON.stringify(editor.state);
        editor.undo();
        expect(editor.state).toEqual(initial);
        expect(editor.canUndo).toBe(false);
        editor.redo();
        expect(JSON.stringify(editor.state)).toBe(saved);
        const reopened = new ChartEditor(parseChartState(JSON.parse(saved)));
        expect(reopened.layout.barStyle).toBe('hollowCandles');
        expect(reopened.drawings.drawings).toEqual([level]);
        reopened.dispatch({ type: 'removePane', id: 'macd' });
        const withoutPane = parseChartState(JSON.parse(JSON.stringify(reopened.state)));
        expect(withoutPane.drawings?.drawings).toEqual([level]);
        expect(withoutPane.layout.panes.map(({ id }) => id)).toEqual(['main', 'rsi']);
    });

    test('bar style survives saving, changing a pane and undo, with ordinary candles in the original layout format', () => {
        const editor = new ChartEditor();
        const original = editor.layout;
        editor.dispatch({ type: 'setBarStyle', style: 'candles' });
        expect(editor.layout).toBe(original);
        expect(editor.canUndo).toBe(false);
        editor.dispatch({ type: 'setBarStyle', style: 'ohlc' });
        expect(editor.layout.panes).toBe(original.panes);
        editor.dispatch({ type: 'addPane', pane: paneOf('volume') });
        const saved = parseChartState(JSON.parse(JSON.stringify(editor.state)));
        expect(saved.layout.barStyle).toBe('ohlc');
        editor.dispatch({ type: 'replaceLayout', layout: { ...saved.layout, barStyle: 'hollowCandles' } });
        expect(editor.layout.barStyle).toBe('hollowCandles');
        editor.undo();
        expect(editor.layout).toEqual(saved.layout);
        editor.redo();
        editor.dispatch({ type: 'setBarStyle', style: 'candles' });
        expect(editor.layout).not.toHaveProperty('barStyle');
        editor.undo();
        expect(editor.layout.barStyle).toBe('hollowCandles');
        editor.dispatch({ type: 'replaceLayout', layout: original });
        expect(editor.layout).toEqual(EMPTY_CHART_LAYOUT);
        expect(() => parseChartCommand({ type: 'setBarStyle', style: 'line' })).toThrow(/command\.style/);
    });

    test('takes back and makes again every step of the layout and the drawings exactly, over 20,000 commands sent as JSON', () => {
        const random = mulberry32(7);
        let ids = 0;
        const fresh = (): string => `n${ids++}`;
        const editor = new ChartEditor({ layout: twoPanes(), historyDepth: 20_000 });
        const written = (): string => JSON.stringify([editor.layout, editor.drawings]);
        const seen = [written()];
        for (let step = 0; step < 20_000; step++) {
            const { drawings } = editor.drawings;
            const next: ChartCommand =
                random() < 0.9
                    ? randomCommand(editor.layout, random, fresh)
                    : drawings.length > 8
                      ? { type: 'drawings', command: { type: 'remove', id: drawings[0]!.id } }
                      : addLine(fresh());
            editor.dispatch(parseChartCommand(JSON.parse(JSON.stringify(next))));
            // A command that changes nothing is no step.
            if (written() !== seen.at(-1)) seen.push(written());
        }
        for (let step = seen.length - 2; step >= 0; step--) {
            editor.undo();
            if (written() !== seen[step]) throw new Error(`Undo of step ${step} gave another document`);
        }
        expect(editor.canUndo).toBe(false);
        for (let step = 1; step < seen.length; step++) {
            editor.redo();
            if (written() !== seen[step]) throw new Error(`Redo of step ${step} gave another document`);
        }
        expect(editor.canRedo).toBe(false);
    });

    test('reverses the last thing done, whether it was the layout or a drawing', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        editor.dispatch(addLine('a'));
        editor.dispatch({ type: 'removeStudy', id: 'rsi-14' });
        editor.dispatch(addLine('b'));
        editor.dispatch({ type: 'undo' });
        expect(editor.drawings.drawings.map(({ id }) => id)).toEqual(['a']);
        expect(shape(editor.layout)).toEqual(['main:sma-20,sma-50']);
        editor.undo();
        expect(shape(editor.layout)).toEqual(['main:sma-20,sma-50', 'rsi:rsi-14']);
        expect(editor.drawings.drawings).toHaveLength(1);
        editor.dispatch({ type: 'redo' });
        expect(shape(editor.layout)).toEqual(['main:sma-20,sma-50']);
    });

    test('throws with nothing to undo or redo, and is not touched by the view', () => {
        const editor = new ChartEditor();
        editor.dispatch({ type: 'setView', time: { kind: 'latest', bars: 50 } });
        expect(editor.canUndo).toBe(false);
        expect(() => editor.undo()).toThrow('nothing to undo');
        expect(() => editor.dispatch({ type: 'redo' })).toThrow('nothing to redo');
    });

    test('forgets only the steps of a part that is loaded anew', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        editor.dispatch(addLine('a'));
        editor.dispatch({ type: 'removeStudy', id: 'sma-50' });
        editor.dispatch({
            type: 'batch',
            commands: [
                { type: 'removeStudy', id: 'sma-20' },
                { type: 'drawings', command: { type: 'remove', id: 'a' } }
            ]
        });
        const other: DrawingDocument = { version: 1, drawings: [line('other')] };
        editor.load({ drawings: other });
        editor.undo();
        expect(shape(editor.layout)).toEqual(['main:sma-20', 'rsi:rsi-14']);
        expect(editor.drawings).toEqual(other);
        editor.undo();
        expect(shape(editor.layout)).toEqual(['main:sma-20,sma-50', 'rsi:rsi-14']);
        expect(editor.canUndo).toBe(false);
        expect(editor.drawings).toEqual(other);
    });
});

describe('commands', () => {
    test('a lower pane goes with its last study, and the main pane stays when it is emptied', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        editor.dispatch({ type: 'moveStudy', id: 'rsi-14', pane: 'main', index: 0 });
        expect(shape(editor.layout)).toEqual(['main:rsi-14,sma-20,sma-50']);
        editor.undo();
        editor.dispatch({ type: 'moveStudy', id: 'rsi-14', pane: 'rsi' });
        expect(shape(editor.layout)).toEqual(['main:sma-20,sma-50', 'rsi:rsi-14']);
        editor.dispatch({ type: 'batch', commands: ['rsi-14', 'sma-20', 'sma-50'].map((id) => ({ type: 'removeStudy', id })) });
        expect(shape(editor.layout)).toEqual(['main:']);
    });

    test('a study goes into a new pane where asked, counted before the pane it leaves is gone', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        editor.dispatch({ type: 'addStudy', study: studyOf('atr-14'), newPane: atrPane, paneIndex: 1 });
        expect(shape(editor.layout)).toEqual(['main:sma-20,sma-50', 'atr:atr-14', 'rsi:rsi-14']);
        editor.dispatch({ type: 'moveStudy', id: 'atr-14', newPane: { ...atrPane, id: 'atr2' }, paneIndex: 3 });
        expect(shape(editor.layout)).toEqual(['main:sma-20,sma-50', 'rsi:rsi-14', 'atr2:atr-14']);
    });

    test('null takes an optional field off, and is refused for one that is needed', () => {
        const editor = new ChartEditor({ layout: everyField });
        editor.dispatch({ type: 'updateSeries', study: 'bollinger', id: 'middle', changes: { dash: null, width: 3 } });
        const middle = editor.study('bollinger')!.series[1]!;
        expect(middle).not.toHaveProperty('dash');
        expect(middle).toMatchObject({ width: 3, gaps: 'join' });
        expect(() => editor.dispatch({ type: 'updatePane', id: 'main', changes: { scale: { mode: null as never } } })).toThrow(
            'command.changes.scale.mode'
        );
        expect(() => editor.dispatch({ type: 'updateStudy', id: 'macd', changes: { sourse: 'x' } as never })).toThrow(
            'command.changes.sourse is not a field'
        );
    });

    test('a command that cannot be applied changes nothing, and neither does a batch with one in it', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        const { layout, revision } = editor;
        let told = 0;
        editor.onChange(() => told++);
        const refused: [ChartCommand, string][] = [
            [{ type: 'addStudy', study: studyOf('sma-20'), pane: 'rsi' }, 'earlier study'],
            [{ type: 'removePane', id: 'main' }, 'the main pane'],
            [{ type: 'movePane', id: 'rsi', index: 0 }, 'command.index must be from 1 to 1'],
            [{ type: 'addPane', pane: paneOf('x'), index: 0 }, 'command.index must be from 1 to 2'],
            [{ type: 'moveStudy', id: 'sma-20', pane: 'nope' }, 'command.pane is "nope"'],
            [{ type: 'removeStudy', id: 'nope' }, 'which no study has'],
            [{ type: 'updateSeries', study: 'sma-20', id: 'nope', changes: {} }, 'which no series of "sma-20" has'],
            [{ type: 'drawings', command: { type: 'remove', id: 'nope' } }, 'command.command.id'],
            [
                {
                    type: 'batch',
                    commands: [
                        { type: 'removeStudy', id: 'sma-20' },
                        { type: 'removeStudy', id: 'sma-20' }
                    ]
                },
                'command.commands[1].id'
            ]
        ];
        for (const [command, message] of refused) expect(() => editor.dispatch(command)).toThrow(message);
        expect(editor.layout).toBe(layout);
        expect(editor.revision).toBe(revision);
        expect(editor.canUndo).toBe(false);
        expect(told).toBe(0);
    });

    test('panes and studies a command leaves alone are the same objects', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        const before = editor.layout;
        editor.dispatch({ type: 'updateStudy', id: 'sma-20', changes: { hidden: true } });
        expect(editor.layout.panes[1]).toBe(before.panes[1]!);
        expect(editor.layout.panes[0]!.studies[1]).toBe(before.panes[0]!.studies[1]!);
    });

    test('the host can refuse a study, new, changed or loaded, with its own words', () => {
        const checkStudy = (study: Study): string | null =>
            ['sma', 'rsi'].includes(study.source)
                ? (study.params['length'] as number) > 500
                    ? 'is too long'
                    : null
                : `has no source "${study.source}"`;
        const editor = new ChartEditor({ layout: twoPanes(), checkStudy });
        expect(() => editor.dispatch({ type: 'addStudy', study: studyOf('magic-1'), pane: 'main' })).toThrow('has no source "magic"');
        expect(() => editor.dispatch({ type: 'updateStudy', id: 'sma-20', changes: { params: { length: 501 } } })).toThrow('is too long');
        expect(() => editor.load({ layout: everyField })).toThrow(ChartStateError);
        expect(() => new ChartEditor({ layout: everyField, checkStudy })).toThrow('has no source "volume"');
        expect(shape(editor.layout)).toEqual(shape(twoPanes()));
    });
});

describe('a command that changes nothing', () => {
    const none: ChartCommand[] = [
        { type: 'batch', commands: [] },
        { type: 'updatePane', id: 'main', changes: {} },
        { type: 'updateStudy', id: 'sma-20', changes: { hidden: false } },
        {
            type: 'batch',
            commands: [
                { type: 'addStudy', study: studyOf('brief'), pane: 'main' },
                { type: 'removeStudy', id: 'brief' }
            ]
        }
    ];
    for (const command of none) {
        test(`is no step and keeps what could be redone: ${JSON.stringify(command).slice(0, 60)}`, () => {
            const editor = new ChartEditor({ layout: twoPanes() });
            editor.dispatch({ type: 'removeStudy', id: 'sma-50' });
            editor.undo();
            const { layout } = editor;
            let changes = 0;
            editor.onChange(() => changes++);
            editor.dispatch(command);
            expect(editor.layout).toBe(layout);
            expect([editor.canUndo, editor.canRedo, changes]).toEqual([false, true, 0]);
        });
    }

    test('cannot hide a field in a prototype', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        for (const text of [
            '{"type":"updateStudy","id":"sma-20","changes":{"__proto__":{"junk":1}}}',
            '{"type":"updateSeries","study":"sma-20","id":"line","changes":{"__proto__":{"gaps":"join"}}}',
            '{"type":"updatePane","id":"rsi","changes":{"scale":{"__proto__":{"mode":"log"}}}}'
        ])
            expect(() => editor.dispatch(JSON.parse(text))).toThrow('__proto__');
    });
});

describe('listeners', () => {
    test('all hear the latest state last when one of them changes it again', () => {
        const editor = new ChartEditor();
        const heard: string[][] = [];
        let first = true;
        editor.onChange(() => {
            if (first) {
                first = false;
                editor.dispatch({ type: 'addStudy', study: studyOf('b'), pane: 'main' });
            }
        });
        editor.onChange(({ layout }) => heard.push(shape(layout)));
        editor.dispatch({ type: 'addStudy', study: studyOf('a'), pane: 'main' });
        expect(heard).toEqual([['main:a,b']]);
    });

    test('all hear the latest view last, and one taken off meanwhile hears nothing', () => {
        const editor = new ChartEditor();
        const heard: string[] = [];
        editor.onViewChange(({ time }) => {
            if (time.kind === 'latest') editor.dispatch({ type: 'setView', time: { kind: 'range', from: 1, to: 2 } });
        });
        editor.onViewChange(({ time }) => heard.push(time.kind));
        editor.dispatch({ type: 'setView', time: { kind: 'latest', bars: 3 } });
        expect(heard).toEqual(['range']);

        let late = 0;
        editor.onStudyDataChange(() => off());
        const off = editor.onStudyDataChange(() => late++);
        editor.dispatch({ type: 'addStudy', study: studyOf('a'), pane: 'main' });
        editor.setStudyData('a', { value: [1] });
        expect(late).toBe(0);
    });
});

describe('the view', () => {
    test('keeps price ranges only for panes there are, and drops one when its pane is given another range', () => {
        const range = { min: 20, max: 60 };
        const editor = new ChartEditor({
            layout: twoPanes(),
            view: { version: 1, time: { kind: 'all' }, priceRanges: { rsi: range, gone: range } }
        });
        expect(editor.view.priceRanges).toEqual({ rsi: range });
        editor.dispatch({ type: 'updatePane', id: 'rsi', changes: { scale: { mode: 'log' } } });
        expect(editor.view.priceRanges).toEqual({ rsi: range });
        editor.dispatch({ type: 'updatePane', id: 'rsi', changes: { scale: { range: { min: 0, max: 100 } } } });
        expect(editor.view.priceRanges).toEqual({});
        editor.dispatch({ type: 'setView', priceRanges: { rsi: range } });
        editor.dispatch({ type: 'removePane', id: 'rsi' });
        expect(editor.view.priceRanges).toEqual({});
    });

    test('is announced on its own, only when it changes', () => {
        const editor = new ChartEditor();
        const views: unknown[] = [];
        let changes = 0;
        editor.onViewChange((view) => views.push(view.time));
        editor.onChange(() => changes++);
        editor.dispatch({ type: 'setView', time: { kind: 'latest', bars: 50 } });
        editor.dispatch({ type: 'setView', time: { kind: 'latest', bars: 50 } });
        expect(views).toEqual([{ kind: 'latest', bars: 50 }]);
        expect(changes).toBe(0);
        expect(editor.state.view).toBe(editor.view);
    });

    test('an action for a chart on screen throws while there is none', () => {
        const editor = new ChartEditor();
        expect(() => editor.dispatch({ type: 'armTool', tool: 'ray' })).toThrow('No chart draws this editor');
        const heard: unknown[] = [];
        editor.onInteraction((action) => heard.push(action));
        editor.dispatch({ type: 'armTool', tool: 'ray' });
        expect(heard).toEqual([{ type: 'armTool', tool: 'ray' }]);
    });
});

describe('the values of studies', () => {
    const pending = (editor: ChartEditor): string[] => editor.pendingStudies.map(({ id }) => id);

    test('are pending for a new study, and for one whose source or settings changed, until they are given', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        expect(pending(editor)).toEqual(['sma-20', 'sma-50', 'rsi-14']);
        for (const study of editor.pendingStudies) expect(editor.setStudyData(study, { value: [1, 2] })).toBe(true);
        expect(pending(editor)).toEqual([]);
        expect(editor.pendingStudies).toBe(editor.pendingStudies);
        editor.dispatch({ type: 'updateStudy', id: 'sma-20', changes: { name: 'Average' } });
        expect(pending(editor)).toEqual([]);
        editor.dispatch({ type: 'updateStudy', id: 'sma-20', changes: { params: { length: 50 } } });
        expect(pending(editor)).toEqual(['sma-20']);
        expect(editor.studyData('sma-20')?.outputs).toEqual({ value: [1, 2] });
        editor.undo();
        expect(pending(editor)).toEqual([]);
        editor.dispatch({ type: 'updateSeries', study: 'sma-20', id: 'line', changes: { output: 'other' } });
        expect(pending(editor)).toEqual(['sma-20']);
        editor.dispatch({ type: 'updateStudy', id: 'sma-20', changes: { hidden: true } });
        expect(pending(editor)).toEqual([]);
    });

    test('that arrive too late are not used', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        const asked = editor.study('sma-20')!;
        editor.dispatch({ type: 'updateStudy', id: 'sma-20', changes: { params: { length: 50 } } });
        expect(editor.setStudyData(asked, { value: [1] })).toBe(false);
        expect(editor.studyData('sma-20')).toBeNull();
        expect(editor.setStudyData(editor.study('sma-20')!, { value: [2] })).toBe(true);
        expect(editor.setStudyData('nope', { value: [1] })).toBe(false);
        expect(() => editor.setStudyData('sma-20', { values: [1] })).toThrow('draws its output "value"');
    });

    test('come back with a study that undo brings back, and are let go once nothing can', () => {
        const editor = new ChartEditor({ layout: twoPanes(), historyDepth: 2 });
        editor.setStudyData('rsi-14', { value: [40] });
        editor.dispatch({ type: 'removeStudy', id: 'rsi-14' });
        editor.undo();
        expect(pending(editor)).not.toContain('rsi-14');
        editor.redo();
        expect(editor.studyData('rsi-14')).not.toBeNull();
        for (const id of ['a', 'b', 'c']) editor.dispatch({ type: 'addStudy', study: studyOf(id), pane: 'main' });
        expect(editor.studyData('rsi-14')).toBeNull();
    });

    test('change live at one bar once the rest are there', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        const heard: unknown[] = [];
        editor.onStudyDataChange((change) => heard.push(change));
        expect(editor.setStudyValue('rsi-14', 3, { value: 50 })).toBe(false);
        editor.setStudyData('rsi-14', { value: [40, 41] });
        expect(editor.setStudyValue('rsi-14', 2, { value: 50 })).toBe(true);
        expect(editor.studyData('rsi-14')?.live.get(2)).toEqual({ value: 50 });
        expect(heard).toEqual([
            { id: 'rsi-14', index: null },
            { id: 'rsi-14', index: 2 }
        ]);
        expect(() => editor.setStudyValue('rsi-14', -1, { value: 1 })).toThrow('whole bar index');
        expect(() => editor.setStudyValue('rsi-14', 2, {})).toThrow('output "value"');
        editor.setStudyData('rsi-14', { value: [1] });
        expect(editor.studyData('rsi-14')?.live.size).toBe(0);
    });

    test('are pending again for a study undo brings back when bars changed while it was away', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        for (const study of editor.pendingStudies) editor.setStudyData(study, { value: [1, 2] });
        editor.dispatch({ type: 'removeStudy', id: 'sma-20' });
        editor.setStudyValue('sma-50', 2, { value: 3 });
        editor.undo();
        expect(pending(editor)).toEqual(['sma-20']);

        editor.setStudyData('sma-20', { value: [1, 2, 3] });
        editor.dispatch({ type: 'removeStudy', id: 'sma-20' });
        const cleared: unknown[] = [];
        editor.onStudyDataChange((change) => cleared.push(change));
        editor.clearStudyData();
        expect(cleared).toEqual([
            { id: 'sma-50', index: null },
            { id: 'rsi-14', index: null }
        ]);
        editor.undo();
        expect(pending(editor)).toEqual(['sma-20', 'sma-50', 'rsi-14']);
        expect(editor.studyData('sma-20')).toBeNull();
    });

    test('that no chart could draw are refused, and those there before stay', () => {
        const editor = new ChartEditor({ layout: twoPanes() });
        editor.setStudyData('sma-20', { value: [1, NaN] });
        expect(() => editor.setStudyData('sma-20', { value: [1, Infinity] })).toThrow('Output "value" of study "sma-20"');
        const backwards = [
            { time: 2, value: 1 },
            { time: 1, value: 1 }
        ];
        expect(() => editor.setStudyData('sma-20', { value: { points: backwards } })).toThrow('ascending time order');
        expect(() => editor.setStudyValue('sma-20', 1, { value: -Infinity })).toThrow('infinite');
        expect(editor.studyData('sma-20')).toMatchObject({ outputs: { value: [1, NaN] }, live: new Map() });
        expect(pending(editor)).not.toContain('sma-20');
    });

    test('are both by bar or both points under one range', () => {
        const band: Study = studyOf('band', {
            series: [{ kind: 'range', id: 'fill', outputs: ['upper', 'lower'], fill: { color: 'blue', opacity: 0.2 } }]
        });
        const points = { points: [{ time: 1, value: 1 }] };
        const editor = new ChartEditor();
        editor.dispatch({ type: 'addStudy', study: { ...band, series: [lineOf('a', 'upper'), lineOf('b', 'lower')] }, pane: 'main' });
        editor.setStudyData('band', { upper: points, lower: [1] });
        expect(pending(editor)).toEqual([]);
        editor.dispatch({ type: 'updateStudy', id: 'band', changes: { series: band.series } });
        expect(pending(editor)).toEqual(['band']);
        expect(() => editor.setStudyData('band', { upper: points, lower: [1] })).toThrow('"upper" and "lower"');
        editor.setStudyData('band', { upper: [2], lower: [1] });
        expect(pending(editor)).toEqual([]);
    });

    test('are not needed by a study that draws nothing itself', () => {
        const editor = new ChartEditor();
        editor.dispatch({ type: 'addStudy', study: studyOf('zones', { series: [] }), pane: 'main' });
        expect(editor.pendingStudies).toEqual([]);
        editor.dispatch({ type: 'updateStudy', id: 'zones', changes: { series: [lineOf('edge')] } });
        expect(pending(editor)).toEqual(['zones']);
    });
});
