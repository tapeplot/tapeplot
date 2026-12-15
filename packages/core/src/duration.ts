import { twoDigits } from './calendar';

/**
 * A span of time in words short enough for a label: "45s", "18m", "2h 05m", "3d 4h". Rounded to the nearest second
 * under a minute, else to the nearest minute. Throws for a span that is negative or not finite.
 */
export function formatDuration(seconds: number): string {
    if (!(seconds >= 0) || !Number.isFinite(seconds))
        throw new Error(`A duration is a finite number of seconds, 0 or more, got ${seconds}`);
    if (seconds < 60) return `${Math.round(seconds)}s`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ${twoDigits(minutes % 60)}m`;
    return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
