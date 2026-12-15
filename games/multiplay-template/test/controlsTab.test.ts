// The Controls tab is a chooser, not the mapping list itself: pick keyboard or gamepad and the
// rows open in a sub-modal over the settings panel. This pins that split (the tab must not grow
// remap rows again), the rule that decides whether the keyboard side is offered at all, and the
// tab bar's own switch keys, which name the real binding for whatever device was last used.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { ControlWrap } from 'controlwrap';
import { KEYBOARD_FONT_FAMILY, glyphChar, kbGlyphChar } from 'gamepad_fonts';
import { initGameI18n } from '../src/i18n';
import { initInput, lastDeviceKind, keyboardEverUsed } from '../src/input';
import { settings, DEFAULT_SETTINGS } from '../src/store/settings';
import '../src/components';
import '../src/screens/SettingsPanel';
import '../src/screens/KeyboardPanel';
import '../src/screens/GamepadPanel';

const settle = () => new Promise((r) => setTimeout(r, 600));

/** The settings panel, opened for real (it animates, hence the settle). */
async function openSettings() {
	const panel = document.createElement('app-settings') as HTMLElement & { close(): Promise<void> };
	await UIMaster.instance.showPanel(panel as never);
	await settle();
	return panel;
}

const controlsTab = (panel: HTMLElement) =>
	[...panel.querySelectorAll('app-tabs > div')].find((d) => d.getAttribute('title')?.length) as HTMLElement;

vi.mock('platform_env', async (orig) => ({
	...(await orig<Record<string, unknown>>()),
	isMobileDevice: () => mobile,
}));
let mobile = false;

describe('controls tab', () => {
	beforeAll(async () => {
		localStorage.clear();
		(globalThis as { Document?: unknown }).Document = document.constructor;
		initGameI18n();
		initInput(); // real controlwrap setup — it is what subscribes to the device-kind event
		UIMaster._resetForTest();
		const div = document.createElement('div');
		document.body.appendChild(div);
		UIMaster.create(div as HTMLDivElement);

		// two keyboard seats + one pad, so both sub-modals have something to show
		const cw = ControlWrap.getInstance() as unknown as Record<string, unknown>;
		cw.getIndexs = () => [0, 1, 100];
		cw.getName = (i: number) => (i < 100 ? `Keyboard ${i + 1}` : 'Xbox Pad');
		cw.getMappableKeys = (i: number) =>
			i < 100
				? { buttons: ['up', 'down', 'boost'], optional: [] }
				: { buttons: ['boost', 'brake'], optional: [] };
		cw.getAllMapping = (i: number) =>
			i === 1 ? { up: 'KeyI', boost: 'Semicolon' } : { up: 'KeyW', boost: 'KeyF' };
		cw.getDeviceInfo = () => ({ device: 'test-device', xinput: false });
		cw.setPlayerCountFromKeyboard = vi.fn();
		cw.resetDefault = vi.fn();
	});

	afterEach(async () => {
		mobile = false;
		await UIMaster.instance.closeAllPanel();
		settings.set({ controls: { keyboardPlayers: DEFAULT_SETTINGS.controls.keyboardPlayers } });
	});

	it('offers a device choice instead of the remap rows', async () => {
		const panel = await openSettings();
		const tab = controlsTab(panel);
		expect(panel.querySelector('app-btn[name=cfgKeyboard]')).toBeTruthy();
		expect(panel.querySelector('app-btn[name=cfgGamepad]')).toBeTruthy();
		// the rows that moved out must not be in the tab any more — including the seat count,
		// which now lives at the top of the keyboard panel, where the seats are
		expect(tab?.querySelector('app-keybtn')).toBeFalsy();
		expect(panel.querySelector('app-select[name=kbPlayers]')).toBeFalsy();
	});

	it('opens the keyboard mapping in a sub-modal over the settings panel', async () => {
		const panel = await openSettings();
		panel.querySelector('app-btn[name=cfgKeyboard]')?.dispatchEvent(new CustomEvent('callback'));
		await settle();

		const sub = document.querySelector('app-keyboard-config') as HTMLElement & { close(): Promise<void> };
		expect(sub).toBeTruthy();
		expect(document.querySelector('app-settings')).toBeTruthy(); // still there, underneath

		await sub.close();
		expect(document.querySelector('app-keyboard-config')).toBeNull();
	});

	it('opens the gamepad picker in a sub-modal of its own', async () => {
		const panel = await openSettings();
		panel.querySelector('app-btn[name=cfgGamepad]')?.dispatchEvent(new CustomEvent('callback'));
		await settle();

		const sub = document.querySelector('app-gamepad-config') as HTMLElement & { close(): Promise<void> };
		expect(sub).toBeTruthy();
		expect(document.querySelector('app-settings')).toBeTruthy();
		await sub.close();
	});

	it('locks the gamepad row when nothing is plugged in', async () => {
		const cw = ControlWrap.getInstance() as unknown as Record<string, unknown>;
		const before = cw.getIndexs as () => number[];
		cw.getIndexs = () => [0]; // keyboard only
		const panel = await openSettings();
		expect((panel.querySelector('app-btn[name=cfgGamepad]') as unknown as { lock: boolean }).lock).toBe(true);
		expect((panel.querySelector('app-btn[name=cfgKeyboard]') as unknown as { lock: boolean }).lock).toBe(false);
		cw.getIndexs = before;
	});

	// A phone or tablet has no keys to remap and no couch of four sharing a board, so the whole
	// keyboard side is dropped there — but "touch device" is not "no keyboard": one paired and
	// pressed brings it back for the rest of the run.
	it('hides the keyboard row on a touch device, until a keyboard is actually used', async () => {
		mobile = true;
		const panel = await openSettings();
		expect(keyboardEverUsed()).toBe(false);
		expect(panel.querySelector('app-btn[name=cfgKeyboard]')).toBeFalsy();
		expect(panel.querySelector('app-btn[name=cfgGamepad]')).toBeTruthy(); // pads still count

		// one press on a keyboard, reported the way controlwrap reports it
		ControlWrap.getInstance().emit('changeLastInputIndex', { index: 0 });
		await settle();

		expect(keyboardEverUsed()).toBe(true);
		expect(panel.querySelector('app-btn[name=cfgKeyboard]')).toBeTruthy();
	});
});

describe('settings tab bar switch keys', () => {
	it('names the real binding for the device in use: Tab on a keyboard, LB/RB on a pad', async () => {
		const panel = await openSettings();
		const bar = panel.querySelector('app-tabs') as HTMLElement;
		// the switch keys bracket the tab buttons in the header row (not the tab body, which has
		// buttons of its own — every select carries a ◀ ▶ pair)
		const switchKeys = () => {
			const header = bar.firstElementChild as HTMLElement;
			return [...header.children].filter((el) => el.tagName === 'BUTTON') as HTMLElement[];
		};
		const [prev, next] = switchKeys();

		// default: keyboard — the Tab cap, on both sides (the tab list loops, so one key does both)
		expect(lastDeviceKind()).toBe('keyboard');
		expect(prev.innerHTML).toContain(KEYBOARD_FONT_FAMILY);
		expect(prev.textContent?.trim()).toBe(kbGlyphChar('Tab'));
		expect(next.textContent?.trim()).toBe(kbGlyphChar('Tab'));

		// a pad press flips both to the shoulder buttons controlwrap actually pairs to tab switching
		ControlWrap.getInstance().emit('changeLastInputIndex', { index: 100 });
		await settle();
		const [padPrev, padNext] = switchKeys();
		expect(padPrev.textContent?.trim()).toBe(glyphChar('lb'));
		expect(padNext.textContent?.trim()).toBe(glyphChar('rb'));

		ControlWrap.getInstance().emit('changeLastInputIndex', { index: 0 }); // back to keyboard
		await UIMaster.instance.closeAllPanel();
	});
});
