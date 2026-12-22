// Must fail lint: @tapeplot/react draws with React DOM, which React Native does not have.
import { Chart } from '@tapeplot/react';

export const chart = Chart;
