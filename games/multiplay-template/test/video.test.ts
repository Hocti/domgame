// The display options are only as good as what they offer: a size the screen can actually give,
// a shape the window is allowed to take, a frame cap that stops at the screen's own rate — and,
// on web, none of the rows that need a real window. The frame cap itself is pinned here too,
// since a wrong one is invisible in a test run but very visible at 30fps.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import type { DisplayState } from 'platform_env';

/** What the electron/steam shells report (their windowShape.ts WINDOW_SHAPE). */
const SHAPE: DisplayState['windowShape'] = {
	minWidth: 1280,
	minHeight: 800,
	minAspect: 4 / 3,
	maxAspect: 21 / 9,
	aspects: [4 / 3, 16 / 10, 16 / 9, 21 / 9],
};

const state = (patch: Partial<DisplayState> = {}): DisplayState => ({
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
	],
	currentDisplayId: 1,
	fullscreen: false,
	windowSize: [1536, 864],
	vsync: true,
	vsyncPending: true,
	windowShape: SHAPE,
	...patch,
});

/** Pretend an electron preload is under us (or, with `undefined`, that none is). */
function shell(s: DisplayState | undefined) {
	if (!s) {
		delete (window as { __SHELL_API__?: unknown }).__SHELL_API__;
		return;
	}
	(window as { __SHELL_API__?: unknown }).__SHELL_API__ = {
		quit: () => {},
		display: {
			state: () => s,
			onChange: () => () => {},
			setWindowSize: vi.fn(),
			setFullscreen: vi.fn(),
			moveToDisplay: vi.fn(),
			setVsync: vi.fn(),
		},
	};
}

/** The spies inside the pretend preload, for asserting what the game asked the shell to do. */
const windowApi = () =>
	(window as unknown as { __SHELL_API__: { display: Record<string, ReturnType<typeof vi.fn>> } }).__SHELL_API__
		.display;

let video: typeof import('../src/video');
let settings: (typeof import('../src/store/settings'))['settings'];

beforeEach(async () => {
	shell(undefined);
	video = await import('../src/video');
	settings = (await import('../src/store/settings')).settings;
	settings.set({ video: { aspect: '', sizePercent: 80, fullscreen: false } });
});
afterEach(() => shell(undefined));

const screen = (width: number, height: number) => ({
	displays: [{ ...state().displays[0]!, width, height, workWidth: width, workHeight: height }],
});

describe('size and shape rows', () => {
	it('do not exist on web: the page is already the size the player chose', () => {
		expect(video.aspectOptions()).toEqual([]);
		expect(video.sizeAtCurrentPercent()).toBeUndefined();
	});

	it('offer the four shapes plus the reading the window may drift into', () => {
		shell(state());
		expect(video.aspectOptions()).toEqual(['4:3', '16:10', '16:9', '21:9', 'custom']);
	});

	// 4:3 needs 1280x960 and 21:9 needs 1866x800 — neither exists on a 1600x900 panel, and a
	// shape the window could only hang off the screen in is not a choice.
	it('drop a shape whose own minimum will not fit this screen', () => {
		shell(state(screen(1600, 900)));
		expect(video.aspectOptions()).toEqual(['16:10', '16:9', 'custom']);
	});

	it('default to the shape of the screen itself, until the player picks one', () => {
		shell(state());
		expect(video.chosenAspect()).toBe('16:9'); // a 1920x1080 monitor
		shell(state(screen(2560, 1600)));
		expect(video.chosenAspect()).toBe('16:10');
	});

	it('turn a percentage into the box it means: 100% is the whole screen', () => {
		shell(state());
		settings.set({ video: { aspect: '16:9', sizePercent: 100 } });
		expect(video.sizeAtCurrentPercent()).toEqual([1920, 1080]);
		settings.set({ video: { sizePercent: 75 } });
		expect(video.sizeAtCurrentPercent()).toEqual([1440, 810]);
	});

	// The shell keeps a window off the taskbar, so a percentage of the whole screen has a top it
	// can never reach: the row offered 100%, the window came back smaller, and the row followed it.
	it('measure the window against the area a window may cover, and fullscreen against the screen', () => {
		const display = { ...state().displays[0]!, workHeight: 1040 };
		shell(state({ displays: [display], windowSize: [1849, 1040] }));
		settings.set({ video: { aspect: '16:9', sizePercent: 100 } });
		expect(video.sizeAtCurrentPercent()).toEqual([1849, 1040]);
		expect(video.fullscreenSize()).toEqual([1920, 1080]);
	});

	it('measure that percentage against the shape, not against the screen', () => {
		shell(state()); // 16:9 screen
		settings.set({ video: { aspect: '4:3', sizePercent: 100 } });
		// The largest 4:3 box a 1920x1080 screen holds is 1440 wide, and 100% is that.
		expect(video.sizeAtCurrentPercent()).toEqual([1440, 1080]);
	});

	it('never go under the shell minimum, and start the row at the minimum window itself', () => {
		shell(state());
		settings.set({ video: { aspect: '21:9', sizePercent: 5 } });
		expect(video.sizeAtCurrentPercent()).toEqual([1866, 800]);
		// 1866 of the 1920-wide 21:9 box is 97%, and the step it sits on is 95 — the bottom of the
		// row is the smallest window, not the first one past it (which the player could not undo).
		expect(video.minSizePercent()).toBe(95);
		settings.set({ video: { sizePercent: 95 } });
		expect(video.sizeAtCurrentPercent()).toEqual([1866, 800]);
		settings.set({ video: { aspect: '16:9', sizePercent: 5 } });
		expect(video.minSizePercent()).toBe(70); // 1422/1920 = 74%
	});

	// A 1080p panel at 135% scaling is 1422x800 logical: one window of one shape, exactly. The
	// screen's own 16:9 is available (its minimum is 1422 wide, not 1423), and every shape there
	// has a single legal size — which is what the panel reads to drop the size slider entirely.
	it('leave a screen scaled down to the minimum its own shape, at one size', () => {
		shell(state(screen(1422, 800)));
		expect(video.aspectOptions()).toEqual(['16:10', '16:9', 'custom']);
		settings.set({ video: { aspect: '16:9', sizePercent: 60 } });
		expect(video.minSizePercent()).toBe(100);
		expect(video.sizeAtCurrentPercent()).toEqual([1422, 800]);
	});
});

/**
 * Which of the two sizes a percentage lands on is the whole point of the rewrite — see the
 * header of src/video.ts. Getting it backwards is invisible in a test run and very visible as a
 * blurry game: a render size imposed on a window the player already sized means drawing at one
 * resolution and squeezing it into another.
 */
describe('where the size lands', () => {
	beforeEach(() => {
		UIMaster._resetForTest();
		UIMaster.create(document.createElement('div'));
	});

	it('windowed: the window is resized and the UI is left fluid', () => {
		shell(state());
		settings.set({ video: { aspect: '16:9', sizePercent: 75, fullscreen: false } });
		video.applyVideo(settings.get().video);

		expect(windowApi().setWindowSize).toHaveBeenCalledWith(1440, 810);
		expect(UIMaster.instance.fixSize).toBe(false);
	});

	// The percentage is the *window's* size and fullscreen has no window size to choose, so it
	// takes no part here: what is drawn is the largest box of the chosen shape the screen holds.
	// A share of the screen would only mean drawing smaller and scaling back up — same picture,
	// softer. The shape still counts, and is what letterboxes a 4:3 game on a 16:9 monitor.
	it('fullscreen: the shape alone gives the render size, and no window is resized', () => {
		shell(state({ fullscreen: true }));
		settings.set({ video: { aspect: '16:9', sizePercent: 75, fullscreen: true } });
		video.applyVideo(settings.get().video);

		expect(windowApi().setWindowSize).not.toHaveBeenCalled();
		expect(UIMaster.instance.fixSize).toBe(true);
		expect([UIMaster.instance.width, UIMaster.instance.height]).toEqual([1920, 1080]);
		expect(video.fullscreenSize()).toEqual([1920, 1080]);

		settings.set({ video: { aspect: '4:3', sizePercent: 40 } });
		video.applyVideo(settings.get().video);
		expect([UIMaster.instance.width, UIMaster.instance.height]).toEqual([1440, 1080]);
	});

	it('web: neither, ever — the page is the size the player chose', () => {
		settings.set({ video: { aspect: '16:9', sizePercent: 50, fullscreen: false } });
		video.applyVideo(settings.get().video);
		expect(UIMaster.instance.fixSize).toBe(false);
	});
});

describe('refresh options', () => {
	it('are empty when no shell can say what the screen does', () => {
		expect(video.refreshOptions()).toEqual([]);
	});

	it('stop at the screen refresh rate, which is also the top choice, and never dip below 60', () => {
		shell(state()); // 144Hz
		const opts = video.refreshOptions();
		expect(opts.at(-1)).toBe(144);
		expect(Math.max(...opts)).toBe(144);
		expect(opts).toEqual([60, 90, 120, 144]);
	});

	it('are empty on a plain 60Hz screen — its own rate is the only choice, so the row goes', () => {
		shell(state({ displays: [{ ...state().displays[0], refreshRate: 60 }] }));
		expect(video.refreshOptions()).toEqual([]);
	});

	it('a 75Hz screen still offers a real choice (60 or its own rate)', () => {
		shell(state({ displays: [{ ...state().displays[0], refreshRate: 75 }] }));
		expect(video.refreshOptions()).toEqual([60, 75]);
	});
});

describe('frame cap', () => {
	it('is uncapped by default and asking for the screen rate stays uncapped', () => {
		shell(state()); // 144Hz
		video.setFrameCap(0);
		expect(video.frameDue(0)).toBe(true);
		expect(video.frameDue(1)).toBe(true);
		video.setFrameCap(144);
		expect(video.frameDue(0)).toBe(true);
		expect(video.frameDue(1)).toBe(true);
	});

	it('draws ~60 frames a second out of a 144Hz stream when capped to 60', () => {
		shell(state());
		video.setFrameCap(60);
		let drawn = 0;
		// one second of 144Hz rAF ticks
		for (let i = 0; i < 144; i++) if (video.frameDue((i * 1000) / 144)) drawn++;
		expect(drawn).toBeGreaterThanOrEqual(59);
		expect(drawn).toBeLessThanOrEqual(61);
	});

	it('a 60Hz cap on a 60Hz stream drops nothing (the tolerance earns its keep)', () => {
		shell(state({ displays: [{ ...state().displays[0], refreshRate: 120 }] }));
		video.setFrameCap(60);
		let drawn = 0;
		for (let i = 0; i < 60; i++) if (video.frameDue(i * 16.66)) drawn++;
		expect(drawn).toBe(60);
	});

	it('resyncs after a long stall instead of catching up in a burst', () => {
		shell(state());
		video.setFrameCap(30);
		expect(video.frameDue(0)).toBe(true);
		expect(video.frameDue(5000)).toBe(true); // came back from a 5s freeze
		expect(video.frameDue(5001)).toBe(false); // no burst of owed frames
		expect(video.frameDue(5034)).toBe(true);
	});
});
