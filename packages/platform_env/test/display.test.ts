// The display half of platform_env: what a game sees with a native shell under it, and what
// it must see without one (web/pwa) — hasDisplayControl() false, so the display options are
// never offered, and fullscreen falls back to the Fullscreen API.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
	canPlaceWindow,
	hasDisplayControl,
	displayState,
	onDisplayChange,
	onFullscreenChange,
	isFullscreen,
	setFullscreen,
	setWindowSize,
	moveToDisplay,
	setVsync,
	windowShape,
	fitsWindowShape,
	type DisplayState,
} from '../src/index';

const STATE: DisplayState = {
	displays: [
		{
			id: 1,
			label: 'Main',
			width: 1920,
			height: 1080,
			workWidth: 1920,
			workHeight: 1080,
			refreshRate: 144,
			scaleFactor: 1,
			primary: true,
		},
		{
			id: 2,
			label: 'Side',
			width: 1280,
			height: 1024,
			workWidth: 1280,
			workHeight: 1024,
			refreshRate: 60,
			scaleFactor: 1,
			primary: false,
		},
	],
	currentDisplayId: 1,
	fullscreen: false,
	windowSize: [1280, 720],
	vsync: true,
	vsyncPending: true,
};

/** Stand-in for what an electron preload exposes; mirrors its push-on-change behaviour. */
function fakeShell(initial: DisplayState = STATE) {
	let state = { ...initial };
	const listeners = new Set<(s: DisplayState) => void>();
	const push = (patch: Partial<DisplayState>) => {
		state = { ...state, ...patch };
		for (const cb of listeners) cb(state);
	};
	const api = {
		state: () => state,
		onChange: (cb: (s: DisplayState) => void) => {
			listeners.add(cb);
			return () => listeners.delete(cb);
		},
		setWindowSize: vi.fn(),
		setFullscreen: vi.fn((on: boolean) => push({ fullscreen: on })),
		moveToDisplay: vi.fn(),
		setVsync: vi.fn((on: boolean) => push({ vsyncPending: on })),
	};
	(window as { __SHELL_API__?: unknown }).__SHELL_API__ = { quit: () => {}, display: api };
	return { api, push };
}

/** happy-dom ships no Fullscreen API, so the web fallback needs the method planted by hand. */
function stubRequestFullscreen() {
	const request = vi.fn().mockResolvedValue(undefined);
	Object.defineProperty(document.documentElement, 'requestFullscreen', { value: request, configurable: true });
	return request;
}

beforeEach(() => {
	delete (window as { __SHELL_API__?: unknown }).__SHELL_API__;
});
afterEach(() => {
	delete (window as { __SHELL_API__?: unknown }).__SHELL_API__;
	Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
	vi.restoreAllMocks();
});

describe('without a native shell (web / pwa)', () => {
	it('reports no display control and no state', () => {
		expect(hasDisplayControl()).toBe(false);
		expect(displayState()).toBeUndefined();
	});

	it('claims window placement, since nothing here refuses it', () => {
		expect(canPlaceWindow()).toBe(true);
	});

	it('window calls are no-ops rather than throwing', () => {
		expect(() => {
			setWindowSize(1920, 1080);
			moveToDisplay(2);
			setVsync(false);
		}).not.toThrow();
	});

	it('fullscreen falls back to the Fullscreen API', () => {
		const request = stubRequestFullscreen();
		expect(isFullscreen()).toBe(false);
		setFullscreen(true);
		expect(request).toHaveBeenCalled();
	});

	it('onFullscreenChange listens to the document and unsubscribes', () => {
		const cb = vi.fn();
		const off = onFullscreenChange(cb);
		document.dispatchEvent(new Event('fullscreenchange'));
		expect(cb).toHaveBeenCalledTimes(1);
		off();
		document.dispatchEvent(new Event('fullscreenchange'));
		expect(cb).toHaveBeenCalledTimes(1);
	});
});

describe('with a native shell (electron / steam)', () => {
	it('exposes the shell state as-is', () => {
		fakeShell();
		expect(hasDisplayControl()).toBe(true);
		expect(displayState()?.displays).toHaveLength(2);
		expect(displayState()?.currentDisplayId).toBe(1);
	});

	it('forwards window calls to the shell', () => {
		const { api } = fakeShell();
		setWindowSize(1920, 1080);
		moveToDisplay(2);
		setVsync(false);
		expect(api.setWindowSize).toHaveBeenCalledWith(1920, 1080);
		expect(api.moveToDisplay).toHaveBeenCalledWith(2);
		expect(api.setVsync).toHaveBeenCalledWith(false);
	});

	// Wayland: the shell reports that it may not place its own window, and a screen row must not
	// be offered on the strength of there being two screens alone.
	it('reports window placement, defaulting to allowed when the shell is silent', () => {
		const { push } = fakeShell();
		expect(canPlaceWindow()).toBe(true); // STATE says nothing about it
		push({ canPlaceWindow: false });
		expect(canPlaceWindow()).toBe(false);
		push({ canPlaceWindow: true });
		expect(canPlaceWindow()).toBe(true);
	});

	it('v-sync only changes what the next launch will use', () => {
		fakeShell();
		setVsync(false);
		// The session keeps running with the switch it started with — that is what the UI
		// compares to know it should ask for a restart.
		expect(displayState()?.vsync).toBe(true);
		expect(displayState()?.vsyncPending).toBe(false);
	});

	it('fullscreen goes through the window, not the document', () => {
		const { api } = fakeShell();
		const request = stubRequestFullscreen();
		setFullscreen(true);
		expect(api.setFullscreen).toHaveBeenCalledWith(true);
		expect(request).not.toHaveBeenCalled();
		expect(isFullscreen()).toBe(true);
	});

	it('onFullscreenChange reports a change made outside the game (Alt+Enter)', () => {
		const { push } = fakeShell();
		const cb = vi.fn();
		const off = onFullscreenChange(cb);
		push({ fullscreen: true }); // the shell's own hotkey
		expect(cb).toHaveBeenCalledWith(true);
		// unrelated pushes must not look like a fullscreen change
		push({ currentDisplayId: 2 });
		expect(cb).toHaveBeenCalledTimes(1);
		off();
		push({ fullscreen: false });
		expect(cb).toHaveBeenCalledTimes(1);
	});

	it('onDisplayChange sees monitors coming and going', () => {
		const { push } = fakeShell();
		const cb = vi.fn();
		onDisplayChange(cb);
		push({ displays: [STATE.displays[0]] });
		expect(cb.mock.lastCall?.[0].displays).toHaveLength(1);
	});
});

// The electron shells refuse to let their window be smaller than 1280x800, squarer than 16:10
// or wider than 21:9, and report those limits here so the game can stop offering sizes the
// window would only snap away from. Web constrains nothing, and must not pretend otherwise.
describe('window shape', () => {
	const SHAPE = { minWidth: 1280, minHeight: 800, minAspect: 16 / 10, maxAspect: 21 / 9 };

	it('is undefined without a shell, and every size fits', () => {
		expect(windowShape()).toBeUndefined();
		expect(fitsWindowShape(320, 240)).toBe(true);
	});

	it('is whatever the shell reports', () => {
		fakeShell({ ...STATE, windowShape: SHAPE });
		expect(windowShape()).toEqual(SHAPE);
	});

	it('a shell that reports no shape still constrains nothing', () => {
		fakeShell();
		expect(windowShape()).toBeUndefined();
		expect(fitsWindowShape(640, 480)).toBe(true);
	});

	it('accepts the corners of the band exactly', () => {
		fakeShell({ ...STATE, windowShape: SHAPE });
		expect(fitsWindowShape(1280, 800)).toBe(true); // the minimum, and exactly 16:10
		expect(fitsWindowShape(2520, 1080)).toBe(true); // exactly 21:9
	});

	it('rejects too small, too tall and too wide', () => {
		fakeShell({ ...STATE, windowShape: SHAPE });
		expect(fitsWindowShape(1280, 720)).toBe(false); // under the minimum height
		expect(fitsWindowShape(1024, 800)).toBe(false); // under the minimum width
		expect(fitsWindowShape(1600, 1200)).toBe(false); // 4:3 — squarer than 16:10
		expect(fitsWindowShape(3840, 1080)).toBe(false); // 32:9 — wider than 21:9
	});
});
