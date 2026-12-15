// Must fail lint: another Tapeplot package is imported by its name, never by a path into its source.
import { createCanvasViewport } from '../../web/src/renderer/canvasViewport';

export const viewport = createCanvasViewport;
