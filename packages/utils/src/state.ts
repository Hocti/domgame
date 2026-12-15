/**
 * Frame-state helpers for deterministic simulation: quantise-and-clone, and a stable hash.
 *
 * Both exist for the same reason. A rollback netcode runs the *same* frame on two machines and
 * expects bit-identical results; floating point drifts apart long before anything visible goes
 * wrong, so the state is rounded to a fixed number of decimals every frame ({@link quantizeDeep})
 * and then compared as a single number ({@link hashState}). Rounding is cheap insurance: it
 * throws away digits no player can perceive and that no two engines agree on anyway.
 *
 * Import on its own: `import { quantizeDeep } from 'utils/state'`.
 */

/** 10^n for n = 0..6 — avoids `10 ** digits` in the inner loop. */
const POW = [1, 10, 100, 1000, 10000, 100000, 1000000] as const;

/**
 * Round to `digits` decimals, mapping `-0` to `0`.
 *
 * `-0` matters: it serialises as `-0` but compares equal to `0`, so one machine holding `-0`
 * and the other `0` is a hash mismatch with no behavioural difference — a desync alarm that
 * cannot be acted on. Non-finite values pass through untouched; catching those is
 * {@link hashState}'s job, not this one's.
 */
export function quantize(v: number, digits = 3): number {
	const p = POW[digits] ?? 10 ** digits;
	const r = Math.round(v * p) / p;
	return r === 0 ? 0 : r;
}

/**
 * Deep clone with every number quantised to `digits` decimals — one pass, one allocation per
 * node. This is the intended way to produce next-frame state: `const next = quantizeDeep(prev)`
 * leaves `prev` untouched (so a rollback ring buffer can hold it without copying again) while
 * `next` is free to be mutated by ordinary imperative physics code.
 *
 * Handles plain objects, arrays, and primitives — the shape a snapshot is allowed to have.
 * `undefined` properties are dropped, matching what a JSON round-trip would do, so a clone and
 * its serialised form always describe the same state. Class instances, `Map`, `Set` and
 * `Date` are **not** supported on purpose: none of them belong in a snapshot.
 */
export function quantizeDeep<T>(value: T, digits = 3): T {
	return walk(value, digits) as T;
}

/**
 * Round every number in an existing structure, in place and without allocating.
 *
 * The pair to {@link quantizeDeep}: clone-and-round on the way *into* a frame, round on the way
 * *out* of it. Rounding on the way out is what makes the stored frame identical to what a hash
 * of it sees — a desync check that compared full-precision floats would flag differences no
 * player could perceive and no engine agrees on.
 */
export function quantizeInPlace(value: unknown, digits = 3): void {
	if (value === null || typeof value !== 'object') return;
	if (Array.isArray(value)) {
		for (let i = 0; i < value.length; i++) {
			const child = value[i];
			if (typeof child === 'number') value[i] = quantize(child, digits);
			else quantizeInPlace(child, digits);
		}
		return;
	}
	const obj = value as Record<string, unknown>;
	for (const k in obj) {
		const child = obj[k];
		if (typeof child === 'number') obj[k] = quantize(child, digits);
		else quantizeInPlace(child, digits);
	}
}

function walk(v: unknown, digits: number): unknown {
	if (typeof v === 'number') return quantize(v, digits);
	if (v === null || typeof v !== 'object') return v;
	if (Array.isArray(v)) {
		const out = new Array(v.length);
		for (let i = 0; i < v.length; i++) out[i] = walk(v[i], digits);
		return out;
	}
	const out: Record<string, unknown> = {};
	for (const k in v) {
		const child = (v as Record<string, unknown>)[k];
		if (child !== undefined) out[k] = walk(child, digits);
	}
	return out;
}

/**
 * FNV-1a over a canonical serialisation of `value` — object keys sorted, so two states that
 * differ only in insertion order hash the same. The result is a 32-bit unsigned integer.
 *
 * Use it to compare a frame across two machines (netcode desync detection) or across two runs
 * of the same inputs (the replay-determinism test). It is a *fingerprint*, not a checksum:
 * equal hashes are overwhelmingly likely to mean equal states, and differing hashes always
 * mean differing states, which is the direction that matters.
 *
 * `NaN` and the infinities serialise as themselves rather than as `null` (what `JSON.stringify`
 * does), so a state that has gone non-finite hashes differently from one that has not.
 */
export function hashState(value: unknown): number {
	let h = 2166136261;
	const feed = (s: string): void => {
		for (let i = 0; i < s.length; i++) {
			h ^= s.charCodeAt(i);
			h = Math.imul(h, 16777619);
		}
	};
	emit(value, feed);
	return h >>> 0;
}

/** Canonical serialisation of `value`, pushed to `feed` in pieces (never built as one string). */
function emit(v: unknown, feed: (s: string) => void): void {
	if (v === null || v === undefined) return feed('n');
	switch (typeof v) {
		case 'number':
			return feed(String(v)); // NaN / Infinity stay visible, unlike JSON.stringify's `null`
		case 'boolean':
			return feed(v ? 't' : 'f');
		case 'string':
			feed('"');
			return feed(v);
		case 'object':
			break;
		default:
			return feed('?');
	}
	if (Array.isArray(v)) {
		feed('[');
		for (const item of v) {
			emit(item, feed);
			feed(',');
		}
		return feed(']');
	}
	feed('{');
	for (const k of Object.keys(v as object).sort()) {
		const child = (v as Record<string, unknown>)[k];
		if (child === undefined) continue;
		feed(k);
		feed(':');
		emit(child, feed);
		feed(',');
	}
	feed('}');
}

/**
 * Every number reachable from `value`, in canonical key order — for the "no illegal numbers"
 * guard: run the simulation for a few thousand frames, then assert they are all finite.
 */
export function allNumbers(value: unknown, out: number[] = []): number[] {
	if (typeof value === 'number') out.push(value);
	else if (value !== null && typeof value === 'object') {
		if (Array.isArray(value)) for (const item of value) allNumbers(item, out);
		else for (const k of Object.keys(value).sort()) allNumbers((value as Record<string, unknown>)[k], out);
	}
	return out;
}
