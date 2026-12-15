// `ExplosionAudioTracker` mirrors `game/explosionFx.ts`'s own render logic for sound: driven by
// comparing each slot's identity against what was last heard, not by `Ev.hit` — the property that
// has to hold is that a hard jump (F4 today, a rollback correction later) puts the sound right
// with no special-casing, the same way the render layer already does. Mocked `AudioBus` — the
// point here is the identity/seek logic, not howler.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ExplosionAudioTracker } from '../src/audio/ExplosionAudioTracker';
import { audio } from '../src/audio/AudioBus';
import { DT } from '../src/game/constants';
import type { ExplosionSlot } from '../src/game/types';

const idle: ExplosionSlot = { active: false, startFrame: 0, x: 0, y: 0, dx: 0, dy: 0, size: 0 };
const hit = (over: Partial<ExplosionSlot>): ExplosionSlot => ({ ...idle, active: true, ...over });

let nextId = 1;
let playTracked: ReturnType<typeof vi.spyOn>;
let stopTracked: ReturnType<typeof vi.spyOn>;
let seekTracked: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	vi.restoreAllMocks(); // `audio` is a module-level singleton — a spy from the last test lingers otherwise
	nextId = 1;
	playTracked = vi.spyOn(audio, 'playTracked').mockImplementation(() => nextId++);
	stopTracked = vi.spyOn(audio, 'stopTracked').mockImplementation(() => {});
	seekTracked = vi.spyOn(audio, 'seekTracked').mockImplementation(() => {});
});

describe('ExplosionAudioTracker', () => {
	it('a slot going active plays one tracked sound, with no seek at frame 0', () => {
		const t = new ExplosionAudioTracker();
		t.sync([hit({ startFrame: 10, x: 1, y: 2 })], 10);
		expect(playTracked).toHaveBeenCalledOnce();
		expect(seekTracked).not.toHaveBeenCalled();
	});

	it('the same instance, seen again a few frames later, is left alone', () => {
		const t = new ExplosionAudioTracker();
		const slot = hit({ startFrame: 10, x: 1, y: 2 });
		t.sync([slot], 10);
		t.sync([slot], 11);
		t.sync([slot], 12);
		expect(playTracked).toHaveBeenCalledOnce();
		expect(stopTracked).not.toHaveBeenCalled();
	});

	it('a new hit on the same slot (different startFrame) stops the old instance and plays a new one', () => {
		const t = new ExplosionAudioTracker();
		t.sync([hit({ startFrame: 10, x: 1, y: 2 })], 10);
		const firstId = 1;
		t.sync([hit({ startFrame: 20, x: 3, y: 4 })], 20);
		expect(stopTracked).toHaveBeenCalledWith('hit', firstId);
		expect(playTracked).toHaveBeenCalledTimes(2);
	});

	it('a slot going inactive (a predicted hit undone) stops the instance and plays nothing new', () => {
		const t = new ExplosionAudioTracker();
		t.sync([hit({ startFrame: 10, x: 1, y: 2 })], 10);
		t.sync([idle], 11);
		expect(stopTracked).toHaveBeenCalledWith('hit', 1);
		expect(playTracked).toHaveBeenCalledOnce(); // no second play
	});

	it('a reconciliation revealing a hit already a few frames old seeks into it', () => {
		const t = new ExplosionAudioTracker();
		// The first thing this tracker ever sees is a hit whose startFrame is behind the current
		// tick — exactly what a hard jump into the middle of an explosion looks like.
		t.sync([hit({ startFrame: 10, x: 1, y: 2 })], 14);
		expect(seekTracked).toHaveBeenCalledWith('hit', 1, 4 * DT);
	});

	it('dispose stops every instance it still owns', () => {
		const t = new ExplosionAudioTracker();
		t.sync([hit({ startFrame: 10, x: 1, y: 2 }), hit({ startFrame: 11, x: 5, y: 6 })], 11);
		t.dispose();
		expect(stopTracked).toHaveBeenCalledWith('hit', 1);
		expect(stopTracked).toHaveBeenCalledWith('hit', 2);
	});
});
