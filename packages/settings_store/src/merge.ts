/** A patch that may touch any subset of a settings tree, at any depth. */
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Merge `patch` into `base`, recursing into plain objects and replacing everything else
 * (arrays included — a settings array is a value, not something to splice).
 *
 * Branches the patch does not mention keep their identity, which is what makes
 * `watch(s => s.audio, …)` fire only when the audio branch actually changed.
 */
export function deepMerge<T>(base: T, patch: DeepPartial<T>): T {
	const out = { ...(base as object) } as Record<string, unknown>;
	for (const k in patch) {
		const pv = (patch as Record<string, unknown>)[k];
		if (pv === undefined) continue;
		const bv = out[k];
		out[k] = isPlainObject(pv) && isPlainObject(bv) ? deepMerge(bv, pv as DeepPartial<typeof bv>) : pv;
	}
	return out as T;
}

/** Structural copy of the defaults, so a store can never hand out (or mutate) the shared literal. */
export function clone<T>(v: T): T {
	if (Array.isArray(v)) return v.map((x) => clone(x)) as unknown as T;
	if (isPlainObject(v)) {
		const out: Record<string, unknown> = {};
		for (const k in v) out[k] = clone(v[k]);
		return out as T;
	}
	return v;
}

/**
 * The parts of an untrusted `stored` tree that have the type the defaults have at the same place.
 *
 * A settings blob is read back from disk, and disk is edited by hand, written by an older build,
 * and shared between builds on one origin. `{ "audio": { "bgm": "loud" } }` merged in as it is
 * hands a string to code that does arithmetic on it; `{ "audio": 5 }` replaces a whole branch with
 * a number and the first `settings.get().audio.bgm` throws before the game has drawn a frame.
 * Dropped here instead, the default stands in for exactly the value that was wrong.
 *
 * Checked against the defaults, because that is the only description of the shape a store has: a
 * key the defaults do not mention (a record's entries) and a default of `null` say nothing about
 * what belongs there, so those pass through.
 */
export function conform<T>(defaults: T, stored: unknown): DeepPartial<T> | undefined {
	if (defaults === null || defaults === undefined) return stored as DeepPartial<T>;
	if (Array.isArray(defaults)) return Array.isArray(stored) ? (stored as DeepPartial<T>) : undefined;
	if (isPlainObject(defaults)) {
		if (!isPlainObject(stored)) return undefined;
		const out: Record<string, unknown> = {};
		for (const k in stored) {
			const kept = k in defaults ? conform(defaults[k], stored[k]) : stored[k];
			if (kept !== undefined) out[k] = kept;
		}
		return out as DeepPartial<T>;
	}
	if (typeof stored !== typeof defaults) return undefined;
	if (typeof stored === 'number' && !Number.isFinite(stored)) return undefined;
	return stored as DeepPartial<T>;
}
