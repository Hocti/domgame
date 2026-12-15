// The keyboard panel: every seat at once, in a grid, over a picture of the board.
//
// What is pinned here is what the one-seat-at-a-time list could not do — show all four seats
// side by side, say which profile each is wearing, and point at a key two players have both
// taken (which controlwrap allows and the game cannot: one press, two actions).
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { ControlWrap } from 'controlwrap';
import { kbGlyphChar } from 'gamepad_fonts';
import { initGameI18n } from '../src/i18n';
import { initInput, rememberProfile } from '../src/input';
import { KeyboardPanel } from '../src/screens/KeyboardPanel';
import { settings, DEFAULT_SETTINGS } from '../src/store/settings';
import '../src/components';

const settle = () => new Promise((r) => setTimeout(r, 600));
const flush = () => new Promise((r) => setTimeout(r, 0));

const panel = () => document.querySelector('app-keyboard-config') as HTMLElement & { close(): Promise<void> };

/** Seats the fake controlwrap reports; each test sets it before opening. */
let seats = [0, 1];
/** Per-seat mapping, keyed by seat index. */
let mappings: Record<number, Record<string, string>> = {};

async function open() {
	void KeyboardPanel.open();
	await settle();
}

/**
 * The chart cell for `code` — found by the code, not by what the cap says: the caps are glyphs
 * from the keyboard webfont, so there is no "W" written anywhere on the chart to search for.
 */
const keyCell = (code: string) => panel().querySelector(`[data-key="${code}"]`) as HTMLElement | null;

describe('keyboard panel', () => {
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
		cw.getIndexs = () => seats;
		cw.getMappableKeys = () => ({ buttons: ['up', 'down', 'boost'], optional: [] });
		cw.getAllMapping = (i: number) => mappings[i] ?? {};
		cw.getDeviceInfo = () => ({ device: 'keyboard', xinput: false });
		cw.setPlayerCountFromKeyboard = vi.fn();
		cw.resetDefault = vi.fn();
	});

	beforeEach(() => {
		seats = [0, 1];
		mappings = {
			0: { up: 'KeyW', down: 'KeyS', boost: 'KeyF' },
			1: { up: 'KeyI', down: 'KeyK', boost: 'Semicolon' },
		};
	});

	afterEach(async () => {
		await UIMaster.instance.closeAllPanel();
		settings.set({ controls: { keyboardPlayers: DEFAULT_SETTINGS.controls.keyboardPlayers } });
	});

	it('lists every seat at once, one column each — no "which player?" row', async () => {
		await open();
		// the chooser the old panel opened on is gone: the columns *are* the choice
		expect(panel().querySelector('app-select[name=ctrl]')).toBeNull();

		const grid = panel().querySelector('app-grid') as HTMLElement & { eachRow: number };
		expect(grid.eachRow).toBe(2); // one control column per seat
		// 3 actions × 2 seats, and each cell shows the key alone (the row is named on the left)
		const cells = [...panel().querySelectorAll('app-keybtn')] as unknown as {
			keyName: string;
			controllerIndex: number;
			compact: boolean;
		}[];
		expect(cells.length).toBe(6);
		expect(cells.map((c) => c.keyName)).toEqual(['KeyW', 'KeyI', 'KeyS', 'KeyK', 'KeyF', 'Semicolon']);
		// row-major: the two cells of a row are the same action on the two seats
		expect(cells.map((c) => c.controllerIndex)).toEqual([0, 1, 0, 1, 0, 1]);
		expect(cells.every((c) => c.compact)).toBe(true);
	});

	it('walks the grid both ways: left/right across seats, up/down down the actions', async () => {
		await open();
		const cells = [...panel().querySelectorAll('app-keybtn')] as unknown as { active: boolean }[];
		cells[0].active = true; // P1 up

		UIMaster.instance.sendUITap('right');
		expect(cells[1].active).toBe(true); // P2 up — same action, next seat

		UIMaster.instance.sendUITap('down');
		expect(cells[3].active).toBe(true); // P2 down — a whole row's jump, not one cell

		UIMaster.instance.sendUITap('left');
		expect(cells[2].active).toBe(true); // P1 down
	});

	it('carries the seat-count row itself, and grows a column when it changes', async () => {
		await open();
		const row = panel().querySelector('app-select[name=kbPlayers]') as unknown as { value: string };
		expect(row.value).toBe('1'); // the stored count, not the seat list

		seats = [0, 1, 2, 3];
		mappings[2] = { up: 'ArrowUp' };
		mappings[3] = { up: 'Numpad8' };
		row.value = '4';
		await flush();

		expect(settings.get().controls.keyboardPlayers).toBe(4);
		// the seats really are handed to controlwrap, not just stored
		expect(ControlWrap.getInstance().setPlayerCountFromKeyboard).toHaveBeenCalledWith(4);
		expect((panel().querySelector('app-grid') as unknown as { eachRow: number }).eachRow).toBe(4);
		expect(panel().querySelectorAll('app-keybtn').length).toBe(12);
		expect(panel().textContent).toContain('ghosting'); // the warning moved here with the row
	});

	it('names the profile each seat is wearing, where the seat is', async () => {
		rememberProfile(0, 'My layout');
		await open();
		const heads = [...panel().querySelectorAll('app-grid > div > div > div')].map((d) =>
			(d.textContent ?? '').replace(/\s+/g, ' ').trim()
		);
		expect(heads).toContain('Keyboard 1 My layout');
		expect(heads).toContain('Keyboard 2 (no profile)'); // seat 2 has none, and says so
	});

	it('draws the board, minus the keys no mapping may use', async () => {
		await open();
		expect(keyCell('KeyW')).toBeTruthy();
		expect(keyCell('Space')).toBeTruthy();
		// Escape and the F-row are reserved by controlwrap / the browser — nothing to report
		expect(keyCell('Escape')).toBeFalsy();
		expect(keyCell('F1')).toBeFalsy();
	});

	// The cap is the font's glyph, never the code's name — `BracketRight` is an id, and the
	// chart is meant to be read as a picture of the board in front of you.
	it('draws every cap as a keyboard-font glyph rather than its code', async () => {
		await open();
		const glyph = keyCell('KeyW')!.querySelector('.dgu-keyglyph') as HTMLElement;
		expect(glyph).toBeTruthy();
		expect(glyph.getAttribute('style')).toContain('KeyboardKeys');
		expect(glyph.textContent).toBe(kbGlyphChar('KeyW'));
		expect(keyCell('KeyW')!.textContent).not.toContain('W');
	});

	it('says who has taken a key, and warns in red when two players share one', async () => {
		mappings[1].boost = 'KeyF'; // P2 now wants P1's key
		await open();

		const w = keyCell('KeyW')!;
		expect(w.textContent).toContain('P1 Up');
		expect(w.getAttribute('style')).toContain('rgba(37,99,235'); // blue: taken once

		const f = keyCell('KeyF')!;
		expect(f.textContent).toContain('P1 Speed up');
		expect(f.textContent).toContain('P2 Speed up');
		expect(f.getAttribute('style')).toContain('rgba(220,38,38'); // red: one press, two actions

		// an unbound key gets no wash at all — the glyph alone is the key
		expect(keyCell('KeyQ')!.getAttribute('style')).not.toContain('background');
	});
});
