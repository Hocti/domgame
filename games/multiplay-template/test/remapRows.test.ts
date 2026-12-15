// What a remap row shows after the mapping changes under it.
//
// "Reset to default" used to look completely dead on the gamepad panel: the mapping really was
// reset, and the rows went on showing the buttons the player had just replaced. Two things had
// to be true at once for that. The row adopted the key it had resolved instead of leaving it to
// its `key-name` binding, and the panel never re-rendered on `callback` — so lit-html's next
// render compared the restored key against the key it had last committed, found them equal, and
// wrote nothing. Neither half is visible on its own; together they are permanent.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { UIMaster } from 'domgameui';
import { ControlWrap, GamepadMaster } from 'controlwrap';
import { initGameI18n } from '../src/i18n';
import { initInput } from '../src/input';
import { GamepadPanel } from '../src/screens/GamepadPanel';
import { KeyboardPanel } from '../src/screens/KeyboardPanel';
import '../src/components';

const settle = () => new Promise((r) => setTimeout(r, 600));
const press = (root: Element, sel: string) => root.querySelector(sel)?.dispatchEvent(new CustomEvent('callback'));

/** The pad's mapping, as controlwrap would hold it — mutable, so reset has something to undo. */
const DEFAULT_PAD = { boost: 'a', brake: 'b' };
let padMapping: Record<string, string> = { ...DEFAULT_PAD };

/** Drive one row through a rebind the way a real listen resolves. */
async function rebind(row: HTMLElement & { onListen: () => Promise<string>; startListen(): void }, to: string) {
	row.onListen = async () => to;
	row.startListen();
	await settle();
}

describe('remap rows follow the mapping', () => {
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
		cw.getIndexs = () => [100];
		cw.getName = () => 'Xbox Wireless Controller';
		cw.getMappableKeys = () => ({ buttons: ['boost', 'brake'], optional: [] });
		cw.getAllMapping = () => ({ ...padMapping });
		cw.getDeviceInfo = () => ({ device: '045e:02fd', xinput: true });
		cw.setMapping = (_i: number, button: string, key: string) => {
			padMapping[button] = key;
			return true;
		};
		cw.resetDefault = () => {
			padMapping = { ...DEFAULT_PAD };
		};

		const pads = GamepadMaster.getInstance() as unknown as Record<string, unknown>;
		pads.listenControllerIndexFromKeys = () => new Promise<number>(() => {});
		pads.cancelListen = () => {};
	});

	beforeEach(() => {
		padMapping = { ...DEFAULT_PAD };
	});

	afterEach(async () => {
		await UIMaster.instance.closeAllPanel();
	});

	const padPanel = () => document.querySelector('app-gamepad-config') as HTMLElement;
	const boostRow = () =>
		padPanel().querySelector('app-keybtn[button-name=boost]') as HTMLElement & {
			keyName: string;
			onListen: () => Promise<string>;
			startListen(): void;
		};

	it('shows the new button after a rebind', async () => {
		void GamepadPanel.open();
		await settle();
		expect(boostRow().keyName).toBe('a');

		await rebind(boostRow(), 'x');
		expect(padMapping.boost).toBe('x');
		expect(boostRow().keyName).toBe('x');
	});

	it('goes back to the factory button when Reset is pressed', async () => {
		void GamepadPanel.open();
		await settle();
		await rebind(boostRow(), 'x');

		press(padPanel(), 'app-btn[help*="original mapping"]');
		await settle();

		expect(padMapping.boost).toBe('a');
		expect(boostRow().keyName).toBe('a');
	});

	it('does the same for the keyboard panel', async () => {
		const cw = ControlWrap.getInstance() as unknown as Record<string, unknown>;
		const padIndexs = cw.getIndexs;
		const padMapper = cw.getAllMapping;
		const padSetter = cw.setMapping;
		const padReset = cw.resetDefault;
		const padKeys = cw.getMappableKeys;
		try {
			// the keyboard panel asks the same four methods about seat 0 instead
			let kb: Record<string, string> = { up: 'KeyW', boost: 'KeyF' };
			cw.getIndexs = () => [0];
			cw.getMappableKeys = () => ({ buttons: ['up', 'boost'], optional: [] });
			cw.getAllMapping = () => ({ ...kb });
			cw.setMapping = (_i: number, button: string, key: string) => {
				kb[button] = key;
				return true;
			};
			cw.resetDefault = () => {
				kb = { up: 'KeyW', boost: 'KeyF' };
			};

			void KeyboardPanel.open();
			await settle();
			const panel = document.querySelector('app-keyboard-config') as HTMLElement;
			const row = () =>
				panel.querySelector('app-keybtn[button-name=up]') as HTMLElement & {
					keyName: string;
					onListen: () => Promise<string>;
					startListen(): void;
				};

			await rebind(row(), 'KeyQ');
			expect(row().keyName).toBe('KeyQ');

			press(panel, 'app-btn[help*="original keys"]');
			await settle();
			expect(kb.up).toBe('KeyW');
			expect(row().keyName).toBe('KeyW');
		} finally {
			cw.getIndexs = padIndexs;
			cw.getAllMapping = padMapper;
			cw.setMapping = padSetter;
			cw.resetDefault = padReset;
			cw.getMappableKeys = padKeys;
		}
	});
});
