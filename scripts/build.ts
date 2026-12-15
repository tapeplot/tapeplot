import { buildLibrary, sizeTable } from './buildLibrary.ts';

// `bun run build`: builds @tapeplot/core, @tapeplot/web and @tapeplot/react into their dist/ folders (see buildLibrary.ts).

const sizes = buildLibrary();
console.log(`Built ${sizes.map((size) => size.name).join(', ')}.\n\n${sizeTable(sizes)}`);
