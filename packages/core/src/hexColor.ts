/** The red, green and blue of a six-digit hex color, each from 0 to 255; throws for anything else. */
export function hexChannels(hex: string): [number, number, number] {
    const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!match) throw new Error(`Expected a six-digit hex color, got "${hex}"`);
    return [parseInt(match[1]!, 16), parseInt(match[2]!, 16), parseInt(match[3]!, 16)];
}

/** The relative luminance of a six-digit hex color, as WCAG defines it. */
export function relativeLuminance(hex: string): number {
    const [red, green, blue] = hexChannels(hex).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
