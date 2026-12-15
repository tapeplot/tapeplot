import { pageElement, whenNearView } from './chartHost';
import { setUpCopyButtons } from './copyButtons';

/*
 * The page's script. The text is all in the HTML; this sets up the three charts as each comes near the screen, each
 * from its own module so that its code loads only then, and the copy buttons.
 */

whenNearView(pageElement('hero-chart'), (host) => import('./heroChart').then(({ showHeroChart }) => showHeroChart(host)));
whenNearView(pageElement('story-player'), (host) => import('./storyDemo').then(({ showStory }) => showStory(host)));
whenNearView(pageElement('drawings-chart'), (host) => import('./drawingsDemo').then(({ showDrawings }) => showDrawings(host)));
setUpCopyButtons(pageElement('copy-status'));
