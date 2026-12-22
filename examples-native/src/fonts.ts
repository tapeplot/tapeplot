import { JetBrainsMono_400Regular } from '@expo-google-fonts/jetbrains-mono/400Regular';
import { JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono/500Medium';
import { JetBrainsMono_600SemiBold } from '@expo-google-fonts/jetbrains-mono/600SemiBold';
import { JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono/700Bold';
import { SpaceGrotesk_400Regular } from '@expo-google-fonts/space-grotesk/400Regular';
import { SpaceGrotesk_500Medium } from '@expo-google-fonts/space-grotesk/500Medium';
import { SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk/700Bold';
import type { ChartFont } from '@tapeplot/react-native';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';

/** The fonts of a replay's composed pictures, which come with the app: Tapeplot ships none. */
const FACES = [
    { family: 'Space Grotesk', weight: '400', module: SpaceGrotesk_400Regular },
    { family: 'Space Grotesk', weight: '500', module: SpaceGrotesk_500Medium },
    { family: 'Space Grotesk', weight: '700', module: SpaceGrotesk_700Bold },
    { family: 'JetBrains Mono', weight: '400', module: JetBrainsMono_400Regular },
    { family: 'JetBrains Mono', weight: '500', module: JetBrainsMono_500Medium },
    { family: 'JetBrains Mono', weight: '600', module: JetBrainsMono_600SemiBold },
    { family: 'JetBrains Mono', weight: '700', module: JetBrainsMono_700Bold }
];

/** Reads the fonts out of the app, for `TapeplotSession.setFonts`. */
export function loadChartFonts(): Promise<ChartFont[]> {
    return Promise.all(
        FACES.map(async ({ family, weight, module }) => {
            const { localUri } = await Asset.fromModule(module).downloadAsync();
            if (localUri === null) throw new Error(`The font ${family} ${weight} is not in the app`);
            return { family, weight, data: await new File(localUri).base64() };
        })
    );
}
