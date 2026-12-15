// Boot smoke test: mount the game the way a shell does, then open and close the settings
// panel. It is here for the async half of the new UI — enterAni / exitAni are promises that
// also gate input (`_inAnimation`), so a transition that never settles would not throw, it
// would quietly leave the game unable to accept a single button press.
import { describe, it, expect, beforeAll } from 'vitest';
import { UIMaster } from 'domgameui';

let mountGame: (container: HTMLDivElement) => Promise<void>;

const flush = () => new Promise((r) => setTimeout(r, 0));
/** Long enough for the staggered float-in / panel transition to finish. */
const settle = () => new Promise((r) => setTimeout(r, 1200));

describe('boot', () => {
	beforeAll(async () => {
		localStorage.clear();
		UIMaster._resetForTest();
		// happy-dom's global `Document` is not the class `document` was constructed from, so
		// gamepad_fonts' `root instanceof Document` guard fails and it falls through to a null
		// `ownerDocument` at import time. Point the global at the real constructor first — hence
		// the dynamic import, which has to happen after this line.
		(globalThis as { Document?: unknown }).Document = document.constructor;
		({ mountGame } = await import('../src/index'));
	});

	it('mounts the menu and opens/closes the settings panel', async () => {
		const container = document.createElement('div');
		document.body.appendChild(container);
		await mountGame(container as HTMLDivElement);
		await flush();

		expect(container.querySelector('g2-mainmenu')).toBeTruthy();
		expect(container.querySelector('g2-bg')).toBeTruthy();
		expect(container.querySelector('g2-controlhints')).toBeTruthy();

		const menu = container.querySelector('g2-mainmenu') as HTMLElement & { inAnimation(): boolean };
		await settle();
		expect(menu.inAnimation()).toBe(false); // the float-in released the input freeze
		expect(menu.style.opacity).toBe(''); // …and left no inline styles behind

		const panel = document.createElement('g2-settings') as HTMLElement & {
			inAnimation(): boolean;
			close(): Promise<void>;
		};
		await UIMaster.instance.showPanel(panel as never);
		expect(container.querySelector('g2-settings')).toBeTruthy();
		expect(panel.inAnimation()).toBe(false);
		expect(panel.querySelector('g2-select[name=lang]')).toBeTruthy();

		await panel.close();
		expect(container.querySelector('g2-settings')).toBeNull(); // torn down, not left hidden
	});
});
