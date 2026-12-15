/**
 * Deterministic seeded random — no dependency on anything else in this package, so it can be
 * imported on its own: `import { Rng } from 'utils/rng'` (the export map points at this source
 * file, not at a build).
 *
 * `new Rng(seed)` takes **any string, any length** — `''`, `'a'`, a UUID, a whole sentence —
 * and turns it into one fixed stream: the same seed always yields the same numbers, on every
 * machine, every run, forever. That is what makes it usable for replays, for a shared match
 * seed in netcode, and for "this level always generates the same way" content.
 *
 * `Math.random()` can do none of that, so prefer an `Rng` anywhere the result has to be
 * reproducible; keep `Math.random()` for cosmetic-only jitter.
 *
 *   const rng = new Rng('match-42');
 *   rng.next();              // 0..1, same value every time for this seed
 *   rng.range(-0.2, 0.2);    // aim error
 *   rng.pick(['a', 'b']);
 *   const snap = rng.save(); // …rewind later with rng.load(snap) — rollback-friendly
 */

/** The generator's whole state: four 32-bit words. Structured-clone / JSON safe. */
export type RngState = [number, number, number, number];

/**
 * cyrb128 — any string to four well-mixed 32-bit words. Short and long inputs are equally
 * scrambled (`'a'` and `'b'` give unrelated streams), and every character counts, so this is
 * also a fine general-purpose string hash: `hashSeed(s)[0] >>> 0` is a stable 32-bit id.
 */
export function hashSeed(seed: string): RngState {
	let h1 = 1779033703;
	let h2 = 3144134277;
	let h3 = 1013904242;
	let h4 = 2773480762;
	for (let i = 0; i < seed.length; i++) {
		const k = seed.charCodeAt(i);
		h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
		h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
		h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
		h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
	}
	h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
	h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
	h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
	h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
	// `| 0` keeps them as signed 32-bit ints — the state stays four small integers.
	return [(h1 ^ h2 ^ h3 ^ h4) | 0, (h2 ^ h1) | 0, (h3 ^ h1) | 0, (h4 ^ h1) | 0];
}

/** A fresh unpredictable seed string — for "a different match every time you press start". */
export function randomSeed(): string {
	return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/**
 * Seeded pseudo-random generator (sfc32: fast, 128-bit state, passes PractRand — far better
 * distributed than the usual one-liner LCGs, and cheap enough to call every frame).
 */
export class Rng {
	/** The seed this generator is running from — keep it to reproduce the run. */
	seed = '';
	private s: RngState = [0, 0, 0, 0];

	/** A number seed is accepted for convenience; it is stringified, so `1` and `'1'` match. */
	constructor(seed: string | number = randomSeed()) {
		this.reseed(seed);
	}

	/**
	 * Point this generator at another seed, exactly as if it had just been constructed with it.
	 *
	 * The pair to {@link load}, and the difference matters: `load` resumes a *stream* from a
	 * snapshot, this one starts a new stream from a name. It exists so that "the random number for
	 * this object on this frame" can be drawn without allocating a generator per draw — see the
	 * frame-derived draws in the multiplayer template, which is the pattern netcode wants: no rng state
	 * carried in the snapshot at all, so nothing can drift and a rollback has nothing to restore.
	 */
	reseed(seed: string | number = randomSeed()): this {
		this.seed = String(seed);
		this.s = hashSeed(this.seed);
		// sfc32 needs a few discarded rounds before its output is well mixed.
		for (let i = 0; i < 12; i++) this.next();
		return this;
	}

	/** Next float in [0, 1). Every other method is built on this one. */
	next(): number {
		const s = this.s;
		const t = (((s[0] + s[1]) | 0) + s[3]) | 0;
		s[3] = (s[3] + 1) | 0;
		s[0] = s[1] ^ (s[1] >>> 9);
		s[1] = (s[2] + (s[2] << 3)) | 0;
		s[2] = ((s[2] << 21) | (s[2] >>> 11)) + t;
		s[2] |= 0;
		return (t >>> 0) / 4294967296;
	}

	/** Float in [min, max). */
	range(min: number, max: number): number {
		return min + this.next() * (max - min);
	}

	/** Float in [-magnitude, +magnitude) — the usual "random error around a target". */
	spread(magnitude: number): number {
		return this.range(-magnitude, magnitude);
	}

	/** Integer in [min, max] (both ends included). */
	int(min: number, max: number): number {
		return min + Math.floor(this.next() * (max - min + 1));
	}

	/** True with probability `p` (0 = never, 1 = always). */
	chance(p = 0.5): boolean {
		return this.next() < p;
	}

	/** One item of a non-empty list. */
	pick<T>(items: readonly T[]): T {
		return items[Math.floor(this.next() * items.length)] as T;
	}

	/** Fisher–Yates, in place, returning the same array. */
	shuffle<T>(items: T[]): T[] {
		for (let i = items.length - 1; i > 0; i--) {
			const j = Math.floor(this.next() * (i + 1));
			[items[i], items[j]] = [items[j] as T, items[i] as T];
		}
		return items;
	}

	/**
	 * Roughly normal-distributed, mean 0, standard deviation 1 — for error that clusters near
	 * zero with the occasional big miss, which reads as more human than a flat `spread()`.
	 *
	 * The sum of twelve uniforms minus six (Irwin–Hall), not Box–Muller: it uses only addition,
	 * which IEEE 754 specifies bit for bit, so every engine returns the same number. `Math.log`
	 * and `Math.cos` are not specified that tightly and do differ between V8 builds, which is a
	 * desync in any simulation that draws from here. Bounded to ±6; ±3 covers 99.7%.
	 */
	gaussian(): number {
		let sum = 0;
		for (let i = 0; i < 12; i++) sum += this.next();
		return sum - 6;
	}

	/**
	 * An independent generator derived from this one's seed. Give each consumer (each CPU
	 * paddle, the level generator, …) its own fork: they then draw from separate streams, so
	 * adding a call in one place cannot shift what every other place gets.
	 */
	fork(label: string): Rng {
		return new Rng(`${this.seed}/${label}`);
	}

	/** Snapshot of the internal state — for rollback / replay. */
	save(): RngState {
		return [...this.s] as RngState;
	}

	/** Restore a snapshot taken by {@link save}. */
	load(state: RngState): void {
		this.s = [...state] as RngState;
	}
}
