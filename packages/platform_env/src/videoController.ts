// Resolution / fullscreen / screen / frame-cap application — composed on top of this package's
// raw display primitives (hasDisplayControl, displayState, setWindowSize, …) so that every game
// on this stack doesn't hand-roll the same "apply video settings, keep the store honest
// afterwards" logic against them.
//
// Two things vary between games, so they are the only two knobs this factory takes:
//   - whether "resolution" also means the *render* size (a game that calls UIMaster.setSize, so
//     the UI itself is laid out at that resolution and contain-scaled into whatever space it
//     gets) or only the *window* size (a fluid UI that never resizes itself) — `setRenderSize`.
//   - what to offer on web, where there is no window to constrain the choice — `webResolutions`.
import {
	hasDisplayControl,
	displayState,
	fitsWindowShape,
	onDisplayChange,
	onFullscreenChange,
	isFullscreen,
	setFullscreen,
	setWindowSize,
	moveToDisplay,
} from './index';

export type VideoSettings<R extends string = string> = {
	/** Absent in a game that sizes itself some other way — see `resolutions` below. */
	resolution?: R;
	fullscreen: boolean;
	displayId: number;
	maxRefresh: number;
};

export type VideoStore<V> = {
	get(): { video: V };
	set(patch: { video: Partial<V> }): void;
};

export type VideoControllerOptions<R extends string, V extends VideoSettings<R>> = {
	store: VideoStore<V>;
	/**
	 * The sizes this game offers. **Omit it** and the controller stops owning size altogether —
	 * no render size, no window size, an empty `resolutionOptions()` — and keeps only the parts
	 * that are the same everywhere: the frame cap, the screen list, fullscreen and displayId.
	 * That is for a game whose settings say "how much of the screen" rather than "how many
	 * pixels" (see windowScale.ts); it applies its own sizing and lets this run the rest.
	 */
	resolutions?: readonly R[];
	/** Offered when there is no display control (web). Default: none — no window to fit a choice to. */
	webResolutions?: readonly R[];
	/** UIMaster.setSize or equivalent — omit when the UI is fluid and never resizes itself. */
	setRenderSize?: (w: number, h: number) => void;
};

function parseRes(res: string): [number, number] {
	const [w, h] = res.split('x').map(Number);
	return [w, h];
}

// 60 is the floor: below that the game looks broken, not "capped".
const REFRESH_STEPS = [60, 90, 120, 144, 165, 240];

export function makeVideoController<R extends string, V extends VideoSettings<R>>(
	opts: VideoControllerOptions<R, V>,
) {
	const { store, resolutions = [], webResolutions = [], setRenderSize } = opts;
	/** Does this controller own the size at all? See `resolutions`. */
	const sizes = resolutions.length > 0;

	function currentDisplay() {
		const s = displayState();
		return s?.displays.find((d) => d.id === s.currentDisplayId) ?? s?.displays[0];
	}

	/** Refresh rate of the current screen in Hz, 0 when unknown (web, or the OS won't say). */
	function screenRefresh(): number {
		return currentDisplay()?.refreshRate ?? 0;
	}

	/**
	 * Resolutions to offer. A native shell offers every size that fits the screen the window is
	 * on *and* that the window may actually take (the shell constrains its shape — see
	 * platform_env.windowShape). On web, whatever `webResolutions` says (empty by default: no
	 * window means no size to offer at all). Always at least one where a native shell is present:
	 * a size the window would immediately snap away from is not a choice, it is a trap.
	 */
	function resolutionOptions(): R[] {
		if (!sizes) return [];
		const d = currentDisplay();
		if (!d) return [...webResolutions];
		const fits = resolutions.filter((r) => {
			const [w, h] = parseRes(r);
			return w <= d.width && h <= d.height && fitsWindowShape(w, h);
		});
		if (fits.length) return [...fits];
		// Nothing qualifies (a screen smaller than the window's own minimum): offer the smallest
		// size the shell would allow rather than an empty row.
		const legal = resolutions.filter((r) => fitsWindowShape(...parseRes(r)));
		return [legal[0] ?? resolutions[0]];
	}

	/**
	 * Frame caps to offer, ending at the screen's own refresh rate. Empty — meaning the row is
	 * not worth showing — when that rate is unknown, or when the screen is slow enough that its
	 * own rate is the only choice left (a plain 60Hz monitor).
	 */
	function refreshOptions(): number[] {
		const hz = screenRefresh();
		if (!hz) return [];
		const opts = [...REFRESH_STEPS.filter((r) => r < hz), hz];
		return opts.length > 1 ? opts : [];
	}

	//frame cap=====================================================================
	// The rAF loop asks frameDue() and skips the frame when it isn't due.

	let minFrameMs = 0; // 0 = uncapped
	let lastFrame = 0;

	/** hz = 0 → uncapped. Anything at or above the screen's own rate is treated as uncapped. */
	function setFrameCap(hz: number): void {
		const screen = screenRefresh();
		const capped = hz > 0 && (!screen || hz < screen);
		minFrameMs = capped ? 1000 / hz : 0;
		lastFrame = 0;
	}

	/** True when this rAF tick should be drawn. */
	function frameDue(now: number): boolean {
		if (minFrameMs <= 0) return true;
		if (!lastFrame) {
			lastFrame = now;
			return true;
		}
		const elapsed = now - lastFrame;
		// A 1.5ms tolerance keeps a 60Hz cap on a 60Hz display from missing every other vsync.
		if (elapsed < minFrameMs - 1.5) return false;
		// Advance on the cap's own grid so the rate doesn't drift; resync after a long stall.
		lastFrame = elapsed > minFrameMs * 2 ? now : lastFrame + minFrameMs;
		return true;
	}

	//applying======================================================================

	function applyVideo(v: V): void {
		const size = sizes && v.resolution ? parseRes(v.resolution) : undefined;
		if (size) setRenderSize?.(...size);
		setFrameCap(v.maxRefresh);
		if (hasDisplayControl()) {
			if (v.displayId) moveToDisplay(v.displayId);
			// no-op while fullscreen — the screen decides the size then
			if (size) setWindowSize(...size);
		}
		if (isFullscreen() !== v.fullscreen) setFullscreen(v.fullscreen);
	}

	/**
	 * Apply what we can at boot and keep the store honest afterwards. Fullscreen is only forced
	 * where the shell can do it without a gesture (electron/steam); on web the browser would
	 * refuse, so the state is merely mirrored when the player triggers it themselves.
	 */
	function initVideo(): void {
		// The stored size may not be on offer in *this* shell — settings are shared between them,
		// and a native window has a minimum shape web knows nothing about. Reconcile first, so
		// the panel never opens showing a resolution that isn't in its own list.
		const offered = resolutionOptions();
		if (offered.length && !offered.includes(store.get().video.resolution as R)) {
			store.set({ video: { resolution: offered[0] } as Partial<V> });
		}

		const v = store.get().video;
		const size = sizes && v.resolution ? parseRes(v.resolution) : undefined;
		if (size) setRenderSize?.(...size);
		setFrameCap(v.maxRefresh);

		if (hasDisplayControl()) {
			if (v.displayId) moveToDisplay(v.displayId);
			if (size) setWindowSize(...size);
			if (v.fullscreen) setFullscreen(true);
			// The screen the window sits on is a fact, not a wish: remember wherever it ends up
			// (the player may just have dragged it), and re-derive the cap when the rate changes.
			onDisplayChange((s) => {
				if (s.currentDisplayId && store.get().video.displayId !== s.currentDisplayId) {
					store.set({ video: { displayId: s.currentDisplayId } as Partial<V> });
				}
				setFrameCap(store.get().video.maxRefresh);
			});
		}

		// Fullscreen changed behind our back (Esc, F11, Alt+Enter, the OS) → keep the row truthful.
		onFullscreenChange((on) => {
			if (store.get().video.fullscreen !== on) store.set({ video: { fullscreen: on } as Partial<V> });
		});
	}

	return { screenRefresh, resolutionOptions, refreshOptions, setFrameCap, frameDue, applyVideo, initVideo };
}
