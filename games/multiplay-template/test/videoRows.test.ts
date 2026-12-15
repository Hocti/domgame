// The Video tab offers what the machine can actually do, and nothing else. Three rules that were
// each wrong in a way only a real desktop showed:
//
//   - the screen row needs somewhere to move *to* **and** a window that may be moved — under
//     Wayland it may not, and the row would do nothing when picked;
//   - the size row needs more than one size to be worth drawing — on a screen with room for
//     exactly one window it is a slider whose ends are the same value, which reads as jammed;
//   - picking a wider shape makes the window *bigger*, never smaller than the minimum it was
//     already at.
//
// The screens here are the ones that produced the reports: a 4K panel at 150% (2560x1440
// logical) and a 1080p one at 135% (1422x800 — the smallest window this game allows, exactly).
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import type { DisplayState } from 'platform_env';
import { initGameI18n } from '../src/i18n';
import { settings } from '../src/store/settings';
import '../src/components';
import '../src/screens/SettingsPanel';

const settle = () => new Promise((r) => setTimeout(r, 600));

const BIG = {
	id: 11,
	label: 'DP',
	width: 2560,
	height: 1440,
	workWidth: 2560,
	workHeight: 1440,
	refreshRate: 144,
	scaleFactor: 1.5,
	primary: true,
};
const SMALL = {
	id: 22,
	label: 'HDMI',
	width: 1422,
	height: 800,
	workWidth: 1422,
	workHeight: 800,
	refreshRate: 60,
	scaleFactor: 1.35,
	primary: false,
};

let state: DisplayState = {
	displays: [BIG, SMALL],
	currentDisplayId: BIG.id,
	fullscreen: false,
	windowSize: [1536, 864],
	vsync: true,
	vsyncPending: true,
	windowShape: {
		minWidth: 1280,
		minHeight: 800,
		minAspect: 4 / 3,
		maxAspect: 21 / 9,
		aspects: [4 / 3, 16 / 10, 16 / 9, 21 / 9],
	},
};

function push(patch: Partial<DisplayState>) {
	state = { ...state, ...patch };
}

const setWindowSize = vi.fn();

async function openSettings() {
	const panel = document.createElement('app-settings') as HTMLElement & { close(): Promise<void> };
	await UIMaster.instance.showPanel(panel as never);
	await settle();
	return panel;
}

const row = <T>(panel: HTMLElement, sel: string) => panel.querySelector(sel) as unknown as T | null;

describe('video rows', () => {
	beforeAll(() => {
		localStorage.clear();
		(globalThis as { Document?: unknown }).Document = document.constructor;
		initGameI18n();
		UIMaster._resetForTest();
		const div = document.createElement('div');
		document.body.appendChild(div);
		UIMaster.create(div as HTMLDivElement);
		(window as { __SHELL__?: string }).__SHELL__ = 'electron';
		(window as { __SHELL_API__?: unknown }).__SHELL_API__ = {
			quit: () => {},
			display: {
				state: () => state,
				onChange: () => () => {},
				setWindowSize,
				setFullscreen: vi.fn(),
				moveToDisplay: vi.fn(),
				setVsync: vi.fn(),
			},
		};
	});

	afterEach(async () => {
		await UIMaster.instance.closeAllPanel();
		push({ displays: [BIG, SMALL], currentDisplayId: BIG.id, canPlaceWindow: undefined });
		setWindowSize.mockClear();
	});

	afterAll(() => {
		delete (window as { __SHELL__?: string }).__SHELL__;
		delete (window as { __SHELL_API__?: unknown }).__SHELL_API__;
	});

	it('offers the screen row on a second monitor the window can be moved to', async () => {
		const panel = await openSettings();
		const screen = row<{ optionArray: string[] }>(panel, 'app-select[name=screen]');
		expect(screen).toBeTruthy();
		expect(screen?.optionArray).toEqual(['1. DP', '2. HDMI']);
	});

	it('drops it where the shell cannot place its own window (Wayland)', async () => {
		push({ canPlaceWindow: false });
		const panel = await openSettings();
		expect(panel.querySelector('app-select[name=screen]')).toBeNull();
		// Only placement is refused there — everything that merely resizes the window stays.
		expect(panel.querySelector('app-range[name=size]')).toBeTruthy();
		expect(panel.querySelector('app-select[name=aspect]')).toBeTruthy();
		expect(panel.querySelector('app-check[name=fs]')).toBeTruthy();
	});

	// The 1422x800 screen: 16:10 and its own 16:9 both fit, and each at one size only.
	it('drops the size slider on a screen with room for a single window size', async () => {
		push({ currentDisplayId: SMALL.id, windowSize: [1280, 800] });
		settings.set({ video: { aspect: '16:9', sizePercent: 60 } });
		const panel = await openSettings();
		expect(panel.querySelector('app-range[name=size]')).toBeNull();
		// The shape row stays — there are two of them — and the size is still stated in pixels.
		expect(row<{ optionArray: string[] }>(panel, 'app-select[name=aspect]')?.optionArray).toEqual([
			'16:10',
			'16:9',
			'Custom',
		]);
		expect(panel.textContent).toContain('1422');
		expect(panel.textContent).toContain('800');
	});

	// The size row is the *window's*: fullscreen has no window size to choose, so touching it
	// means "give me a window this big" and leaves fullscreen. The shape row does not — a shape
	// is still visible fullscreen, as the letterbox around what is drawn.
	it('leaves fullscreen when the size is changed, and stays in it for a shape', async () => {
		settings.set({ video: { aspect: '16:9', sizePercent: 100, fullscreen: true } });
		push({ fullscreen: true });
		const panel = await openSettings();

		row<{ value: string }>(panel, 'app-select[name=aspect]')!.value = '16:10';
		await settle();
		expect(settings.get().video.fullscreen).toBe(true);
		expect(settings.get().video.aspect).toBe('16:10');

		row<{ value: number }>(panel, 'app-range[name=size]')!.value = 75;
		await settle();
		expect(settings.get().video.fullscreen).toBe(false);
		expect(settings.get().video.sizePercent).toBe(75);
		expect(setWindowSize).toHaveBeenCalledWith(1728, 1080); // 75% of the 2304-wide 16:10 box

		push({ fullscreen: false });
		settings.set({ video: { fullscreen: false } });
	});

	// The report this came from: a window already at 1280x800 that was asked for a wider shape and
	// came back at the minimum again. A wider shape needs a wider minimum, so it has to grow.
	it('grows the window when a wider shape is picked at the minimum size', async () => {
		settings.set({ video: { aspect: '16:10', sizePercent: 5 } }); // clamped to the row's floor
		const panel = await openSettings();
		const size = row<{ value: number; min: number }>(panel, 'app-range[name=size]');
		expect(size?.value).toBe(size?.min); // the bottom step *is* the 1280x800 window
		setWindowSize.mockClear();

		const aspect = row<{ value: string }>(panel, 'app-select[name=aspect]');
		aspect!.value = '21:9'; // a DguSelector write dispatches its own callback
		await settle();

		expect(setWindowSize).toHaveBeenCalledWith(1866, 800);
		expect(settings.get().video.aspect).toBe('21:9');
	});
});
