import { darkTheme, lightTheme } from '@tapeplot/web';

// Run by scripts/nativePage.ts, which puts what it prints in the package: the library's themes, for the native controls.
console.log(JSON.stringify({ dark: darkTheme, light: lightTheme }));
