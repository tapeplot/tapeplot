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

/** What a canvas shows, as a PNG for the app. */
export async function pictureOf(canvas: HTMLCanvasElement, description: string): Promise<ChartPicture> {
    if (canvas.width === 0 || canvas.height === 0) throw new Error('The chart has no size yet, so there is no picture of it');
    const png = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The WebView could not encode the chart as a PNG'))), 'image/png');
    });
    return { base64: await base64Of(png), width: canvas.width, height: canvas.height, description };
}
