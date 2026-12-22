// What stands in for React Native in the outside project of the pack check: enough to import the package and render it once.
const passing = ({ children }) => children ?? null;

export const View = passing;
export const Text = passing;
export const Pressable = passing;
export const ScrollView = passing;
export const Modal = passing;
export const KeyboardAvoidingView = passing;
export const TextInput = () => null;
export const Platform = { OS: 'ios' };
export const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
export const AccessibilityInfo = { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() {} }) };
export const Share = {
    share: () => {
        throw new Error('Nothing is shared here');
    }
};
export const useWindowDimensions = () => ({ width: 390, height: 800, scale: 3, fontScale: 1 });
export const useColorScheme = () => 'dark';
