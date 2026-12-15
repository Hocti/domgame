// A typed, persisted settings tree: read it synchronously, patch it partially, subscribe
// to the bits you care about.
//
// The *shape* belongs to the app (`type GameSettings = { audio: { bgm: number } … }`) — this
// class only knows how to load it, merge patches into it, persist it and announce changes.
// Missing keys always fall back to the defaults, so adding a field to the shape is safe for
// players who already have a stored blob.
import { clone, conform, deepMerge, isPlainObject, type DeepPartial } from './merge';
import { defaultStorage, type SettingsStorage } from './storage';

export type SettingsStoreOptions<T> = {
	/** Defaults to localStorage (memory when unavailable). */
	storage?: SettingsStorage;
	/**
	 * Coalesce writes for this many ms. `0` (default) writes on every `set()`; a small value
	 * (~200) keeps a dragged volume slider from hammering localStorage. Pending writes are
	 * flushed on `pagehide` and by `flush()`.
	 */
	writeDelay?: number;
	/**
	 * Called when the stored blob's `version` differs from the defaults' — return the parts
	 * worth keeping (they are merged over the defaults). Without it, a version mismatch
	 * resets to defaults. Only consulted when the shape has a `version` field.
	 */
	migrate?: (stored: Record<string, unknown>, storedVersion: unknown) => DeepPartial<T>;
};

export class SettingsStore<T extends object> {
	readonly storageKey: string;
	private readonly defaults: T;
	private readonly storage: SettingsStorage;
	private readonly writeDelay: number;
	private readonly migrate?: SettingsStoreOptions<T>['migrate'];
	private value: T;
	private subs = new Set<(v: T) => void>();
	private timer: ReturnType<typeof setTimeout> | null = null;

	constructor(storageKey: string, defaults: T, options: SettingsStoreOptions<T> = {}) {
		this.storageKey = storageKey;
		this.defaults = defaults;
		this.storage = options.storage ?? defaultStorage();
		this.writeDelay = options.writeDelay ?? 0;
		this.migrate = options.migrate;
		this.value = this.load();
		if (this.writeDelay > 0 && typeof window !== 'undefined') {
			window.addEventListener('pagehide', () => this.flush());
		}
	}

	//read=========================================================

	/** The whole tree. Treat it as read-only — `set()` is the only way to change it. */
	get(): T {
		return this.value;
	}

	/** One value out of the tree: `settings.select(s => s.audio.bgm)`. */
	select<R>(pick: (s: T) => R): R {
		return pick(this.value);
	}

	//write========================================================

	/** Merge a partial patch in, persist, notify: `settings.set({ audio: { bgm: 50 } })`. */
	set(patch: DeepPartial<T>): void {
		this.value = deepMerge(this.value, patch);
		this.schedule();
		this.emit();
	}

	/** Back to the defaults (and wipe the stored blob). */
	reset(): void {
		this.value = clone(this.defaults);
		if (this.timer !== null) {
			clearTimeout(this.timer);
			this.timer = null;
		}
		try {
			this.storage.removeItem(this.storageKey);
		} catch {
			/* ignore — the in-memory value is still correct */
		}
		this.emit();
	}

	/** Write a delayed save out now (called automatically on `pagehide`). */
	flush(): void {
		if (this.timer === null) return;
		clearTimeout(this.timer);
		this.timer = null;
		this.write();
	}

	//subscribe====================================================

	/** Every change. Returns an unsubscribe function. */
	on(cb: (v: T) => void): () => void {
		this.subs.add(cb);
		return () => void this.subs.delete(cb);
	}

	/**
	 * Changes to one value only — `watch(s => s.audio.bgm, v => bus.setBgmVolume(v))`.
	 * Compared with `Object.is`, so it works for scalars and for whole branches (a branch
	 * keeps its identity while nothing under it is patched).
	 */
	watch<R>(pick: (s: T) => R, cb: (v: R, prev: R) => void, opts: { immediate?: boolean } = {}): () => void {
		let prev = pick(this.value);
		if (opts.immediate) cb(prev, prev);
		return this.on((v) => {
			const next = pick(v);
			if (Object.is(next, prev)) return;
			const before = prev;
			prev = next;
			cb(next, before);
		});
	}

	//internals====================================================

	private emit(): void {
		for (const cb of this.subs) cb(this.value);
	}

	private schedule(): void {
		if (this.writeDelay <= 0) {
			this.write();
			return;
		}
		if (this.timer === null) {
			this.timer = setTimeout(() => {
				this.timer = null;
				this.write();
			}, this.writeDelay);
		}
	}

	private write(): void {
		try {
			this.storage.setItem(this.storageKey, JSON.stringify(this.value));
		} catch {
			/* quota / private mode — the session still works, it just won't be remembered */
		}
	}

	private load(): T {
		const base = clone(this.defaults);
		let raw: string | null = null;
		try {
			raw = this.storage.getItem(this.storageKey);
		} catch {
			return base;
		}
		if (!raw) return base;

		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			return base; // corrupt blob — better a fresh start than a crash
		}
		if (!isPlainObject(parsed)) return base;

		const wanted = (this.defaults as Record<string, unknown>).version;
		const stored = parsed.version;
		const kept = wanted !== undefined && stored !== wanted ? this.migrate?.(parsed, stored) : parsed;
		// Whatever survives is only as trustworthy as the disk it came from — see `conform`.
		return deepMerge(base, conform(base, kept ?? {}) ?? {});
	}
}
