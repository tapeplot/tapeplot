import { Window } from 'happy-dom';

// Preloaded into the child process that runs the DOM tests (see ../react.test.ts), so the page globals
// React needs exist before React loads and never leak into the rest of the repository's suite.

const page = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
    window: page,
    document: page.document,
    navigator: page.navigator,
    Node: page.Node,
    Element: page.Element,
    HTMLElement: page.HTMLElement,
    MutationObserver: page.MutationObserver,
    WheelEvent: page.WheelEvent,
    getComputedStyle: page.getComputedStyle.bind(page),
    IS_REACT_ACT_ENVIRONMENT: true
});
