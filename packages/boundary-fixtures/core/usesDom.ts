// Must fail to compile: the core's settings include no DOM library, so `window` does not exist.
export const width = window.innerWidth;
