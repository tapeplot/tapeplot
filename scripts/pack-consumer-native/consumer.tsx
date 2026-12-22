import type { Bar, Study } from '@tapeplot/core';
import {
    DrawingToolbar,
    pictureUri,
    sharePicture,
    StoryPlayer,
    TapeplotCanvas,
    TapeplotChart,
    TapeplotSession,
    useTapeplotSession,
    type StoryMark,
    type StoryPlayerProps
} from '@tapeplot/react-native';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';

// An app's use of the installed package: checked against its declarations, and rendered once to see that it holds the chart page.

declare const process: { exit(code: number): never };

const bars: Bar[] = [{ time: 1_704_205_800, open: 100, high: 101, low: 99, close: 100.5, volume: 1200 }];

export function ChartScreen(): ReactNode {
    const session = useTapeplotSession();
    const values = (studies: readonly Study[]): void => {
        for (const study of studies) session.watch(session.setStudyData(study, { value: session.bars().map((bar) => bar.close) }));
    };
    const share = async (): Promise<void> => {
        const picture = await session.picture();
        await sharePicture(picture, { title: pictureUri(picture).slice(0, 10) });
    };
    return (
        <>
            <TapeplotChart
                session={session}
                bars={bars}
                barIntervalSeconds={300}
                timeZone="America/New_York"
                theme="system"
                insets={{ top: 40 }}
                behavior={{ pinch: false }}
                onPendingStudies={values}
                onError={(error) => console.error(error.message)}
                onTouching={(touching) => void (touching ? share() : undefined)}
            />
            <DrawingToolbar session={session} tools={['trendLine', 'callout']} />
        </>
    );
}

export const Player = ({ story }: Pick<StoryPlayerProps, 'story'>): ReactNode => (
    <StoryPlayer story={story} autoPlay onMark={(mark: StoryMark) => console.log(mark.title)} style={{ flex: 1 }} />
);

const shown = (globalThis as unknown as { shownDocuments: string[] }).shownDocuments;
renderToString(<ChartScreen />);
renderToString(<TapeplotCanvas session={new TapeplotSession()} />);
const [page = ''] = shown;
if (shown.length !== 2 || shown[1] !== page) {
    console.error(`The package should show one document in every WebView, and showed ${shown.length}`);
    process.exit(1);
}
for (const part of ['<!doctype html>', "default-src 'none'", '<div id="chart"></div>', 'ReactNativeWebView']) {
    if (page.includes(part)) continue;
    console.error(`The chart page in the installed package has no ${part}`);
    process.exit(1);
}
console.log(`React Native consumer: the installed package renders, with a chart page of ${Math.round(page.length / 1024)} KiB in it.`);
