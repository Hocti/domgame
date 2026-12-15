// The lower-left menu is generated from an array, while the primary actions and social links are
// fixed containers. This pins both the visible controls and the deliberate cursor routes.
import { describe, it, expect } from 'vitest';
import type { MenuItem } from 'domgameui';
import '../src/screens/MainMenu';
import '../src/components';

const tick = () => new Promise((r) => setTimeout(r, 0));

async function mountMenu(): Promise<HTMLElement> {
	const el = document.createElement('app-mainmenu');
	document.body.appendChild(el);
	await tick();
	await tick();
	return el;
}

const keys = (el: HTMLElement) => Array.from(el.querySelectorAll('app-btn')).map((b) => b.getAttribute('name'));

describe('MainMenu', () => {
	it('renders primary actions, the secondary list and social icons', async () => {
		const el = await mountMenu();
		// no touch player and no quit in the test shell → the two conditional rows are out
		expect(keys(el)).toEqual(['single', 'online', 'settings', 'about', 'github', 'steam']);
		expect(el.querySelector('app-btn')?.textContent).toContain('Local game');
		expect(el.querySelectorAll('app-hori[name="social"] app-btn')).toHaveLength(2);
	});

	it('routes selection between the three containers after a child bubbles an edge input', async () => {
		const el = (await mountMenu()) as HTMLElement & {
			setCursor: (child: Element, active?: boolean) => void;
			captureInput: (input: unknown) => boolean;
			cursorChild?: Element;
		};
		const primary = el.querySelector('app-hori[name="primary"]')!;
		const actions = el.querySelector('app-menulist[name="actions"]')!;
		const social = el.querySelector('app-hori[name="social"]')!;
		const input = (direction: string) => ({ ui_tap: [direction], ui_pressing: [], ui_repeat: [] });

		el.setCursor(primary, false);
		expect(el.captureInput(input('down'))).toBe(true);
		expect(el.cursorChild).toBe(actions);
		expect(el.captureInput(input('right'))).toBe(true);
		expect(el.cursorChild).toBe(social);
		expect(el.captureInput(input('left'))).toBe(true);
		expect(el.cursorChild).toBe(actions);
		expect(el.captureInput(input('up'))).toBe(true);
		expect(el.cursorChild).toBe(primary);
	});

	it('follows the array: disabling a row locks its button', async () => {
		const el = await mountMenu();
		const list = el.querySelector('app-menulist') as HTMLElement & { items: MenuItem[] };
		list.items[0].disabled = true;
		await tick();
		expect((list.querySelector('app-btn') as HTMLElement & { lock: boolean }).lock).toBe(true);
	});
});
