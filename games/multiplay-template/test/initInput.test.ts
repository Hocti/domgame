// The other input tests synthesise `Input` objects directly, so nothing used to actually run
// initInput() — a default mapping that controlwrap rejects (setAllMapping throws) killed the
// whole boot with a black screen and no test noticed. This is that missing check: the declared
// scheme must be one controlwrap will accept.
import { describe, it, expect } from 'vitest';
import { ControlWrap, KeyboardMaster } from 'controlwrap';
import { initInput, KEYBOARD_CLUSTERS, profiles } from '../src/input';

describe('initInput', () => {
	it('applies the default mappings without controlwrap rejecting one', () => {
		expect(() => initInput()).not.toThrow();
	});

	it('maps nothing but the two play buttons per seat — the CPU hotkeys are gone', () => {
		// F1–F4 used to add/remove a lobby CPU from seat 1's cluster. The roster is edited on the
		// seat row now (confirm on an empty column), so nothing here may claim those keys back.
		initInput();
		const mapping = KeyboardMaster.getInstance().getAllMapping(0);
		expect(Object.values(mapping)).not.toContain('F1');
		expect(KEYBOARD_CLUSTERS.every((m) => Object.keys(m).every((k) => !k.startsWith('cpu')))).toBe(true);
	});

	it('still refuses a key the OS owns', () => {
		initInput();
		expect(KeyboardMaster.getInstance().checkMapping(0, 'flap', 'Escape')).toBe(false);
	});

	it('keeps ControlWrap resolvable after init', () => {
		initInput();
		expect(ControlWrap.getInstance()).toBeTruthy();
	});

	it('gives each keyboard seat its own cluster — four players, four different up keys', () => {
		initInput();
		const ups = KEYBOARD_CLUSTERS.map((m) => m.up);
		expect(ups).toEqual(['KeyW', 'KeyI', 'ArrowUp', 'Numpad8']);
		// no *play* key may appear in two seats, or two players would fight over it
		const all = KEYBOARD_CLUSTERS.flatMap(
			(m) =>
				Object.entries(m)
					.filter(([button]) => button !== 'nextTab')
					.map(([, key]) => key) as string[]
		);
		expect(new Set(all).size).toBe(all.length);
	});

	it('gives every seat Tab, because a menu key is shared and a play key is not', () => {
		// `nextTab` is a pad's LB/RB. Character select runs in `UIInputMode.multi`, where
		// controlwrap's fixed menu keys are switched off, so a keyboard reaches the CPU and empty
		// columns only through a *mapped* one — see the KEYBOARD_CLUSTERS comment in src/input.ts.
		initInput();
		expect(KEYBOARD_CLUSTERS.map((m) => m.nextTab)).toEqual(['Tab', 'Tab', 'Tab', 'Tab']);
		expect(KeyboardMaster.getInstance().getAllMapping(0).nextTab).toBe('Tab');
	});

	it('ships the four clusters as profiles that cannot be deleted', () => {
		initInput();
		const names = ['Keyboard 1', 'Keyboard 2', 'Keyboard 3', 'Keyboard 4'];
		for (const name of names) {
			expect(profiles.get(name)?.mapping).toBeTruthy();
			expect(profiles.isBuiltin(name)).toBe(true);
			expect(profiles.remove(name)).toBe(false);
		}
		// and they are offered to a keyboard, which is the point of shipping them
		expect(profiles.availableFor('keyboard', false).map((p) => p.name)).toEqual(expect.arrayContaining(names));
	});
});
