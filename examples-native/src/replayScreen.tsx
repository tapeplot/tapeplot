import { StoryPlayer, type PictureOf, type TapeplotSession } from '@tapeplot/react-native';
import * as Haptics from 'expo-haptics';
import { useMemo, useState, type ReactNode } from 'react';
import { loadChartFonts } from './fonts';
import { PictureSheet, type NamedPicture } from './pictureSheet';
import { storyWithCompanions } from './story';
import { Button, Row } from './ui';

/** A trade's replay with two companion charts, played as usual or blind, with a haptic tick as the scrubber passes each chapter, and its picture to share. */
export function ReplayScreen({ session, showError }: { session: TapeplotSession; showError: (error: Error) => void }): ReactNode {
    const story = useMemo(() => storyWithCompanions(), []);
    const [blind, setBlind] = useState(false);
    const [shown, setShown] = useState<NamedPicture | null>(null);
    const takeStill = async (of: PictureOf): Promise<void> => {
        await session.setFonts(await loadChartFonts());
        setShown({ picture: await session.picture(of), title: 'A trade on DEMO' });
    };
    return (
        <StoryPlayer
            session={session}
            story={story}
            blind={blind}
            onMark={() => {
                Haptics.selectionAsync().catch(showError);
            }}
            onError={showError}
            style={{ flex: 1 }}
        >
            <Row>
                <Button title="Blind" on={blind} onPress={() => setBlind(!blind)} />
                <Button title="Preview picture" onPress={() => void takeStill('preview').catch(showError)} />
                <Button title="Portrait picture" onPress={() => void takeStill('portrait').catch(showError)} />
            </Row>
            <PictureSheet shown={shown} onClose={() => setShown(null)} showError={showError} />
        </StoryPlayer>
    );
}
