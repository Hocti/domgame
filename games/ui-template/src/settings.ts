// game2's settings shape + store instance. The engine lives in `settings_store`.
//
// Still small next to game1's: game2 has no audio bus, and its UI is fluid rather than laid
// out at a fixed render size — so the video slice is about the *window*, and every field in it
// beyond `fullscreen` only means something under a native shell (see video.ts). The one other
// persisted thing — controller remapping — belongs to ProfileMapping (see input.ts), which
// already owns its own storage key.
import { SettingsStore } from 'settings_store';
import type { Lang } from 'i18n';

/**
 * Window sizes the settings menu offers under electron/steam. 1280x800 is exactly the smallest
 * window those shells allow (their display.ts, WINDOW_SHAPE); 1280x720 is below it and is
 * filtered out there — see video.ts.
 */
export const RESOLUTIONS = ['1280x720', '1280x800', '1600x900', '1920x1080', '2560x1440', '3840x2160'] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

export type Game2Settings = {
	version: 1;
	/** '' = never chosen; resolved from the system locale at init (see i18n.ts). */
	language: Lang | '';
	/**
	 * V-sync is deliberately absent: it is a GPU switch the electron main process must read
	 * before chromium starts, so the shell owns it (platform_env.setVsync), not this store.
	 */
	video: {
		/** native window size; ignored on web, where the page is the window. */
		resolution: Resolution;
		fullscreen: boolean;
		/** electron screen id to open on; 0 = wherever the OS puts the window. */
		displayId: number;
		/** frame cap in Hz; 0 = the screen's own refresh rate (no cap of our own). */
		maxRefresh: number;
	};
};

export const DEFAULT_SETTINGS: Game2Settings = {
	version: 1,
	language: '',
	video: { resolution: '1280x720', fullscreen: false, displayId: 0, maxRefresh: 0 },
};

export const settings = new SettingsStore<Game2Settings>('game2:settings:v1', DEFAULT_SETTINGS);
