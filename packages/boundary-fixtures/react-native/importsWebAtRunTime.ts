// Must fail lint: the app's side takes types from @tapeplot/web, whose code needs a page.
import { createCanvasViewport } from '@tapeplot/web';

export const viewport = createCanvasViewport;
