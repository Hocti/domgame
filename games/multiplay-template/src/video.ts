// How big the game is, and what shape — plus the frame cap / screen / v-sync plumbing that
// comes with a native window.
//
// **There is no resolution setting.** There are two very different sizes underneath, and the old
// row conflated them:
//
//   - the **window** is the native one, and only a shell can touch it. On web there is none: the
//     tab is whatever size the player made it, and no setting can change that.
//   - the **render size** (UIMaster.setSize) is the logical resolution the UI is laid out at,
//     contain-scaled into whatever space it gets.
//
// Setting a render size only *pays* when the surface is not the player's own choice. Whenever the
// window is — a browser tab, a windowed native build — rendering at some other resolution and
// scaling it back into the window costs sharpness and buys nothing, so the UI is left fluid
// (`clearSize()`) and simply *is* the window. Fullscreen is the exception: the screen chose that
// size, and it is not one of the four shapes the layouts are drawn for. So fullscreen is the only
// place this file calls `setSize` — with the largest box of the chosen shape the screen holds,
// which is what letterboxes a 4:3 game on a 16:9 monitor.
//
// What the player *does* choose, under a shell, is one of four shapes (platform_env's
// windowScale.ts) and how much of the screen the **window** takes. The shape applies either way;
// the percentage is the window's alone — fullscreen has no window size to pick, and a share of
// the screen there would only draw smaller and scale back up. That is why the size row leaves
// fullscreen when it is touched (SettingsPanel.onSizePercent) rather than storing a number
// against a state it cannot describe. Both choices survive being carried to another machine,
// which no pixel size does.
import { UIMaster } from 'domgameui';
import {
	CUSTOM_ASPECT,
	aspectChoices,
	displayState,
	fullSizeFor,
	hasDisplayControl,
	isFullscreen,
	makeVideoController,
	matchedAspectKey,
	minPercent,
	nearestAspectKey,
	onDisplayChange,
	onFullscreenChange,
	percentOfScreen,
	ratioOf,
	setWindowSize,
	sizeAtPercent,
	windowShape,
	type AspectChoice,
	type ScreenSize,
} from 'platform_env';
import { settings, type GameSettings } from './store/settings';

type Video = GameSettings['video'];

// No `resolutions`: this game sizes itself (below), and the controller keeps only the parts that
// are the same for every game — the frame cap, the screen list, fullscreen and displayId.
const controller = makeVideoController<string, Video>({ store: settings });

export const screenRefresh = controller.screenRefresh;
export const refreshOptions = controller.refreshOptions;
export const setFrameCap = controller.setFrameCap;
export const frameDue = controller.frameDue;

//the screen we are on==========================================================

function currentDisplay() {
	const s = displayState();
	return s && (s.displays.find((x) => x.id === s.currentDisplayId) ?? s.displays[0]);
}

/** The screen the window is on, or `undefined` on web — where none of this applies. */
export function currentScreen(): ScreenSize | undefined {
	const d = currentDisplay();
	return d && { width: d.width, height: d.height };
}

/**
 * The part of that screen a window may cover — what the size percentage is a percentage *of*.
 *
 * Not the whole screen: the shell will not let a window over the taskbar, so a percentage of the
 * whole screen has a top it can never reach — the row offered 100%, the window came back at 95%,
 * and the row snapped to follow it.
 */
function windowArea(): ScreenSize | undefined {
	const d = currentDisplay();
	return d && { width: d.workWidth, height: d.workHeight };
}

/**
 * The shapes to offer, screen first and `custom` always last.
 *
 * `custom` is on the list unconditionally even though nobody would pick it on purpose — it is
 * mostly a *reading*, what the row says once the player has dragged the window into a shape none
 * of the four names (the shell snaps a drag to one of them, but a maximize, or a screen too small
 * for the shape asked for, can still land elsewhere). It has to be there all the same: a
 * DguSelector drops a value that has left its option list, and a list that gained and lost
 * `custom` as the window moved would reset the row — and, through its callback, resize the
 * window — every time it did. Picked deliberately, it means "leave the shape as it is".
 */
export function aspectOptions(): AspectChoice[] {
	const screen = currentScreen();
	if (!screen) return [];
	return [...aspectChoices(screen), CUSTOM_ASPECT];
}

/** The stored shape, with `''` (never chosen) resolved to the screen's own. */
export function chosenAspect(): AspectChoice {
	const stored = settings.get().video.aspect;
	if (stored) return stored;
	const screen = currentScreen();
	return screen ? nearestAspectKey(screen.width / screen.height, screen) : '16:9';
}

/** The ratio behind {@link chosenAspect} — for 'custom', whatever the window happens to be. */
function chosenRatio(): number {
	const s = displayState();
	const live = s ? s.windowSize[0] / s.windowSize[1] : 16 / 9;
	return ratioOf(chosenAspect(), live);
}

/** Smallest percentage the row may offer: below it the shell's minimum window swallows the step. */
export function minSizePercent(): number {
	const area = windowArea();
	return area ? minPercent(chosenRatio(), area, windowShape()) : 5;
}

/** The size `sizePercent` currently asks for, in pixels — what the row shows next to the number. */
export function sizeAtCurrentPercent(): [number, number] | undefined {
	const area = windowArea();
	if (!area) return undefined;
	return sizeAtPercent(settings.get().video.sizePercent, chosenRatio(), area, windowShape());
}

/**
 * What fullscreen is drawn at: the largest box of the chosen shape the screen holds.
 *
 * The percentage has no part in it. It is the *window's* size, and fullscreen has no window size
 * to choose — a share of the screen there would only mean drawing smaller and scaling back up,
 * which looks the same and is merely softer. The shape still counts: it is what letterboxes a
 * 4:3 game on a 16:9 screen, and the layouts are authored for those four shapes.
 */
export function fullscreenSize(): [number, number] | undefined {
	const screen = currentScreen();
	return screen && fullSizeFor(chosenRatio(), screen);
}

//applying======================================================================

/**
 * Put the stored size into effect. Which half it lands on depends on where the pixels are
 * allowed to come from — see this file's header:
 *
 *   - **web**: neither. The UI is fluid and follows the page.
 *   - **windowed shell**: the window is resized; the UI is fluid inside it.
 *   - **fullscreen**: the window is the screen, so the percentage becomes the render size and
 *     the UI is drawn at it and scaled up to fill.
 */
function applySize(v: Video): void {
	const screen = currentScreen();
	const area = windowArea();
	if (!screen || !area) {
		UIMaster.instance.clearSize();
		return;
	}
	// `v.fullscreen`, not `isFullscreen()`: asking the shell to go fullscreen is a message, and
	// the state it changes comes back a frame later. The store is the intent, and the intent is
	// what the size has to match — an external change (Alt+Enter, Esc) reaches the store first
	// too, through the controller's own fullscreen listener, and then re-enters here.
	if (v.fullscreen) {
		UIMaster.instance.setSize(...fullSizeFor(chosenRatio(), screen));
		return;
	}
	UIMaster.instance.clearSize();
	setWindowSize(...sizeAtPercent(v.sizePercent, chosenRatio(), area, windowShape()));
}

export function applyVideo(v: Video): void {
	controller.applyVideo(v); // frame cap, screen, fullscreen — never the size
	applySize(v);
}

/**
 * Keep the two rows honest about a window the player moved themselves.
 *
 * The window is not only ours to size: a drag, a maximize, a monitor unplugged, Alt+Enter — all
 * of them change the answer without going through the settings panel, and the panel is often
 * still mounted while they happen. So the *observed* window is written back into the store
 * rather than re-imposed on it; the rows then read as a description of what is on screen, and
 * that description is what the next launch restores.
 *
 * Deliberately one-way: nothing here resizes anything. Writing back what we just measured and
 * then applying it would be a loop with a rounding error in it.
 */
function observeWindow(): void {
	if (isFullscreen() || settings.get().video.fullscreen) return; // the screen is the size then
	const area = windowArea();
	const s = displayState();
	if (!area || !s) return;
	const [w, h] = s.windowSize;
	if (!w || !h) return;
	const aspect: AspectChoice = matchedAspectKey(w, h) ?? CUSTOM_ASPECT;
	const pct = percentOfScreen(w, ratioOf(aspect, w / h), area);
	const v = settings.get().video;
	if (v.aspect === aspect && v.sizePercent === pct) return;
	settings.set({ video: { aspect, sizePercent: pct } });
}

export function initVideo(): void {
	controller.initVideo(); // frame cap, displayId, fullscreen, and the listeners that keep them true

	// Pin the shape on first run, so the row never opens on a blank and the stored value stops
	// depending on which monitor the game happens to be started on next time.
	if (hasDisplayControl() && !settings.get().video.aspect) {
		settings.set({ video: { aspect: chosenAspect() } });
	}
	applySize(settings.get().video);
	onDisplayChange(observeWindow);
	// Fullscreen moves the size between the two halves — window while windowed, render size while
	// fullscreen — so every change of it, ours or Alt+Enter's, has to re-apply. The controller's
	// own listener is registered first (initVideo above) and has already put the new state in the
	// store, which is what applySize reads.
	onFullscreenChange(() => applySize(settings.get().video));
}
