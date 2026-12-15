// Must fail lint: @tapeplot/web imports only @tapeplot/core, never the React bindings above it.
import { Chart } from '@tapeplot/react';

export const chart = Chart;
