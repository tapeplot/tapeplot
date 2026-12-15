/**
 * A 2D context and Path2D that draw nothing and write down every call, so a test can compare what the
 * scene renderer asked for with what it asked for before, call by call. Paths are recorded with their
 * contents, so two runs that build the same shapes in the same order produce the same log.
 */

export type RecordedCall = readonly [string, ...(number | string | boolean | readonly number[])[]];

/** Rounds a coordinate so that logs compare equal across harmless floating-point noise. */
const fixed = (value: number): number => Math.round(value * 1e6) / 1e6;

export class RecordingPath {
    readonly calls: RecordedCall[] = [];

    rect(x: number, y: number, width: number, height: number): void {
        this.calls.push(['rect', fixed(x), fixed(y), fixed(width), fixed(height)]);
    }

    moveTo(x: number, y: number): void {
        this.calls.push(['moveTo', fixed(x), fixed(y)]);
    }

    lineTo(x: number, y: number): void {
        this.calls.push(['lineTo', fixed(x), fixed(y)]);
    }

    arc(x: number, y: number, radius: number, start: number, end: number): void {
        this.calls.push(['arc', fixed(x), fixed(y), fixed(radius), fixed(start), fixed(end)]);
    }

    roundRect(x: number, y: number, width: number, height: number, radius: number): void {
        this.calls.push(['roundRect', fixed(x), fixed(y), fixed(width), fixed(height), fixed(radius)]);
    }

    closePath(): void {
        this.calls.push(['closePath']);
    }
}

/** The parts of a 2D context the scene and frame renderers use, recorded. */
export class RecordingContext {
    readonly log: RecordedCall[] = [];
    /** What `getTransform` reports: device pixels per CSS pixel. */
    ratio = 1;
    private fillStyleValue = '#000000';
    private strokeStyleValue = '#000000';
    private lineWidthValue = 1;
    private fontValue = '10px sans-serif';
    private textAlignValue = 'start';
    private textBaselineValue = 'alphabetic';
    private dash: readonly number[] = [];
    private alpha = 1;
    /** Spacing between characters, which the story export sets for tracked text; not written down. */
    letterSpacing = '0px';
    /** Width of one character of text, in CSS pixels, for `measureText`. */
    charWidth = 6;
    /** How many times `measureText` was called. */
    measured = 0;

    get fillStyle(): string {
        return this.fillStyleValue;
    }
    set fillStyle(value: string | RecordingGradient) {
        this.fillStyleValue = String(value);
        this.log.push(['fillStyle', this.fillStyleValue]);
    }
    get strokeStyle(): string {
        return this.strokeStyleValue;
    }
    set strokeStyle(value: string) {
        this.strokeStyleValue = value;
        this.log.push(['strokeStyle', value]);
    }
    get lineWidth(): number {
        return this.lineWidthValue;
    }
    set lineWidth(value: number) {
        this.lineWidthValue = value;
        this.log.push(['lineWidth', fixed(value)]);
    }
    get font(): string {
        return this.fontValue;
    }
    set font(value: string) {
        this.fontValue = value;
        this.log.push(['font', value]);
    }
    get textAlign(): string {
        return this.textAlignValue;
    }
    set textAlign(value: string) {
        this.textAlignValue = value;
        this.log.push(['textAlign', value]);
    }
    get textBaseline(): string {
        return this.textBaselineValue;
    }
    set textBaseline(value: string) {
        this.textBaselineValue = value;
        this.log.push(['textBaseline', value]);
    }

    get globalAlpha(): number {
        return this.alpha;
    }
    set globalAlpha(value: number) {
        this.alpha = value;
        this.log.push(['globalAlpha', fixed(value)]);
    }

    /** A gradient recorded by its ends and stops; as a fill style it reads as `gradient(x0,x1:stop@color,...)`. */
    createLinearGradient(x0: number, y0: number, x1: number, y1: number): RecordingGradient {
        return new RecordingGradient(`${fixed(x0)},${fixed(y0)},${fixed(x1)},${fixed(y1)}`);
    }

    getTransform(): { a: number } {
        return { a: this.ratio };
    }

    getLineDash(): number[] {
        return [...this.dash];
    }

    setLineDash(segments: readonly number[]): void {
        this.dash = [...segments];
        this.log.push(['setLineDash', segments.map(fixed)]);
    }

    /** The context's own path, which `fill()` with no argument fills. */
    private current = new RecordingPath();

    beginPath(): void {
        this.current = new RecordingPath();
    }
    moveTo(x: number, y: number): void {
        this.current.moveTo(x, y);
    }
    lineTo(x: number, y: number): void {
        this.current.lineTo(x, y);
    }
    closePath(): void {
        this.current.closePath();
    }
    arc(x: number, y: number, radius: number, start: number, end: number): void {
        this.current.arc(x, y, radius, start, end);
    }

    fill(path?: RecordingPath): void {
        this.log.push(['fill', this.fillStyleValue], ...(path ?? this.current).calls);
    }

    stroke(path?: RecordingPath): void {
        this.log.push(['stroke', this.strokeStyleValue, this.lineWidthValue], ...(path ?? this.current).calls);
    }

    fillRect(x: number, y: number, width: number, height: number): void {
        this.log.push(['fillRect', fixed(x), fixed(y), fixed(width), fixed(height)]);
    }

    fillText(text: string, x: number, y: number): void {
        this.log.push(['fillText', text, fixed(x), fixed(y)]);
    }

    measureText(text: string): { width: number } {
        this.measured++;
        return { width: text.length * this.charWidth };
    }

    save(): void {
        this.log.push(['save']);
    }

    setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
        this.log.push(['setTransform', fixed(a), fixed(b), fixed(c), fixed(d), fixed(e), fixed(f)]);
    }

    rect(x: number, y: number, width: number, height: number): void {
        this.current.rect(x, y, width, height);
    }

    clip(): void {
        this.log.push(['clip']);
    }

    restore(): void {
        this.log.push(['restore']);
    }
}

/** A linear gradient that writes itself down as its ends and color stops. */
export class RecordingGradient {
    private readonly stops: string[] = [];
    private readonly ends: string;

    constructor(ends: string) {
        this.ends = ends;
    }

    addColorStop(offset: number, color: string): void {
        this.stops.push(`${fixed(offset)}@${color}`);
    }

    toString(): string {
        return `gradient(${this.ends}:${this.stops.join(',')})`;
    }
}

/** Puts the recording Path2D where the renderer looks for the real one. */
export function installRecordingPath(): void {
    Object.defineProperty(globalThis, 'Path2D', { value: RecordingPath, configurable: true, writable: true });
}
