import {
    expect as baseExpect,
    test as base,
    type BrowserContext,
    type Locator,
    type Page,
    type PageAssertionsToHaveScreenshotOptions,
    type TestInfo
} from '@playwright/test';

export type { Page } from '@playwright/test';

// The `test` and `expect` of every pixel test. In Chrome they are Playwright's own; `bun run pixels:browsers` runs the
// same tests in Firefox and WebKit, where WebKit's pages first draw text in the face Chrome draws it in and a
// screenshot may differ from its Chrome baseline by the pixels its project allows for it.

/**
 * Makes 'JetBrains Mono' name the Menlo faces. The chart's font stack, `AXIS_FONT_FAMILY`, is
 * "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace" and no pixel page loads JetBrains Mono, so
 * Chrome and Firefox, which do not know `ui-monospace`, draw in Menlo, while WebKit takes `ui-monospace` as SF Mono.
 * SF Mono is wider (11px "331.00": 40.80 pixels against Menlo's 39.74), which widens the price axis by a step
 * and moves every bar, so a comparison with the Chrome baselines would show only that. Naming Menlo first leaves
 * WebKit's own drawing to be compared. A face from `local()` is ready the moment it is added in WebKit (measured:
 * its status is `loaded` before `load()` returns), so the first frame already uses it.
 */
const MENLO_FOR_THE_FONT_STACK = `
for (const [weight, face] of [['400', 'Menlo-Regular'], ['700', 'Menlo-Bold']]) {
    const font = new FontFace('JetBrains Mono', 'local("' + face + '")', { weight });
    document.fonts.add(font);
    font.load();
}`;

/** Prepares a context of `browserName` as every test's own is prepared, for a test that makes another. */
export async function prepareContext(context: BrowserContext, browserName: string): Promise<void> {
    if (browserName === 'webkit') await context.addInitScript(MENLO_FOR_THE_FONT_STACK);
}

interface PixelOptions {
    /**
     * Whether WebKit's pages draw the font stack in Menlo, as Chrome does. On by default, for comparing with the
     * Chrome baselines; a test that compares nothing with Chrome can turn it off to see WebKit's own fonts.
     */
    standInFonts: boolean;
}

export const test = base.extend<PixelOptions>({
    standInFonts: [true, { option: true }],
    // Playwright names this callback `use`; under another name it is not taken for a React hook by the linter.
    context: async ({ context, browserName, standInFonts }, provide) => {
        if (standInFonts) await prepareContext(context, browserName);
        await provide(context);
    }
});

/**
 * The pixels a screenshot may differ by in this project, from its `screenshotAllowances` metadata: a record of
 * baseline names, without `.png`, to counts. Null for a screenshot, or a project, with none.
 */
function screenshotAllowance(info: TestInfo, name: string): number | null {
    const allowances: unknown = info.project.metadata.screenshotAllowances;
    if (allowances === undefined) return null;
    if (typeof allowances !== 'object' || allowances === null)
        throw new Error(`Project ${info.project.name} has screenshot allowances that are not a record of names to pixel counts`);
    const allowance: unknown = Object.getOwnPropertyDescriptor(allowances, name.replace(/\.png$/, ''))?.value;
    if (allowance === undefined) return null;
    if (typeof allowance !== 'number' || !Number.isInteger(allowance) || allowance <= 0)
        throw new Error(`Project ${info.project.name} allows ${String(allowance)} pixels for ${name}; it must be a positive whole number`);
    return allowance;
}

export const expect = baseExpect.extend({
    /**
     * Playwright's own, of an element or of the page (which takes a `clip`), with the project's allowance for the
     * baseline `name`, if it has one, as `maxDiffPixels`.
     */
    async toHaveScreenshot(target: Locator | Page, name: string, options: PageAssertionsToHaveScreenshotOptions = {}) {
        if (this.isNot) throw new Error('A screenshot is compared with its baseline, never asserted to differ');
        const allowance = screenshotAllowance(test.info(), name);
        try {
            const shown = allowance === null ? options : { ...options, maxDiffPixels: allowance };
            if ('goto' in target) await baseExpect(target).toHaveScreenshot(name, shown);
            else await baseExpect(target).toHaveScreenshot(name, shown);
        } catch (error) {
            if (!(error instanceof Error)) throw error;
            return { pass: false, name: 'toHaveScreenshot', message: () => error.message };
        }
        return { pass: true, name: 'toHaveScreenshot', message: () => `${name} matches its baseline` };
    }
});
