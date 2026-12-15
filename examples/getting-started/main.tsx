import { createRoot } from 'react-dom/client';
import { BlindReplay } from './blind';
import { showChart } from './chart';
import { generateBars, seededRandom } from './data';
import { addDrawingTools } from './drawings';
import { exportPreview } from './export';
import { startLiveUpdates } from './live';
import { TradeReplay } from './replay';
import { storyForLink } from './share';
import { exampleStory } from './story';

function element(id: string): HTMLElement {
    const found = document.getElementById(id);
    if (!found) throw new Error(`The page has no element with the id "${id}"`);
    return found;
}

// Steps 1 to 3: a chart of 390 one-minute bars, updated live, with drawing tools whose drawings are saved.
const random = seededRandom(1);
const bars = generateBars(390, 60, random);
const chart = showChart(element('chart'), bars);
startLiveUpdates(chart, bars, random);
addDrawingTools(chart.viewport, element('tools'), localStorage);

// Steps 4 to 7: a trade story played, shared, played blind and exported.
const story = exampleStory();
createRoot(element('replay')).render(<TradeReplay story={story} />);
createRoot(element('quiz')).render(<BlindReplay story={story} onCall={(call) => (element('call').textContent = call ?? '')} />);
element('share').addEventListener('click', () => {
    element('shared').textContent = storyForLink(story);
});
element('export').addEventListener('click', () => {
    exportPreview(story).then(
        ({ png, alt }) => {
            const image = new Image(1200, 630);
            image.src = URL.createObjectURL(png);
            image.alt = alt;
            element('picture').replaceChildren(image);
        },
        (error: unknown) => {
            element('picture').textContent = error instanceof Error ? error.message : String(error);
        }
    );
});
