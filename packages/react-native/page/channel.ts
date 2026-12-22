import { FrameReader, writeFrames } from '../src/frames';
import { readRequest, writePageMessage, type PageEvents, type PageMessage, type PageRequest } from '../src/protocol';

/** What the app's WebView puts in the page to take its messages. */
interface AppPort {
    postMessage(frame: string): void;
}

/** The page's end of the bridge: it reads requests, answers every one, and sends events. */
export class PageChannel {
    private readonly port: AppPort;
    private readonly reader = new FrameReader();
    private readonly handle: (request: PageRequest) => unknown;
    private nextMessage = 1;

    /** `handle` carries out a request and returns its result, or a promise of it; what it throws is the answer too. */
    constructor(port: AppPort, handle: (request: PageRequest) => unknown) {
        this.port = port;
        this.handle = handle;
    }

    /** Takes a frame from the app. */
    receive(frame: unknown): void {
        let text: string | null;
        try {
            text = this.reader.read(frame);
        } catch (error) {
            this.fault(error);
            return;
        }
        if (text === null) return;
        const request = readRequest(text);
        if ('error' in request) {
            if (request.id === null) this.fault(request.error);
            else this.send({ kind: 'refusal', id: request.id, error: described(request.error) });
            return;
        }
        this.answer(request);
    }

    /** Says the page has loaded and takes requests. */
    ready(): void {
        this.send({ kind: 'ready' });
    }

    event<K extends keyof PageEvents>(type: K, data: PageEvents[K]): void {
        this.send({ kind: 'event', type, data } as PageMessage);
    }

    /** Reports what went wrong with no request to answer. */
    fault(error: unknown): void {
        this.send({ kind: 'fault', error: described(error) });
    }

    private answer(request: PageRequest): void {
        const { id } = request;
        const refuse = (error: unknown): void => this.send({ kind: 'refusal', id, error: described(error) });
        const reply = (result: unknown): void => this.send({ kind: 'reply', id, result: result ?? null });
        try {
            const result = this.handle(request);
            // Answered at once where it can be, so that answers and events keep the order things happened in.
            if (result instanceof Promise) result.then(reply, refuse);
            else reply(result);
        } catch (error) {
            refuse(error);
        }
    }

    private send(message: PageMessage): void {
        for (const frame of writeFrames(writePageMessage(message), this.nextMessage++)) this.port.postMessage(frame);
    }
}

function described(error: unknown): { name: string; message: string } {
    return error instanceof Error ? { name: error.name, message: error.message } : { name: 'Error', message: String(error) };
}
