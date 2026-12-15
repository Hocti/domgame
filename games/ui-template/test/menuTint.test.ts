// Guards the wiring behind the main menu's per-option background colour: a G2Btn announces
// its own selection with a bubbling FOCUS_EVENT, the screen catches it (through the g2-list
// in between) and re-tints the backdrop. Both halves are easy to break silently — a button
// that stops dispatching, or a listener attached to the wrong element, just leaves the
// backdrop stuck on one colour with nothing to show for it.
import { describe, it, expect, beforeAll } from 'vitest';
import { initGameI18n } from '../src/i18n';
import { createBackground, background, BASE_TINT } from '../src/Background';
import { G2Btn } from '../src/components';
import '../src/MainMenu';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('main menu background tint', () => {
	beforeAll(() => {
		localStorage.clear();
		initGameI18n();
	});

	it('re-tints the backdrop when an option becomes active', async () => {
		document.body.appendChild(createBackground());
		const menu = document.createElement('g2-mainmenu');
		document.body.appendChild(menu);
		await flush();

		expect(background()?.tintColor).toBe(BASE_TINT);

		const opts = Array.from(menu.querySelectorAll(G2Btn.tag)) as G2Btn[];
		expect(opts.map((o) => o.getAttribute('name'))).toEqual(['start', 'options', 'quit']);

		// activating a button must reach the screen even though a g2-list sits in between
		opts[1].active = true;
		await flush();
		const onOptions = background()?.tintColor;
		expect(onOptions).not.toBe(BASE_TINT);

		opts[2].active = true;
		await flush();
		expect(background()?.tintColor).not.toBe(onOptions);

		menu.remove();
	});
});
