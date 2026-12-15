import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SettingsStore, memoryStorage } from '../src/index';

type Demo = {
	version: 1;
	language: string;
	audio: { bgm: number; se: number };
	controls: { lastProfileByDevice: Record<string, string> };
};

const DEFAULTS: Demo = {
	version: 1,
	language: '',
	audio: { bgm: 70, se: 80 },
	controls: { lastProfileByDevice: {} },
};

const make = (key = 't', opts = {}) => new SettingsStore<Demo>(key, DEFAULTS, opts);

describe('SettingsStore', () => {
	beforeEach(() => localStorage.clear());

	it('returns defaults when empty', () => {
		expect(make().get()).toEqual(DEFAULTS);
	});

	it('persists patches and deep-merges on reload', () => {
		make().set({ audio: { se: 30 } });
		const s = make();
		expect(s.get().audio.se).toBe(30);
		expect(s.get().audio.bgm).toBe(DEFAULTS.audio.bgm);
		expect(s.get().language).toBe(DEFAULTS.language);
	});

	it('fills in keys added to the shape after the blob was written', () => {
		localStorage.setItem('t', JSON.stringify({ version: 1, audio: { bgm: 10 } }));
		expect(make().get()).toEqual({ ...DEFAULTS, audio: { bgm: 10, se: 80 } });
	});

	it('survives corrupt json', () => {
		localStorage.setItem('t', '{bad');
		expect(make().get()).toEqual(DEFAULTS);
	});

	// A blob is read back from disk: hand-edited, written by another build, half-written. A value
	// of the wrong type is dropped for its default; everything sound beside it is kept.
	it('keeps the default wherever the stored value has the wrong type', () => {
		localStorage.setItem(
			't',
			JSON.stringify({ version: 1, language: 7, audio: { bgm: 'loud', se: 30 }, controls: 'none' })
		);
		expect(make().get()).toEqual({ ...DEFAULTS, audio: { bgm: 70, se: 30 } });
	});

	it('does not let a number that is not one through, or a branch replaced by a scalar', () => {
		localStorage.setItem('t', JSON.stringify({ version: 1, audio: 5 }));
		expect(make().get().audio).toEqual(DEFAULTS.audio);
		localStorage.setItem('t', '{"version":1,"audio":{"bgm":1e999}}');
		expect(make().get().audio.bgm).toBe(70);
	});

	it('keeps record entries the defaults could not have named', () => {
		localStorage.setItem('t', JSON.stringify({ version: 1, controls: { lastProfileByDevice: { pad: 'arcade' } } }));
		expect(make().get().controls.lastProfileByDevice).toEqual({ pad: 'arcade' });
	});

	it('never mutates the defaults object', () => {
		make().set({ audio: { bgm: 1 } });
		expect(DEFAULTS.audio.bgm).toBe(70);
	});

	it('notifies subscribers, and unsubscribe works', () => {
		const s = make();
		let got: Demo | undefined;
		const off = s.on((v) => (got = v));
		s.set({ audio: { bgm: 5 } });
		expect(got!.audio.bgm).toBe(5);
		off();
		s.set({ audio: { bgm: 6 } });
		expect(got!.audio.bgm).toBe(5);
	});

	it('watch fires only when the selected value changes', () => {
		const s = make();
		const seen: number[] = [];
		s.watch(
			(v) => v.audio.bgm,
			(v) => seen.push(v)
		);
		s.set({ audio: { bgm: 50 } });
		s.set({ audio: { bgm: 50 } }); // same value
		s.set({ language: 'tc' }); // other branch
		s.set({ audio: { bgm: 20 } });
		expect(seen).toEqual([50, 20]);
	});

	it('watch(immediate) reports the current value up front', () => {
		const seen: number[] = [];
		make().watch(
			(v) => v.audio.bgm,
			(v) => seen.push(v),
			{ immediate: true }
		);
		expect(seen).toEqual([70]);
	});

	it('reset restores defaults and clears storage', () => {
		const s = make();
		s.set({ audio: { bgm: 1 } });
		s.reset();
		expect(s.get()).toEqual(DEFAULTS);
		expect(localStorage.getItem('t')).toBeNull();
		expect(make().get()).toEqual(DEFAULTS);
	});

	it('select reads one value', () => {
		const s = make();
		s.set({ audio: { bgm: 33 } });
		expect(s.select((v) => v.audio.bgm)).toBe(33);
	});

	it('records added to a Record branch merge rather than replace', () => {
		const s = make();
		s.set({ controls: { lastProfileByDevice: { '1:2': 'a' } } });
		const cur = s.get().controls.lastProfileByDevice;
		s.set({ controls: { lastProfileByDevice: { ...cur, '3:4': 'b' } } });
		expect(make().get().controls.lastProfileByDevice).toEqual({ '1:2': 'a', '3:4': 'b' });
	});

	it('accepts an injected storage instead of localStorage', () => {
		const mem = memoryStorage();
		new SettingsStore<Demo>('t', DEFAULTS, { storage: mem }).set({ audio: { bgm: 12 } });
		expect(localStorage.getItem('t')).toBeNull();
		expect(new SettingsStore<Demo>('t', DEFAULTS, { storage: mem }).get().audio.bgm).toBe(12);
	});
});

describe('SettingsStore versioning', () => {
	beforeEach(() => localStorage.clear());

	it('drops a blob from another version when no migrate is given', () => {
		localStorage.setItem('t', JSON.stringify({ version: 0, audio: { bgm: 5 } }));
		expect(make().get()).toEqual(DEFAULTS);
	});

	it('keeps what migrate salvages', () => {
		localStorage.setItem('t', JSON.stringify({ version: 0, volume: 5 }));
		const s = make('t', {
			migrate: (old: Record<string, unknown>) => ({ audio: { bgm: Number(old.volume) } }),
		});
		expect(s.get().audio.bgm).toBe(5);
		expect(s.get().audio.se).toBe(DEFAULTS.audio.se);
		expect(s.get().version).toBe(1);
	});
});

describe('SettingsStore writeDelay', () => {
	beforeEach(() => {
		localStorage.clear();
		vi.useFakeTimers();
	});

	it('coalesces writes and flushes on time', () => {
		const s = make('t', { writeDelay: 200 });
		s.set({ audio: { bgm: 1 } });
		s.set({ audio: { bgm: 2 } });
		expect(localStorage.getItem('t')).toBeNull(); // nothing written yet
		expect(s.get().audio.bgm).toBe(2); // …but reads are immediate
		vi.advanceTimersByTime(200);
		expect(JSON.parse(localStorage.getItem('t')!).audio.bgm).toBe(2);
		vi.useRealTimers();
	});

	it('flush() writes a pending change immediately', () => {
		const s = make('t', { writeDelay: 200 });
		s.set({ audio: { bgm: 3 } });
		s.flush();
		expect(JSON.parse(localStorage.getItem('t')!).audio.bgm).toBe(3);
		vi.useRealTimers();
	});
});
