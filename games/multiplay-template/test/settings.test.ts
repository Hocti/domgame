// The store engine is covered in packages/settings_store; this only pins the game's own wiring:
// the shape it ships with, and that it really lands under the key `src/identity.ts` derives.
import { describe, it, expect } from 'vitest';
import { settings, DEFAULT_SETTINGS } from '../src/store/settings';
import { GAME_ID, storageKey } from '../src/identity';

describe('game settings', () => {
	it('starts from the defaults', () => {
		expect(settings.get()).toEqual(DEFAULT_SETTINGS);
	});

	it('writes to <GAME_ID>:settings:v1 (after the slider write-delay is flushed)', () => {
		settings.set({ audio: { bgm: 42 } });
		expect(settings.get().audio.bgm).toBe(42); // reads are immediate
		expect(settings.get().audio.se).toBe(DEFAULT_SETTINGS.audio.se);
		settings.flush();
		expect(storageKey('settings:v1')).toBe(`${GAME_ID}:settings:v1`);
		expect(JSON.parse(localStorage.getItem(storageKey('settings:v1'))!).audio.bgm).toBe(42);
	});
});
