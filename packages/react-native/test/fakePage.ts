import { FrameReader, writeFrames } from '../src/frames';
import { readRequest, writePageMessage, type PageEvents, type PageMessage, type PageRequest } from '../src/protocol';

/** The page's end of the bridge without a page: it writes down requests and answers when told to, or at once. */
export class FakePage {
    readonly requests: PageRequest[] = [];
    frames = 0;
    private readonly reader = new FrameReader();
    private readonly deliver: (frame: string) => void;
    private readonly answers: boolean;
    private next = 1;

    constructor(deliver: (frame: string) => void, answers = true) {
        this.deliver = deliver;
        this.answers = answers;
    }

    get types(): string[] {
        return this.requests.map(({ type }) => type);
    }

    last(type: PageRequest['type']): PageRequest {
        const request = this.requests.findLast((made) => made.type === type);
        if (!request) throw new Error(`No ${type} was asked for`);
        return request;
    }

    /** Takes a frame from the app. */
    readonly take = (frame: string): void => {
        this.frames++;
        const text = this.reader.read(frame);
        if (text === null) return;
        const request = readRequest(text);
        if ('error' in request) throw request.error;
        this.requests.push(request);
        if (this.answers) this.answer(request);
    };

    answer({ id, type }: PageRequest): void {
        this.say({ kind: 'reply', id, result: type === 'setStudyData' || type === 'setStudyValue' ? true : null });
    }

    say(message: PageMessage): void {
        for (const frame of writeFrames(writePageMessage(message), this.next++)) this.deliver(frame);
    }

    event<K extends keyof PageEvents>(type: K, data: PageEvents[K]): void {
        this.say({ kind: 'event', type, data } as PageMessage);
    }
}
