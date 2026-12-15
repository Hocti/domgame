import { describe, it, expect, vi } from 'vitest';
import { Rng, hashSeed, randomSeed } from '../src/rng';

describe('hashSeed', () => {
	it('is stable for the same string', () => {
		expect(hashSeed('match-42')).toEqual(hashSeed('match-42'));
	});

	it('separates inputs of any length, including one-character and empty ones', () => {
		const seeds = ['', 'a', 'b', 'ab', 'ba', 'match-42', 'match-43', 'x'.repeat(5000)];
		const words = seeds.map((s) => hashSeed(s).join(','));
		expect(new Set(words).size).toBe(seeds.length);
	});
});

describe('Rng', () => {
	it('replays the same stream for the same seed', () => {
		const a = new Rng('match-42');
		const b = new Rng('match-42');
		const first = Array.from({ length: 100 }, () => a.next());
		const second = Array.from({ length: 100 }, () => b.next());
		expect(first).toEqual(second);
	});

	it('gives unrelated streams to different seeds, however similar', () => {
		const a = Array.from({ length: 10 }, () => new Rng('seed-a').next());
		const b = new Rng('seed-b').next();
		expect(a[0]).not.toBe(b);
		// a single-character difference must not leave the streams correlated
		expect(Math.abs(new Rng('a').next() - new Rng('b').next())).toBeGreaterThan(0.01);
	});

	it('treats a number seed as its string form', () => {
		expect(new Rng(1).next()).toBe(new Rng('1').next());
	});

	it('stays inside [0, 1)', () => {
		const rng = new Rng('range');
		for (let i = 0; i < 10000; i++) {
			const v = rng.next();
			expect(v).toBeGreaterThanOrEqual(0);
			expect(v).toBeLessThan(1);
		}
	});

	it('is roughly uniform', () => {
		const rng = new Rng('uniform');
		const buckets = new Array(10).fill(0);
		const n = 100000;
		for (let i = 0; i < n; i++) buckets[Math.floor(rng.next() * 10)]++;
		// every tenth should hold ~10% — allow a generous ±1.5%
		for (const count of buckets) expect(Math.abs(count / n - 0.1)).toBeLessThan(0.015);
	});

	it('range / spread / int / chance respect their bounds', () => {
		const rng = new Rng('bounds');
		for (let i = 0; i < 5000; i++) {
			expect(rng.range(2, 5)).toBeGreaterThanOrEqual(2);
			expect(rng.range(2, 5)).toBeLessThan(5);
			expect(Math.abs(rng.spread(0.25))).toBeLessThanOrEqual(0.25);
			const n = rng.int(1, 5);
			expect(Number.isInteger(n)).toBe(true);
			expect(n).toBeGreaterThanOrEqual(1);
			expect(n).toBeLessThanOrEqual(5);
		}
		expect(rng.chance(0)).toBe(false);
		expect(rng.chance(1)).toBe(true);
	});

	it('int covers both ends', () => {
		const rng = new Rng('int-ends');
		const seen = new Set<number>();
		for (let i = 0; i < 500; i++) seen.add(rng.int(1, 5));
		expect([...seen].sort()).toEqual([1, 2, 3, 4, 5]);
	});

	it('pick and shuffle are deterministic permutations', () => {
		const items = ['a', 'b', 'c', 'd', 'e'];
		expect(new Rng('pick').pick(items)).toBe(new Rng('pick').pick(items));
		const shuffled = new Rng('shuffle').shuffle([...items]);
		expect([...shuffled].sort()).toEqual(items);
		expect(new Rng('shuffle').shuffle([...items])).toEqual(shuffled);
	});

	it('gaussian centres on 0 with sd ~1', () => {
		const rng = new Rng('gauss');
		const n = 50000;
		let sum = 0;
		let sumSq = 0;
		for (let i = 0; i < n; i++) {
			const v = rng.gaussian();
			sum += v;
			sumSq += v * v;
		}
		expect(Math.abs(sum / n)).toBeLessThan(0.03);
		expect(Math.abs(Math.sqrt(sumSq / n) - 1)).toBeLessThan(0.03);
	});

	it('gaussian uses no transcendental functions, so every engine agrees', () => {
		const spies = (['log', 'cos', 'sin', 'exp'] as const).map((f) => vi.spyOn(Math, f));
		new Rng('gauss').gaussian();
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
		vi.restoreAllMocks();
	});

	it('forks are independent of each other and of the parent', () => {
		const parent = new Rng('root');
		const left = parent.fork('left');
		const right = parent.fork('right');
		expect(left.next()).not.toBe(right.next());
		// a fork is reproducible from the parent seed alone — draws from the parent in between
		// must not change what the fork produces
		const fresh = new Rng('root');
		fresh.next();
		fresh.next();
		expect(fresh.fork('left').next()).toBe(new Rng('root').fork('left').next());
	});

	it('save / load rewinds the stream', () => {
		const rng = new Rng('rollback');
		rng.next();
		const snap = rng.save();
		const after = Array.from({ length: 5 }, () => rng.next());
		rng.load(snap);
		expect(Array.from({ length: 5 }, () => rng.next())).toEqual(after);
	});

	it('randomSeed differs between calls', () => {
		expect(randomSeed()).not.toBe(randomSeed());
	});
});
