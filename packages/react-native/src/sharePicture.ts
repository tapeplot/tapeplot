import { Platform, Share } from 'react-native';
import type { ChartPicture } from './protocol';

/** Options of `sharePicture`. */
export interface SharePictureOptions {
    /** The picture's title, where the share sheet shows one. */
    title?: string;
    /**
     * Shares the picture in place of React Native's own share sheet, which cannot share a picture on Android. An app there writes
     * `picture.base64` to a file and shares that, as with `expo-file-system` and `expo-sharing`.
     */
    share?: (picture: ChartPicture, title: string) => Promise<void>;
}

/** The picture as a `data:` address, for an `<Image>`. */
export const pictureUri = (picture: ChartPicture): string => `data:image/png;base64,${picture.base64}`;

/** Opens the system's share sheet with a picture (`TapeplotSession.picture`). Rejects on Android without a `share` of the app's. */
export async function sharePicture(picture: ChartPicture, { title = 'Chart', share }: SharePictureOptions = {}): Promise<void> {
    if (share) {
        await share(picture, title);
        return;
    }
    if (Platform.OS !== 'ios')
        throw new Error(
            "React Native's share sheet takes no picture on this platform: give sharePicture a `share` that writes the picture to a file and shares it"
        );
    await Share.share({ url: pictureUri(picture), title }, { subject: title });
}
