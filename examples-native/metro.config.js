const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

// The app takes Tapeplot from the repository's own packages, as `bun run build` at the root made them. An app of your own
// installs them from npm and needs none of this.
const packages = path.resolve(__dirname, '../packages');
const FOLDERS = {
    '@tapeplot/core': path.join(packages, 'core'),
    '@tapeplot/react-native': path.join(packages, 'react-native')
};

const config = getDefaultConfig(__dirname);
// The examples of the documentation are here too, for their synthetic bars and story.
config.watchFolders = [packages, path.resolve(__dirname, '../examples')];
config.resolver.extraNodeModules = FOLDERS;
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
    const outside = !context.originModulePath.startsWith(__dirname + path.sep) && !name.startsWith('.');
    // React and React Native are the app's own for the packages too, never the ones the repository's other packages use.
    const from = outside ? { ...context, originModulePath: path.join(__dirname, 'index.ts') } : context;
    return (resolve ?? from.resolveRequest)(from, name, platform);
};

module.exports = config;
