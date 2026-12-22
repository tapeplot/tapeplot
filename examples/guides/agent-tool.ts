import { chartCommandToolSchema, ChartStateError, parseChartCommand, type ChartEditor } from '@tapeplot/core';

/** A tool that lets a language model change a chart. Services differ in what they call these three fields. */
export const changeChart = {
    name: 'change_chart',
    description:
        'Makes one change to the price chart the user is looking at. To make several at once, use a batch. ' +
        'A study needs a source this app can work out: "average", with params {"length": 20} for 20 bars, or "volume", ' +
        'with params {}. Both give one output, named "value".',
    // Only what this app wants a model to do. Leave the list out for every command.
    inputSchema: chartCommandToolSchema(['addStudy', 'updateStudy', 'removeStudy', 'drawings', 'batch', 'setView'])
};

/** Carries out a call of the tool, and returns what to tell the model. */
export function callChangeChart(editor: ChartEditor, input: { readonly command?: unknown }): string {
    try {
        // Checked again here, since a model may not keep to a schema and the schema cannot say everything.
        editor.dispatch(parseChartCommand(input.command));
    } catch (error) {
        if (!(error instanceof ChartStateError)) throw error;
        return `Nothing was changed: ${error.message}`; // names the field, so the model can mend it
    }
    return `Done. The chart now holds ${JSON.stringify({ layout: editor.layout, drawings: editor.drawings })}`;
}
