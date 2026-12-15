// The electron shell toolkit used by shell-steam and available to future Electron-based shells.
//
// A shell's main.ts is expected to be little more than `bootShell({ preload, indexHtml })`;
// its preload.ts little more than `exposeShellApi('electron')`. Anything that differs between
// shells (steamworks, extra ipc) stays in that shell.
//
// `./preload` is a separate entry on purpose: it is the only part that runs in the preload
// context, and importing it into the main process (or the reverse) would be a mistake worth
// noticing.
export { bootShell, createShellWindow, type ShellBootOptions } from './bootstrap';
export { applyGpuPrefs, initDisplay, windowActions } from './display';
export { initDevMenu } from './devMenu';
export { initFileBridge, resolveAssetsDir, watchFileRoots, type FileRoots } from './fileBridge';
export { normaliseRemoteDevUrl } from './remoteDevUrl';
export { WINDOW_SHAPE, clampToShape, centredOn, keepInside, type Rect, type Size } from './windowShape';
