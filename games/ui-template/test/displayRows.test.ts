// The display options are electron-only by contract: a browser tab cannot pick a monitor,
// resize its window or tell the GPU how to pace frames, so offering the rows there would be a
// lie. This mounts the game with a fake shell under it and checks both halves of that — the
// rows are present with a shell, absent without one, and the ones that depend on the machine
// (Screen, Max refresh) follow what the shell reports.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { UIMaster } from 'domgameui';
import type { DisplayState } from 'platform_env';

let mountGame: (container: HTMLDivElement) => Promise<void>;

const flush = () => new Promise((r) => setTimeout(r, 0));
const settle = () => new Promise((r) => setTimeout(r, 1200));

const two: DisplayState['displays'] = [
	{
		id: 11,
		label: 'Acer, 27"',
		width: 2560,
		height: 1440,
		workWidth: 2560,
		workHeight: 1440,
		refreshRate: 120,
		scaleFactor: 1,
		primary: true,
	},
	// no label at all: some platforms report none, and then the row must fall back to a number
	{
		id: 22,
		label: '',
		width: 1920,
		height: 1080,
		workWidth: 1920,
		workHeight: 1080,
		refreshRate: 60,
		scaleFactor: 1,
		primary: false,
	},
];

let state: DisplayState = {
	displays: two,
	currentDisplayId: 11,
	fullscreen: false,
	windowSize: [1280, 720],
	vsync: true,
	vsyncPending: true,
};
const listeners = new Set<(s: DisplayState) => void>();

/** Push a change the way the electron main process does (monitor unplugged, Alt+Enter, …). */
function push(patch: Partial<DisplayState>) {
	state = { ...state, ...patch };
	for (const cb of listeners) cb(state);
}

function installShell() {
	(window as { __SHELL__?: string }).__SHELL__ = 'electron';
	(window as { __SHELL_API__?: unknown }).__SHELL_API__ = {
		quit: () => {},
		display: {
			state: () => state,
			onChange: (cb: (s: DisplayState) => void) => {
				listeners.add(cb);
				return () => listeners.delete(cb);
			},
			setWindowSize: () => {},
			setFullscreen: (on: boolean) => push({ fullscreen: on }),
			moveToDisplay: (id: number) => push({ currentDisplayId: id }),
			setVsync: (on: boolean) => push({ vsyncPending: on }),
		},
	};
}

async function openPanel() {
	const panel = document.createElement('g2-settings') as HTMLElement & { close(): Promise<void> };
	await UIMaster.instance.showPanel(panel as never);
	await flush();
	return panel;
}

const val = (panel: HTMLElement, sel: string) => (panel.querySelector(sel) as unknown as { value: string })?.value;

describe('display settings rows', () => {
	beforeAll(async () => {
		localStorage.clear();
		UIMaster._resetForTest();
		(globalThis as { Document?: unknown }).Document = document.constructor;
		installShell(); // before the import: initVideo() reads the shell during mountGame
		({ mountGame } = await import('../src/index'));

		const container = document.createElement('div');
		document.body.appendChild(container);
		await mountGame(container as HTMLDivElement);
		await settle();
	});

	afterAll(() => {
		delete (window as { __SHELL__?: string }).__SHELL__;
		delete (window as { __SHELL_API__?: unknown }).__SHELL_API__;
	});

	it('offers resolution, v-sync, screen and max refresh under a native shell', async () => {
		const panel = await openPanel();
		expect(panel.querySelector('g2-select[name=res]')).toBeTruthy();
		expect(panel.querySelector('g2-check[name=vsync]')).toBeTruthy();
		expect(panel.querySelector('g2-select[name=screen]')).toBeTruthy();
		expect(panel.querySelector('g2-select[name=fps]')).toBeTruthy();
		await panel.close();
	});

	it('caps the refresh choices at the current screen and starts on it', async () => {
		const panel = await openPanel();
		const fps = panel.querySelector('g2-select[name=fps]') as unknown as { optionArray: string[]; value: string };
		expect(fps.optionArray).toEqual(['60 Hz', '90 Hz', '120 Hz']); // 120Hz screen, 60 is the floor
		expect(fps.value).toBe('120 Hz'); // 0 stored = the screen's own rate
		await panel.close();
	});

	it('shows each screen by its real name, and marks the one the window is on', async () => {
		const panel = await openPanel();
		const screen = panel.querySelector('g2-select[name=screen]') as unknown as {
			optionArray: string[];
			value: string;
		};
		// first screen: the OS name, with the comma (the option separator) stripped out;
		// second: no name reported, so a plain numbered fallback instead of a blank row
		expect(screen.optionArray).toEqual(['1. Acer 27"', 'Display 2']);
		expect(screen.value).toBe('1. Acer 27"');
		await panel.close();
	});

	it('drops the refresh row on a screen whose own rate is the only choice', async () => {
		push({ displays: [{ ...two[0], refreshRate: 60 }], currentDisplayId: 11 });
		const panel = await openPanel();
		expect(panel.querySelector('g2-select[name=fps]')).toBeNull();
		expect(panel.querySelector('g2-select[name=res]')).toBeTruthy(); // the rest stays
		await panel.close();
		push({ displays: two, currentDisplayId: 11 });
	});

	it('drops the screen row again when the second monitor is unplugged', async () => {
		const panel = await openPanel();
		push({ displays: [two[0]], currentDisplayId: 11 });
		await flush();
		expect(panel.querySelector('g2-select[name=screen]')).toBeNull();
		expect(panel.querySelector('g2-select[name=fps]')).toBeTruthy(); // the rest stays
		push({ displays: two });
		await flush();
		await panel.close();
	});

	// Wayland: two screens, but the compositor places windows and the app may not — so picking one
	// would do nothing at all. The shell says so and the row goes rather than lying.
	it('drops the screen row where the shell cannot place its own window', async () => {
		push({ canPlaceWindow: false });
		const panel = await openPanel();
		expect(panel.querySelector('g2-select[name=screen]')).toBeNull();
		expect(panel.querySelector('g2-select[name=res]')).toBeTruthy(); // sizing still works there
		await panel.close();
		push({ canPlaceWindow: true });
	});

	it('asks for a restart only while the running v-sync differs from the chosen one', async () => {
		const panel = await openPanel();
		expect(panel.textContent).not.toContain('Restart');
		(panel.querySelector('g2-check[name=vsync]') as unknown as { value: boolean }).value = false;
		await flush();
		expect(val(panel, 'g2-check[name=vsync]')).toBeFalsy();
		expect(panel.textContent).toContain('Restart');
		push({ vsyncPending: true }); // toggled back
		await flush();
		expect(panel.textContent).not.toContain('Restart');
		await panel.close();
	});

	it('mirrors a fullscreen change made outside the game (the shell Alt+Enter)', async () => {
		const panel = await openPanel();
		expect(val(panel, 'g2-check[name=fs]')).toBeFalsy();
		push({ fullscreen: true });
		await flush();
		expect((panel.querySelector('g2-check[name=fs]') as unknown as { value: boolean }).value).toBe(true);
		push({ fullscreen: false });
		await flush();
		await panel.close();
	});
});
