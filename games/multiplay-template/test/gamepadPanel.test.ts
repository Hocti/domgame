// The gamepad panel: a list of what is plugged in, and you pick one by pressing confirm on it.
//
// The list is the pad's own name against a number of the panel's own making (1..4) — the mixed
// index controlwrap uses (100..103) is plumbing, and no player should be shown it. The press is
// the choice because three identical pads make three identical rows: pressing is the only way
// to say *this* one, the one in your hands. Confirm and only confirm, so that start and cancel
// are still free to be the way out — a player holding a pad and nothing else must be able to
// leave a screen they can only enter with a pad.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { ControlWrap, GamepadMaster } from 'controlwrap';
import { initGameI18n } from '../src/i18n';
import { initInput } from '../src/input';
import { GamepadPanel } from '../src/screens/GamepadPanel';
import '../src/components';

const settle = () => new Promise((r) => setTimeout(r, 600));

const panel = () =>
	document.querySelector('app-gamepad-config') as HTMLElement & {
		close(): Promise<void>;
		captureInput(ip: { ui_tap: string[]; ui_pressing: string[]; ui_repeat: string[] }): boolean;
	};

/** One frame carrying a single UI tap, as controlwrap would deliver it. */
const tap = (button: string) => ({ ui_tap: [button], ui_pressing: [], ui_repeat: [] });

/** Resolves the "press a button on it" listen with a local gamepad index. */
let pick: (local: number) => void = () => {};
let devices = [0, 1, 100, 101];

async function open() {
	void GamepadPanel.open();
	await settle();
}

describe('gamepad panel', () => {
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
		cw.getIndexs = () => devices;
		cw.getName = (i: number) => (i === 100 ? 'Xbox Wireless Controller' : i === 101 ? 'DualSense' : 'Keyboard');
		cw.getMappableKeys = () => ({ buttons: ['boost', 'brake'], optional: [] });
		cw.getAllMapping = () => ({ boost: 'a', brake: 'b' });
		cw.getDeviceInfo = () => ({ device: '054c:0ce6', xinput: true });
		cw.resetDefault = vi.fn();

		const pads = GamepadMaster.getInstance() as unknown as Record<string, unknown>;
		pads.listenControllerIndexFromKeys = () => new Promise<number>((resolve) => (pick = resolve));
		pads.cancelListen = vi.fn();
	});

	beforeEach(() => {
		devices = [0, 1, 100, 101];
	});

	afterEach(async () => {
		await UIMaster.instance.closeAllPanel();
	});

	it('lists the connected pads by name, numbered from one — never the internal index', async () => {
		await open();
		const text = panel().textContent?.replace(/\s+/g, ' ') ?? '';
		expect(text).toContain('1 Xbox Wireless Controller');
		expect(text).toContain('2 DualSense');
		expect(text).not.toContain('100'); // the mixed index stays inside
		// the two keyboard seats in the device list are not gamepads and are not listed
		expect(panel().querySelectorAll('app-keybtn').length).toBe(0);
		expect(text).toContain('Press confirm on the gamepad');
	});

	it('opens the pad you press, not the one the cursor is on', async () => {
		await open();
		pick(1); // a button on the second pad
		await settle();

		expect(panel().textContent?.replace(/\s+/g, ' ')).toContain('2. DualSense');
		// its mapping rows, and the two buttons that were four rows of profile UI before
		expect(panel().querySelectorAll('app-keybtn').length).toBe(2);
		expect((panel().querySelector('app-keybtn') as unknown as { controllerIndex: number }).controllerIndex).toBe(
			101
		);
		expect(panel().querySelector('app-btn[name=profiles]')).toBeTruthy();
		expect(panel().querySelector('app-select[name=saveProf]')).toBeNull();
	});

	it('cancel steps back to the list before it closes the panel', async () => {
		await open();
		pick(0);
		await settle();
		expect(panel().querySelectorAll('app-keybtn').length).toBe(2);

		// right-click anywhere in the panel = cancel
		panel().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
		await settle();
		expect(panel()).toBeTruthy(); // still open — the first cancel only left the detail
		expect(panel().querySelectorAll('app-keybtn').length).toBe(0);
		expect(panel().textContent).toContain('Xbox Wireless Controller');

		panel().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
		await settle();
		expect(panel()).toBeNull();
	});

	// Every way out has to be reachable from the thing you are holding. A player with nothing
	// but a pad was trapped here: any button opened a pad's detail (including the ones you would
	// leave with), and neither Escape nor the close button did anything at all.
	it('start closes the picker — the way out a pad can always reach', async () => {
		await open();
		panel().captureInput(tap('escape'));
		await settle();
		expect(panel()).toBeNull();
	});

	it('cancel closes the picker too, and so does the mouse close button', async () => {
		await open();
		panel().captureInput(tap('cancel'));
		await settle();
		expect(panel()).toBeNull();

		await open();
		(panel().querySelector('dgu-mouse-close') as HTMLElement).click();
		await settle();
		expect(panel()).toBeNull();
	});

	it('the ✕ closes the panel from the detail view, rather than stepping back to the list', async () => {
		await open();
		pick(0);
		await settle();
		(panel().querySelector('dgu-mouse-close') as HTMLElement).click();
		await settle();
		expect(panel()).toBeNull();
	});

	it('start closes the whole panel from the detail view, not just one step back', async () => {
		await open();
		pick(0);
		await settle();
		panel().captureInput(tap('escape'));
		await settle();
		expect(panel()).toBeNull();
	});

	// The pause menu already knows which pad it is talking about — the one that pressed start —
	// so it opens that pad's rows directly. Making the player press confirm again to prove which
	// pad they hold would be asking a question they have just answered.
	it('opens straight onto one pad when the caller names it, and cancel then leaves', async () => {
		void GamepadPanel.open(101);
		await settle();
		expect(panel().textContent?.replace(/\s+/g, ' ')).toContain('2. DualSense');
		expect(panel().querySelectorAll('app-keybtn').length).toBe(2);

		// no picker behind this view: one cancel is the whole way out
		panel().captureInput(tap('cancel'));
		await settle();
		expect(panel()).toBeNull();
	});

	it('says so rather than showing empty rows when nothing is plugged in', async () => {
		devices = [0];
		await open();
		expect(panel().textContent).toContain('No gamepad is connected.');
	});

	// One pad is the common case, and the picker has nothing to ask about it: the list can only
	// show that pad, and the press can only choose it. So it goes straight to the rows.
	it('skips the picker entirely when only one pad is plugged in', async () => {
		devices = [0, 1, 100];
		await open();
		const text = panel().textContent?.replace(/\s+/g, ' ') ?? '';
		expect(text).toContain('1. Xbox Wireless Controller');
		expect(text).not.toContain('Press confirm on the gamepad');
		expect(panel().querySelectorAll('app-keybtn').length).toBe(2);
	});

	// ...and having skipped it, cancel must leave rather than step back into a one-row list that
	// was never shown — the way out has to be the same one the player came in by.
	it('cancel closes outright from a pad it picked itself', async () => {
		devices = [0, 1, 100];
		await open();
		panel().captureInput(tap('cancel'));
		await settle();
		expect(panel()).toBeNull();
	});
});
