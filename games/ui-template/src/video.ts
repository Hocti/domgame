// game2's video settings — fullscreen everywhere, plus the window/screen rows a native shell
// can actually honour. Kept out of the panel so the boot-time sync and the rows share one
// definition of what each setting means.
//
// Deliberately unlike game1's: game2's UI is fluid (it never calls UIMaster.setSize), so
// "resolution" here means the *window* size and nothing else — which is why that row only
// exists where there is a window to size, i.e. under electron/steam (no `webResolutions`, so
// there is nothing to offer on web).
//
// The shared plumbing (apply-on-boot, keep the store honest, frame cap) lives in
// platform_env.makeVideoController — this file only supplies game2's specifics.
import { setFullscreen, makeVideoController } from 'platform_env';
import { settings, RESOLUTIONS, type Game2Settings, type Resolution } from './settings';

const controller = makeVideoController<Resolution, Game2Settings['video']>({
	store: settings,
	resolutions: RESOLUTIONS,
});

export const screenRefresh = controller.screenRefresh;
export const resolutionOptions = controller.resolutionOptions;
export const refreshOptions = controller.refreshOptions;
export const setFrameCap = controller.setFrameCap;
export const frameDue = controller.frameDue;
export const applyVideo = (v: Game2Settings['video']): void => controller.applyVideo(v);
export const initVideo = controller.initVideo;

/** Fullscreen on/off, from the settings row. */
export const applyFullscreen = setFullscreen;
