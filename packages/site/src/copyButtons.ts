/*
 * The install commands' copy buttons. They are in the page hidden, since they need script, and shown here. Each copies
 * its `data-copy` text and says what happened in the page's polite status line.
 */

const COPIED_FOR_MS = 2000;

/** Shows every copy button on the page and makes it copy; `status` is the live region that says it was copied. */
export function setUpCopyButtons(status: HTMLElement): void {
    for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-copy]')) {
        const text = button.dataset.copy;
        if (text === undefined || text === '') throw new Error('A copy button has no text to copy');
        const label = button.textContent;
        let reset: ReturnType<typeof setTimeout> | undefined;
        button.hidden = false;
        button.addEventListener('click', () => {
            navigator.clipboard.writeText(text).then(
                () => {
                    button.textContent = 'Copied';
                    status.textContent = `Copied: ${text}`;
                    clearTimeout(reset);
                    reset = setTimeout(() => (button.textContent = label), COPIED_FOR_MS);
                },
                (error: unknown) => {
                    status.textContent = `Could not copy. Select the command and copy it by hand: ${text}`;
                    throw error;
                }
            );
        });
    }
}
