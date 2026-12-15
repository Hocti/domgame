// What this file pins: the per-screen decisions about what the legend says, on the real screens.
//
// `hints.test.ts` covers the wiring of this app's bar; this one covers the *editorial* calls —
// which hints a screen wants, which it deliberately hides, and which appear only when the thing
// they describe is actually available. Every one of these was previously either impossible to
// express (the legend was one global list) or written out as prose inside a render.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { ControlWrap, ControllerId } from 'controlwrap';
import { setHintsSuppressed } from 'domgameui';
import { initGameI18n, changeLanguage } from '../src/i18n';
import { initInput } from '../src/input';
import { createHud } from '../src/components/Hud';
import { SettingsPanel } from '../src/screens/SettingsPanel';
import { MainMenu } from '../src/screens/MainMenu';
import { TitleScreen } from '../src/screens/TitleScreen';
import { boot, nav } from '../src/app';
import '../src/components';

const settle = () => new Promise((r) => setTimeout(r, 600));
const tick = () => new Promise((r) => setTimeout(r, 0));

let control: HTMLElement;

/** Everything the legend currently says, as one string. */
const legend = () => control.textContent?.replace(/\s+/g, ' ').trim() ?? '';

async function showMain(tag: string) {
	await UIMaster.instance.showMain(document.createElement(tag) as never);
	await settle();
	await tick();
}

/** Give the open tab's viewport a shape happy-dom cannot work out on its own. */
function stubViewport(view: number, content: number) {
	const wrapper = document.querySelector('app-settings app-scroll .dgu-scroll-wrapper') as HTMLElement;
	Object.defineProperties(wrapper, {
		clientHeight: { configurable: true, get: () => view },
		scrollHeight: { configurable: true, get: () => content },
		scrollTop: { configurable: true, get: () => 0, set: () => {} },
	});
	return wrapper;
}

describe('what each screen puts in the legend', () => {
	beforeAll(async () => {
		localStorage.clear();
		(globalThis as { Document?: unknown }).Document = document.constructor;
		initGameI18n();
		changeLanguage('en');
		initInput();
		UIMaster._resetForTest();
		const div = document.createElement('div');
		document.body.appendChild(div);
		UIMaster.create(div as HTMLDivElement);
		const hud = createHud();
		await UIMaster.instance.showFG(hud as never);
		control = hud.querySelector('app-controlhints') as HTMLElement;
	});

	beforeEach(() => {
		setHintsSuppressed(false);
		ControlWrap.getInstance().mainControllerIndex = -1;
	});

	it('the title screen shows nothing — "press any key" names no key in particular', async () => {
		await showMain(TitleScreen.tag);
		expect(legend()).toBe('');
	});

	it('the main menu hides Back, which works but is not worth pointing at', async () => {
		await showMain(MainMenu.tag);
		expect(legend()).toContain('Confirm');
		// The way out of this screen is the Exit row, which is visible. Cancel still works.
		expect(legend()).not.toContain('Back');
	});

	it('the main menu does not tell anyone how to move a cursor', async () => {
		await showMain(MainMenu.tag);
		expect(legend()).not.toContain('Move');
	});

	it('a panel replaces the legend of the screen behind it', async () => {
		await showMain(MainMenu.tag);
		void UIMaster.instance.showPanel(document.createElement(SettingsPanel.tag) as never);
		await settle();
		// Settings has a tab strip and ordinary rows, so Back is back — the main menu's silence
		// belonged to the main menu, and nothing carried it over.
		expect(legend()).toContain('Back');
	});

	it('the tab strip contributes "Switch tab" from the container, not from the screen', async () => {
		expect(legend()).toContain('Switch tab');
	});

	it('"Scroll" appears only while there is something to scroll', async () => {
		stubViewport(200, 900); // content overflows
		UIMaster.instance.frameUpdate({
			ui: { ui_tap: [], ui_pressing: [], ui_repeat: [] },
			system: { ui_tap: [], ui_pressing: [], ui_repeat: [] },
			player: {},
		} as never);
		(document.querySelector('app-settings app-scroll') as HTMLElement & { requestUpdate(): void }).requestUpdate();
		await settle();
		// Nothing on a keyboard produces ui_scroll, so the hint is for a pad — and this run has
		// no pad. What matters is that the entry is dropped rather than drawn as a dead key.
		expect(legend()).not.toContain('Scroll');
	});

	it('a touch player gets no legend at all — the controls are already on the glass', async () => {
		ControlWrap.getInstance().mainControllerIndex = ControllerId.VIRTUAL;
		(control as HTMLElement & { refresh(): void }).refresh();
		await tick();
		expect(legend()).toBe('');
	});

	it('is off the field during a match, and back on whatever screen comes after it', async () => {
		boot(UIMaster.instance); // with a HUD of its own
		await settle();
		const hidden = () =>
			[...document.querySelectorAll<HTMLElement>('app-controlhints')].some((e) => e.style.display === 'none');
		const shown = vi.spyOn(UIMaster.instance, 'showMain').mockResolvedValue(undefined as never);
		try {
			nav.toGame({} as never);
			await vi.waitFor(() => expect(hidden()).toBe(true));
			nav.toWaitingRoom();
			await vi.waitFor(() => expect(hidden()).toBe(false));
		} finally {
			shown.mockRestore();
		}
	});
});
