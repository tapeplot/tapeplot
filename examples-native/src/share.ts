import { sharePicture, type ChartPicture } from '@tapeplot/react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

/** Opens the share sheet with a picture. React Native's own cannot share one on Android, so there it goes by way of a file. */
export function share(picture: ChartPicture, title: string): Promise<void> {
    return sharePicture(picture, Platform.OS === 'android' ? { title, share: shareFile } : { title });
}

async function shareFile(picture: ChartPicture, title: string): Promise<void> {
    const file = new File(Paths.cache, 'chart.png');
    await file.write(picture.base64, { encoding: 'base64' });
    await Sharing.shareAsync(file.uri, { mimeType: 'image/png', dialogTitle: title });
}
