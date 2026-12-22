import { pictureUri, useChartTheme, type ChartPicture } from '@tapeplot/react-native';
import type { ReactNode } from 'react';
import { Image, Modal, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { share } from './share';
import { Button, Row } from './ui';

export interface NamedPicture {
    picture: ChartPicture;
    title: string;
}

/** Shows a picture before it is shared. */
export function PictureSheet(props: { shown: NamedPicture | null; onClose: () => void; showError: (error: Error) => void }): ReactNode {
    const { shown, onClose, showError } = props;
    const theme = useChartTheme();
    if (!shown) return null;
    const { picture, title } = shown;
    return (
        <Modal visible animationType="slide" onRequestClose={onClose}>
            <SafeAreaView style={{ flex: 1, backgroundColor: theme.panel }}>
                <Row>
                    <Button title="Share it" onPress={() => void share(picture, title).catch(showError)} />
                    <Button title="Close" onPress={onClose} />
                </Row>
                <View style={{ flex: 1, padding: 12 }}>
                    <Image
                        source={{ uri: pictureUri(picture) }}
                        accessibilityLabel={picture.description}
                        resizeMode="contain"
                        style={{ flex: 1, width: '100%' }}
                    />
                </View>
            </SafeAreaView>
        </Modal>
    );
}
