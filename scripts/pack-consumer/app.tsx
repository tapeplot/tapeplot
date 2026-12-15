import { parseTradeStory } from '@tapeplot/core';
import { Chart, MainPane, StoryPlayer } from '@tapeplot/react';
import { darkTheme } from '@tapeplot/web';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

/*
 * The entry `bun run pack:check` bundles with Vite, as an application would: it imports all three packages and React
 * DOM, so the bundle shows which files a bundler picked for each and how many copies of React it carries.
 */

const container = document.getElementById('root');
if (!container) throw new Error('The page has no #root element');
const story = parseTradeStory(JSON.parse(container.dataset.story ?? 'null'));

createRoot(container).render(
    <StrictMode>
        <Chart theme={darkTheme} barIntervalSeconds={60} timeZone="UTC" style={{ height: 400 }}>
            <MainPane />
        </Chart>
        <StoryPlayer story={story} theme={darkTheme} />
    </StrictMode>
);
