// Keyboard/gamepad navigation through the settings panel, and the safety net under it.
//
// The bug this guards: switching the "Controller" row re-renders the panel with a different
// number of remap rows, but the <g2-scroll> around them never re-renders — so its cached
// uiChildren still held the rows lit-html had just detached. Walking down landed the cursor
// on one of those ghosts, UIMaster refused to activate an element that is not in the DOM, and
// activeComponent went undefined: from there no key or pad button did anything at all and the
// panel could only be driven with the mouse.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { ControlWrap, UIButton } from 'controlwrap';

let mountGame: (container: HTMLDivElement) => Promise<void>;

const flush = () => new Promise((r) => setTimeout(r, 0));
/** long enough for the menu float-in + panel transition (both freeze input while they play) */
const settle = () => new Promise((r) => setTimeout(r, 1200));

const press = (name: string) => ({ ui: { ui_tap: [name], ui_pressing: [], ui_repeat: [] } }) as never;
const active = () => (UIMaster.instance as unknown as { activeComponent?: HTMLElement }).activeComponent;
const label = (e?: HTMLElement | null) =>
	e ? `${e.tagName.toLowerCase()}/${e.getAttribute('name') ?? e.getAttribute('button-name')}` : 'none';

/** Open a freshly built settings panel over the (already mounted) menu. */
async function openSettings() {
	const panel = document.createElement('g2-settings');
	await UIMaster.instance.showPanel(panel as never);
	await flush();
	return panel;
}

async function tap(button: string) {
	UIMaster.instance.frameUpdate(press(button));
	await flush();
}

describe('settings panel navigation', () => {
	beforeAll(async () => {
		localStorage.clear();
		UIMaster._resetForTest();
		(globalThis as { Document?: unknown }).Document = document.constructor;
		({ mountGame } = await import('../src/index'));

		// A pad plugged in beside the keyboard: two entries in the Controller row, and the pad
		// exposes far fewer mappable buttons (no directions), so switching to it changes how
		// many remap rows the panel renders — which is what used to strand the cursor.
		const cw = ControlWrap.getInstance() as unknown as Record<string, unknown>;
		cw.getIndexs = () => [0, 100];
		cw.getName = (i: number) => (i === 0 ? 'Keyboard' : 'Pad');
		cw.getMappableKeys = (i: number) =>
			i === 0
				? { buttons: ['up', 'down', 'left', 'right', 'action'], optional: [] }
				: { buttons: ['action'], optional: [] };
		cw.getAllMapping = () => ({ action: 'a' });

		// mountGame owns the UIMaster singleton, so the game is mounted once for the file
		const container = document.createElement('div');
		document.body.appendChild(container);
		await mountGame(container as HTMLDivElement);
		await settle();
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		// the panel is rebuilt per test (suspendOnExit is false), so close whatever is open
		await UIMaster.instance.closeAllPanel();
		await flush();
	});

	it('keeps a live selection while walking the rows after a controller switch', async () => {
		const panel = await openSettings();

		await tap(UIButton.down); // Fullscreen
		await tap(UIButton.down); // Controller
		expect(label(active())).toBe('g2-select/ctrl');

		// switch to the pad: four remap rows are dropped from the DOM under the scroller
		await tap(UIButton.right);
		expect(panel.querySelectorAll('g2-keybtn').length).toBe(1);
		expect(label(active())).toBe('g2-select/ctrl');

		// every further press must land on a row that is still in the document
		const visited: string[] = [];
		for (let i = 0; i < 3; i++) {
			await tap(UIButton.down);
			const a = active();
			expect(a, `press ${i + 1} left nothing selected`).toBeTruthy();
			expect(a!.isConnected, `press ${i + 1} selected a detached row`).toBe(true);
			visited.push(label(a));
		}
		expect(visited).toEqual(['g2-keybtn/action', 'g2-btn/reset', 'g2-btn/reset']);

		// and back up again, through the rows the pad still has
		await tap(UIButton.up);
		expect(label(active())).toBe('g2-keybtn/action');
		await tap(UIButton.up);
		expect(label(active())).toBe('g2-select/ctrl');
	});

	// The safety net, independent of the cause above: however a selection goes missing, the
	// next press must recover rather than leave the player with a dead controller.
	it('recovers — loudly — when a container cursor is left pointing at a detached row', async () => {
		const panel = await openSettings();
		await tap(UIButton.down);
		await tap(UIButton.down);
		await tap(UIButton.down); // first remap row
		expect(label(active())).toBe('g2-keybtn/up');

		const err = vi.spyOn(console, 'error').mockImplementation(() => {});

		// Reproduce a stale cursor by hand: rip the selected row out of the DOM behind the
		// scroller's back, exactly as a re-render it never saw would have.
		const ghost = active()!;
		ghost.remove();
		expect(active()!.isConnected).toBe(false);

		await tap(UIButton.down);

		expect(active()).toBeTruthy();
		expect(active()!.isConnected).toBe(true);
		expect(panel.contains(active()!)).toBe(true);
		expect(err).toHaveBeenCalled();
		expect(String(err.mock.calls[0][0])).toContain('activeComponent');
	});

	it('stays quiet and usable on a panel that simply has not seated its cursor yet', async () => {
		await openSettings();
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});

		UIMaster.instance.setActiveComponent(undefined);
		(UIMaster.instance as unknown as { _hadActive: boolean })._hadActive = false;

		await tap(UIButton.down);
		expect(active()).toBeTruthy();
		expect(err).not.toHaveBeenCalled();
	});
});
