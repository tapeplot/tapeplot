import { parseTradeStory, type StoryBar, type TradeStory } from '../src/index';
import { mulberry32 } from './seededRandom';

/*
 * Stories made at random with distinctive prices and words, for the sweeps that prove what a shared story and a blind
 * replay show.
 */

export const START = 1_767_970_200;
export const BAR = 300;
/** A word in the strategy's name, and words only rule evidence and rule lines use, so their leaks can be searched for. */
export const STRATEGY_NAME = 'Zephyr breakout';
export const EXIT_RULE = 'Two closes under the quokka average';
export const RULE_WORDS = ['Marmot', 'Quetzal', 'Ocelot', 'Narwhal', 'Pangolin', 'Axolotl', 'Tapir'];

export const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * A random long or short story with prices in the thousands and two decimals, minute bars inside its five-minute bars
 * on some seeds, every kind of evidence, series on the price pane and in two lower panes (one of a unit in price, one
 * of none or of volume, and on some seeds one that says no unit), money and size, meta, ids holding numerals, host text
 * holding prices as plain strings and as typed parts, and on some seeds a storyboard of its own.
 */
export function generated(seed: number): TradeStory {
    const random = mulberry32(seed);
    const count = 40 + Math.floor(random() * 20);
    const finer = random() < 0.5;
    let close = round2(1000 + random() * 8000);
    const minutes: StoryBar[] = [];
    const bars: StoryBar[] = [];
    for (let i = 0; i < count; i++) {
        const own: StoryBar[] = [];
        for (let k = 0; k < 5; k++) {
            const open = close;
            close = round2(open * (1 + (random() - 0.5) * 0.004));
            const high = round2(Math.max(open, close) * (1 + random() * 0.001));
            const low = round2(Math.min(open, close) * (1 - random() * 0.001));
            own.push([START + i * BAR + k * 60, open, high, low, close, Math.round(1000 + random() * 90_000)]);
        }
        minutes.push(...own);
        bars.push([
            START + i * BAR,
            own[0]![1],
            Math.max(...own.map((bar) => bar[2])),
            Math.min(...own.map((bar) => bar[3])),
            own[4]![4],
            own.reduce((sum, bar) => sum + bar[5], 0)
        ]);
    }
    const at = (bar: number, seconds = 0): number => START + bar * BAR + seconds;
    const side = random() < 0.5 ? 'long' : 'short';
    const entryBar = 20 + Math.floor(random() * 8);
    const exitBar = entryBar + 4 + Math.floor(random() * 8);
    const entryPrice = bars[entryBar]![1];
    const exitPrice = bars[exitBar]![4];
    const stopPrice = round2(side === 'long' ? bars[entryBar]![3] * 0.995 : bars[entryBar]![2] * 1.005);
    const rangeBars = bars.slice(5, 20);
    const high = Math.max(...rangeBars.map((bar) => bar[2]));
    const low = Math.min(...rangeBars.map((bar) => bar[3]));
    const average = bars.map((_, i) => (i < 4 ? null : round2(bars.slice(i - 4, i + 1).reduce((sum, bar) => sum + bar[4], 0) / 5)));
    const amountPane = random() < 0.5;
    const unknownPane = random() < 0.3;
    const lowerUnit = random() < 0.5 ? 'unitless' : 'volume';
    const panes = [
        amountPane
            ? { id: 'macd-12-26', title: 'MACD 12 26', unit: 'price' as const }
            : { id: 'atr-14', title: [{ number: 14 }, ' bar ATR'], unit: 'price' as const },
        unknownPane
            ? { id: 'osc-pane', title: 'Oscillator' }
            : lowerUnit === 'unitless'
              ? { id: 'rsi-pane', title: 'RSI', unit: 'unitless' as const, range: { min: 0, max: 100 } }
              : { id: 'volume-pane', title: 'Volume', unit: 'volume' as const }
    ];
    const amounts = bars.map((bar) => round2((bar[2] - bar[3]) * 0.7));
    const second = bars.map((bar, i) => (lowerUnit === 'unitless' || unknownPane ? round2(30 + ((i * 7) % 50)) : bar[5]));
    const story = {
        version: 1,
        instrument: { label: 'ZPHR', decimals: 2 },
        interval: { seconds: BAR, label: '5 min' },
        timeZone: 'America/New_York',
        side,
        origin: 'system',
        bars,
        ...(finer ? { finerBars: { intervalSeconds: 60, bars: minutes } } : {}),
        executions: [
            { kind: 'entry', time: at(entryBar), price: entryPrice, quantity: 37 },
            { kind: 'stop', time: at(entryBar), price: stopPrice, id: `stop-${Math.round(stopPrice)}` },
            { kind: 'exit', time: at(exitBar, 240), price: exitPrice, quantity: 37 }
        ],
        evidence: [
            {
                id: 'opening-range',
                type: 'range',
                role: 'rule',
                label: `${RULE_WORDS[0]} range`,
                detail: `The ${RULE_WORDS[0]} range ran from ${low} to ${high}.`,
                lines: [`High ${high}`, [`Low `, { price: low }], `${RULE_WORDS[1]} held`],
                from: at(5),
                to: at(19),
                high,
                low,
                meta: { feedId: 'abc', price: high }
            },
            {
                id: `level-${Math.round(high)}`,
                type: 'level',
                role: 'context',
                label: [`${RULE_WORDS[2]} level at `, { price: high }],
                time: at(3),
                price: high
            },
            {
                id: 'average-cross',
                type: 'indicator',
                role: 'rule',
                label: `${RULE_WORDS[3]} cross`,
                time: at(entryBar - 1),
                value: average[entryBar - 1]!,
                seriesId: 'average'
            },
            {
                id: 'range-amount',
                type: 'indicator',
                role: 'context',
                label: `${RULE_WORDS[4]} width`,
                detail: ['The range was ', { amount: round2(high - low) }, ' wide, ', { percent: 0.84 }, ' of the price.'],
                time: at(19),
                value: round2(high - low),
                unit: 'price',
                price: high
            },
            {
                id: 'pane-reading',
                type: 'indicator',
                role: 'rule',
                label: `${RULE_WORDS[5]} reading`,
                time: at(entryBar - 1),
                value: amounts[entryBar - 1]!,
                seriesId: 'first-lower'
            },
            {
                id: 'double-bottom',
                type: 'pattern',
                role: 'context',
                label: 'Double bottom',
                points: [
                    { time: at(8), price: low },
                    { time: at(12), price: round2(low + 1) }
                ]
            },
            { id: 'trend', type: 'regime', role: 'context', label: 'Trend', from: at(0), state: `up since ${bars[0]![1]}` },
            { id: 'together', type: 'confluence', role: 'rule', label: 'Together', time: at(19), items: ['opening-range', 'trend'] },
            { id: 'score', type: 'score', role: 'context', label: 'Score', time: at(entryBar - 1), value: 7, max: 9 },
            {
                id: 'note',
                type: 'custom',
                name: 'note-2026',
                role: 'context',
                label: `${RULE_WORDS[6]} note`,
                time: at(entryBar - 1),
                price: entryPrice
            }
        ],
        series: [
            { id: 'average', label: '5 bar average', role: 'context', values: average },
            { id: 'first-lower', label: 'Lower one', role: 'rule', pane: panes[0]!.id, kind: 'histogram', values: amounts },
            { id: 'second-lower', label: 'Lower two', role: 'context', pane: panes[1]!.id, values: second }
        ],
        panes,
        ...(random() < 0.4
            ? {
                  storyboard: {
                      chapters: [
                          {
                              title: 'Before',
                              caption: [`It opened at `, { price: bars[0]![1] }, ' and ', { time: at(0) }, '.'],
                              from: at(4),
                              to: at(entryBar),
                              barsPerSecond: 8,
                              spotlight: ['opening-range'],
                              card: 'opening-range'
                          },
                          {
                              title: `In at ${entryPrice}`,
                              caption: `${STRATEGY_NAME} fired; out at ${exitPrice}.`,
                              lead: 'Watch the close.',
                              from: at(entryBar),
                              to: at(count - 1),
                              barsPerSecond: 8,
                              spotlight: ['execution-0', `stop-${Math.round(stopPrice)}`]
                          }
                      ]
                  }
              }
            : {
                  defaultChapters: {
                      setup: { caption: `The ${RULE_WORDS[0]} range set up.` },
                      signal: { caption: `${RULE_WORDS[3]} fired.`, card: 'average-cross' },
                      entry: { caption: ['In at ', { price: entryPrice }, ', stop ', { price: stopPrice }, '.'], card: 'note' },
                      exit: { caption: `Out at ${exitPrice}.` }
                  }
              }),
        strategy: { name: STRATEGY_NAME, exitRule: EXIT_RULE },
        outcome: { resultMoney: 123.45, holdingSeconds: (exitBar - entryBar) * BAR + 240 },
        privacy: 'private',
        summary: `${STRATEGY_NAME} ${side} from ${entryPrice}, volume ${bars[entryBar]![5]}`
    };
    return parseTradeStory(story);
}
