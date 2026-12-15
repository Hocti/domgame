// The profile sub-modal, reached from "Profiles" on a remap panel.
//
// One row picks the profile — "New profile…", the layouts the game ships, then the player's own
// — and four buttons say what to do with it. That shape is the point of these tests: the older
// one had two selects (so "which profile?" had two answers that could disagree), loaded a profile
// merely by scrolling the Load row past it, and offered no visible way out at all. Every button
// that cannot apply to the current pick is locked with a reason rather than hidden, so the row
// never changes length under the cursor.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { ControlWrap, KeyboardMaster } from 'controlwrap';
import { initGameI18n } from '../src/i18n';
import { initInput, profiles } from '../src/input';
import { KeyboardPanel } from '../src/screens/KeyboardPanel';
import '../src/components';

const flush = () => new Promise((r) => setTimeout(r, 0));
const settle = () => new Promise((r) => setTimeout(r, 600));

const panelOf = <T extends HTMLElement>(tag: string) => document.querySelector(tag) as T;
/** Press one of a panel's buttons the way the cursor would. */
const press = (root: Element, sel: string) => root.querySelector(sel)?.dispatchEvent(new CustomEvent('callback'));

/** The one profile row. */
const profRow = () =>
	panelOf('app-profiles').querySelector('app-select[name=prof]') as unknown as {
		value: string;
		optionArray: string[];
	};

/** A button of the action row, by name. */
const btn = (name: string) =>
	panelOf('app-profiles').querySelector(`app-btn[name=${name}]`) as (HTMLElement & { lock: boolean }) | null;

/** Whether that button refuses a press. Fails loudly if the button is not there at all. */
const locked = (name: string) => {
	const b = btn(name);
	if (!b) throw new Error(`no <app-btn name="${name}"> on the profile panel`);
	return b.lock === true;
};

/** Move the row onto `name` the way cycling it with left/right would. */
async function choose(name: string) {
	profRow().value = name;
	await settle();
}

/** Open the keyboard panel, then seat 1's profile modal over it. */
async function openProfiles() {
	void KeyboardPanel.open();
	await settle();
	press(panelOf('app-keyboard-config'), 'app-btn[help*="named mapping"]');
	await settle();
}

describe('control profiles', () => {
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
		cw.getIndexs = () => [0];
		cw.getMappableKeys = () => ({ buttons: ['up', 'boost', 'brake'], optional: [] });
		cw.getAllMapping = () => ({ up: 'KeyW', boost: 'KeyF', brake: 'KeyG' });
		cw.getDeviceInfo = () => ({ device: 'keyboard', xinput: false });
		cw.setAllMapping = vi.fn();
	});

	beforeEach(async () => {
		await UIMaster.instance.closeAllPanel();
		for (const p of profiles.list()) profiles.remove(p.name); // built-ins refuse, as they should
		await openProfiles();
	});

	it('is reached from the remap panel, not mixed in with the mapping rows', () => {
		expect(panelOf('app-profiles')).toBeTruthy();
		expect(panelOf('app-keyboard-config')).toBeTruthy(); // still there, underneath
		// the row that moved in here is not left behind on the panel that opened it
		expect(panelOf('app-keyboard-config').querySelector('app-select[name=prof]')).toBeNull();
	});

	it('offers one row: New profile…, the shipped layouts, then the player’s own', () => {
		expect(profRow().optionArray).toEqual(['New profile…', 'Keyboard 1', 'Keyboard 2', 'Keyboard 3', 'Keyboard 4']);
		expect(profRow().value).toBe('New profile…');
	});

	// `▶` is the caret Btn draws for the selected state; the label is the rest.
	const labelOf = (name: string) => btn(name)?.textContent?.replace('▶', '').trim();

	it('has all four actions, Cancel among them', () => {
		expect(['save', 'load', 'delete', 'cancel'].map(labelOf)).toEqual(['Save', 'Load', 'Delete', 'Cancel']);
	});

	//what each pick allows======================================

	it('on New profile…, only Save (and Cancel) can be pressed', () => {
		expect(locked('save')).toBe(false);
		expect(locked('load')).toBe(true);
		expect(locked('delete')).toBe(true);
		expect(locked('cancel')).toBe(false);
	});

	it('on a default, only Load (and Cancel) can be pressed', async () => {
		await choose('Keyboard 3');
		expect(locked('save')).toBe(true);
		expect(locked('delete')).toBe(true);
		expect(locked('load')).toBe(false);
		expect(locked('cancel')).toBe(false);
	});

	it('on a saved profile, everything can be pressed', async () => {
		profiles.save({ name: 'Mine', device: 'keyboard', xinput: false, mapping: { boost: 'KeyF' } });
		panelOf<HTMLElement & { requestUpdate(): void }>('app-profiles').requestUpdate();
		await flush();
		await choose('Mine');
		expect(['save', 'load', 'delete', 'cancel'].map(locked)).toEqual([false, false, false, false]);
	});

	//actions====================================================

	it('asks for a name, then saves under it and lands on it', async () => {
		press(panelOf('app-profiles'), 'app-btn[name=save]');
		await settle();

		const prompt = panelOf('app-textprompt');
		expect(prompt).toBeTruthy();
		(prompt.querySelector('input') as HTMLInputElement).value = 'My layout';
		press(prompt, 'app-btn'); // first button = Save
		await settle();

		expect(profiles.get('My layout')?.mapping).toEqual({ up: 'KeyW', boost: 'KeyF', brake: 'KeyG' });
		// …and it becomes the pick, so a second Save overwrites it instead of re-asking
		expect(profRow().optionArray).toContain('My layout');
		expect(profRow().value).toBe('My layout');
		expect(locked('delete')).toBe(false);
	});

	it('loads only when Load is pressed — moving the row applies nothing', async () => {
		const cw = ControlWrap.getInstance() as unknown as Record<string, unknown>;
		(cw.setAllMapping as ReturnType<typeof vi.fn>).mockClear();

		await choose('Keyboard 3');
		expect(cw.setAllMapping).not.toHaveBeenCalled();

		press(panelOf('app-profiles'), 'app-btn[name=load]');
		await settle();
		expect(cw.setAllMapping).toHaveBeenCalled();
	});

	it('keeps typing out of the controller layer', async () => {
		press(panelOf('app-profiles'), 'app-btn[name=save]');
		await settle();
		const field = panelOf('app-textprompt').querySelector('input') as HTMLInputElement;

		// F is player 1's boost — i.e. confirm. Typing it into a name must not press anything.
		field.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', key: 'f', bubbles: true }));
		expect(KeyboardMaster.getInstance().downKeyArray).not.toContain('KeyF');

		press(panelOf('app-textprompt'), 'app-btn:last-of-type'); // Cancel
		await settle();
		// …and the keyboard is a controller again the moment the prompt is gone
		window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', key: 'f' }));
		expect(KeyboardMaster.getInstance().downKeyArray).toContain('KeyF');
		window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF', key: 'f' }));
	});

	it('cancelling the name prompt saves nothing', async () => {
		press(panelOf('app-profiles'), 'app-btn[name=save]');
		await settle();
		const prompt = panelOf('app-textprompt');
		(prompt.querySelector('input') as HTMLInputElement).value = 'unwanted';
		press(prompt, 'app-btn:last-of-type'); // Cancel
		await settle();
		expect(profiles.get('unwanted')).toBeUndefined();
	});

	it('really deletes the chosen profile, and goes back to New profile…', async () => {
		profiles.save({ name: 'Mine', device: 'keyboard', xinput: false, mapping: { boost: 'KeyF' } });
		panelOf<HTMLElement & { requestUpdate(): void }>('app-profiles').requestUpdate();
		await flush();
		await choose('Mine');

		press(panelOf('app-profiles'), 'app-btn[name=delete]');
		await settle();
		press(panelOf('app-alert'), 'app-btn'); // Yes
		await settle();

		expect(profiles.get('Mine')).toBeUndefined();
		expect(profRow().optionArray).not.toContain('Mine');
		expect(profRow().value).toBe('New profile…');
	});

	// `lock` stops a press, and a press is not the only way a name reaches these handlers —
	// rule 15 of games/AGENTS.md. Call them the way a mouse-driven `doPress` never could.
	it('refuses a factory profile even when the button is reached around', async () => {
		await choose('Keyboard 1');
		const panel = panelOf<HTMLElement & { deleteProfile(): void; saveProfile(): Promise<void> }>('app-profiles');
		(panel as unknown as { deleteProfile: () => void }).deleteProfile();
		await settle();
		expect(panelOf('app-alert').textContent).toContain('cannot be deleted');
		press(panelOf('app-alert'), 'app-btn');
		await settle();
		expect(profiles.get('Keyboard 1')).toBeTruthy();
	});

	it('Cancel closes the panel', async () => {
		press(panelOf('app-profiles'), 'app-btn[name=cancel]');
		await settle();
		expect(panelOf('app-profiles')).toBeNull();
	});
});
