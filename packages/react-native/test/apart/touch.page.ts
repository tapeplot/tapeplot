import { expect, test } from 'bun:test';
import { TouchWatch } from '../../page/touchWatch';

function setUp(touchAction = 'pan-y') {
    const container = document.createElement('div');
    const canvas = document.createElement('canvas');
    canvas.style.touchAction = touchAction;
    container.append(canvas);
    document.body.append(container);
    const said: boolean[] = [];
    new TouchWatch(container, (held) => said.push(held));
    let used = false;
    canvas.addEventListener('touchmove', (event) => {
        if (used) event.preventDefault();
    });
    const send = (type: string, touches: number, chartUses = false): void => {
        used = chartUses;
        const event = new window.Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: Array.from({ length: touches }) });
        canvas.dispatchEvent(event);
    };
    return { said, send };
}

test("a swipe the chart leaves alone is the list's", () => {
    const { said, send } = setUp();
    send('touchstart', 1);
    send('touchmove', 1);
    send('touchend', 0);
    expect(said).toEqual([]);
});

test('a move the chart uses makes the touch its own until the last finger is off', () => {
    const { said, send } = setUp();
    send('touchstart', 1);
    send('touchmove', 1, true);
    send('touchmove', 1);
    send('touchstart', 2);
    send('touchend', 1);
    expect(said).toEqual([true]);
    send('touchcancel', 0);
    expect(said).toEqual([true, false]);
});

test("with a tool armed a touch is the chart's from the start", () => {
    const { said, send } = setUp('none');
    send('touchstart', 1);
    expect(said).toEqual([true]);
});
