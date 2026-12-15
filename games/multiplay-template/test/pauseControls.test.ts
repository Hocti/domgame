// The pause menu's Controls entry: it opens *your* controls, not a device chooser.
//
// Whoever pressed start is the one standing at the menu, so a pad goes straight to its own
// mapping rows (the pad has already identified itself by pausing — the picker exists only to
// answer a question that is already answered here), and a keyboard gets the full seat grid,
// because Escape carries no seat and the four seats share one board anyway.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { ControlWrap, ControllerId, GamepadMaster } from 'controlwrap';
import { initGameI18n } from '../src/i18n';
import { initInput } from '../src/input';
import { PausePanel } from '../src/screens/PausePanel';
import type { GameScreen } from '../src/screens/GameScreen';
import '../src/components';

const settle = () => new Promise((r) => setTimeout(r, 600));

/** Just the two things PausePanel asks a GameScreen for. */
function fakeGame(pauser: number, name = 'DualSense'): GameScreen {
	return {
		pauser,
		pauserName: () => name,
		setPaused: () => {},
	} as unknown as GameScreen;
}

async function openPause(pauser: number): Promise<HTMLElement> {
	const p = document.createElement(PausePanel.tag) as PausePanel;
	p.game = fakeGame(pauser);
	void UIMaster.instance.showPanel(p as never);
	await settle();
	return p;
}

/** The pause menu's rows, in order: Resume · Controls · Settings · Quit. */
const rows = (p: HTMLElement) => Array.from(p.querySelectorAll('app-btn')) as HTMLElement[];

describe('pause menu → Controls', () => {
	beforeAll(() => {
		localStorage.clear();
		(globalThis as { Document?: unknown }).Document = document.constructor;
		initGameI18n();
		initInput();
		UIMaster._resetForTest();
		const div = document.createElement('div');
		document.body.appendChild(div);
		UIMaster.create(div as HTMLDivElement);

		const cw = ControlWrap.getInstance() as unknown as Record<string, unknown>;
		cw.getIndexs = () => [0, ControllerId.GAMEPAD_1, ControllerId.GAMEPAD_2];
		cw.getName = (i: number) => (i === ControllerId.GAMEPAD_2 ? 'DualSense' : 'Xbox Wireless Controller');
		cw.getMappableKeys = () => ({ buttons: ['boost', 'brake'], optional: [] });
		cw.getAllMapping = () => ({ boost: 'a', brake: 'b' });
		cw.getDeviceInfo = () => ({ device: '054c:0ce6', xinput: true });

		const pads = GamepadMaster.getInstance() as unknown as Record<string, unknown>;
		pads.listenControllerIndexFromKeys = () => new Promise<number>(() => {});
		pads.cancelListen = vi.fn();
	});

	afterEach(async () => {
		await UIMaster.instance.closeAllPanel();
	});

	it('says who stopped the game', async () => {
		const p = await openPause(ControllerId.GAMEPAD_2);
		expect(p.textContent?.replace(/\s+/g, ' ')).toContain('Paused by DualSense');
	});

	it('offers Controls between Resume and Settings', async () => {
		const p = await openPause(ControllerId.GAMEPAD_2);
		// the leading ▶ is the cursor caret app-btn draws for itself
		expect(rows(p).map((b) => b.textContent?.replace(/\s+/g, ' ').replace('▶ ', '').trim())).toEqual([
			'Resume',
			'Controls',
			'Settings',
			'Quit to menu',
		]);
	});

	it("opens the pausing pad's own mapping, with no picker in front of it", async () => {
		const p = await openPause(ControllerId.GAMEPAD_2);
		rows(p)[1].click();
		await settle();

		const sub = document.querySelector('app-gamepad-config') as HTMLElement;
		expect(sub).toBeTruthy();
		expect(sub.textContent?.replace(/\s+/g, ' ')).toContain('2. DualSense');
		expect(sub.querySelectorAll('app-keybtn').length).toBe(2); // the rows, not the pad list
	});

	it('opens the whole keyboard grid when a keyboard paused', async () => {
		const p = await openPause(ControllerId.SYSTEM);
		rows(p)[1].click();
		await settle();

		expect(document.querySelector('app-keyboard-config')).toBeTruthy();
		expect(document.querySelector('app-gamepad-config')).toBeNull();
	});
});
