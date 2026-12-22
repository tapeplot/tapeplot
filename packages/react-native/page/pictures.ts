import type { ChartPicture } from '../src/protocol';

/** A PNG's bytes in base64. */
export async function base64Of(png: Blob): Promise<string> {
    const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error ?? new Error('The picture could not be read'));
        reader.readAsDataURL(png);
    });
    return url.slice(url.indexOf(',') + 1);
}

/** What a data URL of a canvas's PNG starts with. */
const PNG_URL = 'data:image/png;base64,';

/**
 * What a canvas shows, as a PNG for the app. It is encoded at once: Android's WebView leaves `toBlob` for its idle time, which on a page
 * at rest came four to five seconds later.
 */
export function pictureOf(canvas: HTMLCanvasElement, description: string): ChartPicture {
    if (canvas.width === 0 || canvas.height === 0) throw new Error('The chart has no size yet, so there is no picture of it');
    const url = canvas.toDataURL('image/png');
    if (!url.startsWith(PNG_URL)) throw new Error('The WebView could not encode the chart as a PNG');
    return { base64: url.slice(PNG_URL.length), width: canvas.width, height: canvas.height, description };
}

/** A canvas as large as `element` is on screen, with the picture of each chart in it where the chart is. */
export function joinedFrames(
    element: HTMLElement,
    background: string,
    charts: readonly { readonly box: HTMLElement; readonly frame: HTMLCanvasElement }[],
    drawOver: (context: CanvasRenderingContext2D, place: (box: HTMLElement) => { left: number; top: number; width: number }) => void
): HTMLCanvasElement {
    const ratio = window.devicePixelRatio;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(element.clientWidth * ratio);
    canvas.height = Math.round(element.clientHeight * ratio);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The WebView gave no canvas to join the charts on');
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const origin = element.getBoundingClientRect();
    const place = (box: HTMLElement): { left: number; top: number; width: number } => {
        const { left, top, width } = box.getBoundingClientRect();
        return { left: left - origin.left, top: top - origin.top, width };
    };
    for (const { box, frame } of charts) {
        const { left, top } = place(box);
        context.drawImage(frame, Math.round(left * ratio), Math.round(top * ratio));
    }
    context.scale(ratio, ratio);
    drawOver(context, place);
    return canvas;
}
