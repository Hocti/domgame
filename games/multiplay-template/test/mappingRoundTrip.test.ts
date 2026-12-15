// The remap round trip against the *real* controlwrap — no stubbed mapping API.
//
// Everything here used to be broken by one shared object: `wrappedInit` handed the same
// `KEYBOARD_CLUSTERS[i]` table to controlwrap as both the seat's default and its current
// mapping, and `setMapping` writes into the current one — so rebinding a key also rewrote the
// factory default it was supposed to be resettable to, and "Reset" restored the mapping the
// player had just made. Profiles rode on the same reference.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { ControlWrap } from 'controlwrap';
import { initGameI18n } from '../src/i18n';
import { applySavedMappings, forgetMapping, initInput, profiles, saveMapping, KEYBOARD_CLUSTERS } from '../src/input';
import { settings } from '../src/store/settings';

const SEAT = 0;

describe('keyboard mapping round trip', () => {
	beforeAll(() => {
		localStorage.clear();
		initGameI18n();
		initInput();
	});

	beforeEach(() => {
		ControlWrap.getInstance().resetDefault(SEAT);
	});

	it('starts on the factory cluster', () => {
		expect(ControlWrap.getInstance().getAllMapping(SEAT).up).toBe('KeyW');
	});

	it('reset restores the factory key after a rebind', () => {
		const cw = ControlWrap.getInstance();
		expect(cw.setMapping(SEAT, 'up', 'KeyQ')).toBe(true);
		expect(cw.getAllMapping(SEAT).up).toBe('KeyQ');

		cw.resetDefault(SEAT);
		expect(cw.getAllMapping(SEAT).up).toBe('KeyW');
	});

	it('a rebind never edits the table the app passed in', () => {
		ControlWrap.getInstance().setMapping(SEAT, 'up', 'KeyQ');
		expect(KEYBOARD_CLUSTERS[SEAT].up).toBe('KeyW');
	});

	it('a rebind never edits the factory profile of the same name', () => {
		ControlWrap.getInstance().setMapping(SEAT, 'boost', 'KeyZ');
		expect(profiles.get('Keyboard 1')?.mapping.boost).toBe('KeyF');
	});

	it('saves the current mapping and loads it back over a reset', () => {
		const cw = ControlWrap.getInstance();
		cw.setMapping(SEAT, 'up', 'KeyQ');
		profiles.captureFrom(cw, SEAT, 'Mine');
		expect(profiles.get('Mine')?.mapping.up).toBe('KeyQ');

		cw.resetDefault(SEAT);
		expect(cw.getAllMapping(SEAT).up).toBe('KeyW');

		expect(profiles.applyTo(cw, SEAT, 'Mine')).toBe(true);
		expect(cw.getAllMapping(SEAT).up).toBe('KeyQ');
	});

	it('a saved profile is a snapshot — later rebinds do not rewrite it', () => {
		const cw = ControlWrap.getInstance();
		profiles.captureFrom(cw, SEAT, 'Snapshot');
		cw.setMapping(SEAT, 'up', 'KeyQ');
		expect(profiles.get('Snapshot')?.mapping.up).toBe('KeyW');
	});

	it('loading a factory profile onto another seat leaves that profile alone', () => {
		const cw = ControlWrap.getInstance();
		expect(profiles.applyTo(cw, SEAT, 'Keyboard 2')).toBe(true);
		expect(cw.getAllMapping(SEAT).up).toBe('KeyI');

		cw.setMapping(SEAT, 'up', 'KeyQ');
		expect(profiles.get('Keyboard 2')?.mapping.up).toBe('KeyI');
	});
});

/**
 * A rebind is not a profile, and used to be kept nowhere: controlwrap holds the live mapping in
 * memory, only *named* profiles were persisted, and so simply changing a key — the ordinary thing
 * to do in the Controls tab — lasted exactly as long as the page did.
 *
 * "A reload" is spelled here as `resetDefault` (controlwrap back on the shipped cluster, which is
 * the state a fresh boot starts in) followed by `applySavedMappings`, which is the step `initInput`
 * runs at boot.
 */
describe('a rebind survives a reload', () => {
	beforeEach(() => forgetMapping(SEAT));

	it('writes the live mapping down, and puts it back', () => {
		const cw = ControlWrap.getInstance();
		cw.setMapping(SEAT, 'up', 'KeyQ');
		saveMapping(SEAT);
		expect(settings.get().controls.mappings.at(-1)?.mapping.up).toBe('KeyQ');

		cw.resetDefault(SEAT);
		expect(cw.getAllMapping(SEAT).up).toBe('KeyW');

		applySavedMappings();
		expect(cw.getAllMapping(SEAT).up).toBe('KeyQ');
	});

	it('keeps one entry per seat rather than a growing pile of them', () => {
		const cw = ControlWrap.getInstance();
		cw.setMapping(SEAT, 'up', 'KeyQ');
		saveMapping(SEAT);
		cw.setMapping(SEAT, 'up', 'KeyE');
		saveMapping(SEAT);
		const mine = settings.get().controls.mappings.filter((m) => m.mapping.up !== undefined);
		expect(mine).toHaveLength(1);
		expect(mine[0]!.mapping.up).toBe('KeyE');
	});

	it('forgets it on reset, so a later build’s default can still reach the player', () => {
		const cw = ControlWrap.getInstance();
		cw.setMapping(SEAT, 'up', 'KeyQ');
		saveMapping(SEAT);

		cw.resetDefault(SEAT);
		forgetMapping(SEAT); // what the panel's [Reset] does alongside it
		applySavedMappings();
		expect(cw.getAllMapping(SEAT).up).toBe('KeyW');
	});

	it('keeps the rest of a mapping saved while Tab was still a player’s key', () => {
		const cw = ControlWrap.getInstance();
		cw.setMapping(SEAT, 'up', 'KeyT');
		saveMapping(SEAT);
		const stored = settings.get().controls.mappings;
		settings.set({
			controls: { mappings: stored.map((m) => ({ ...m, mapping: { ...m.mapping, nextTab: 'Tab' } })) },
		});
		cw.resetDefault(SEAT);
		applySavedMappings();
		expect(cw.getAllMapping(SEAT)).toMatchObject({ up: 'KeyT', nextTab: 'KeyE' });
	});

	it('shrugs off a stored mapping controlwrap will not take', () => {
		const cw = ControlWrap.getInstance();
		cw.setMapping(SEAT, 'up', 'KeyQ');
		saveMapping(SEAT);
		// Escape is the one key controlwrap always reserves: `setAllMapping` throws on it.
		const stored = settings.get().controls.mappings;
		settings.set({
			controls: { mappings: stored.map((m) => ({ ...m, mapping: { ...m.mapping, up: 'Escape' } })) },
		});
		cw.resetDefault(SEAT);
		expect(() => applySavedMappings()).not.toThrow();
		expect(cw.getAllMapping(SEAT).up).toBe('KeyW'); // that seat simply keeps its defaults
	});
});
