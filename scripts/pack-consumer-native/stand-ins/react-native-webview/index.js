/** The documents the package gave a WebView to show, for the consumer to look at. */
globalThis.shownDocuments = [];

export function WebView({ source }) {
    globalThis.shownDocuments.push(source.html);
    return null;
}
