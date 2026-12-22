import { Window } from 'happy-dom';
import { installCanvas, installPage } from './canvas';

// Preloaded into the child process that runs a test of the chart page: the page's globals, and a canvas that draws nothing.

const page = new Window({ url: 'about:blank', width: 390, height: 600 });
page.document.body.innerHTML = '<div id="chart"></div>';
installPage(page);
installCanvas(page);
