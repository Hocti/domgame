import { describe, expect, it } from 'vitest';
import { allNumbers, hashState, quantize, quantizeDeep } from '../src/state';

describe('quantize', () => {
	it('rounds to the given number of decimals', () => {
		expect(quantize(1.23456)).toBe(1.235);
		expect(quantize(1.23456, 1)).toBe(1.2);
		expect(quantize(1.23456, 0)).toBe(1);
	});

	it('maps -0 to 0 — the two hash differently but behave identically', () => {
		expect(Object.is(quantize(-0), 0)).toBe(true);
		expect(Object.is(quantize(-0.0001), 0)).toBe(true);
	});

	it('leaves non-finite values alone', () => {
		expect(quantize(Infinity)).toBe(Infinity);
		expect(Number.isNaN(quantize(NaN))).toBe(true);
	});
});

describe('quantizeDeep', () => {
	it('clones without touching the source', () => {
		const src = { a: { b: [1, 2] } };
		const out = quantizeDeep(src);
		out.a.b[0] = 99;
		expect(src.a.b[0]).toBe(1);
		expect(out).not.toBe(src);
		expect(out.a).not.toBe(src.a);
	});

	it('quantises every number it reaches', () => {
		const out = quantizeDeep({ x: 0.123456, list: [{ y: -0.98765 }] });
		expect(out.x).toBe(0.123);
		expect(out.list[0]!.y).toBe(-0.988);
	});

	it('keeps null, drops undefined — same shape a JSON round-trip would give', () => {
		const out = quantizeDeep({ a: null, b: undefined, c: 1 }) as Record<string, unknown>;
		expect(out.a).toBeNull();
		expect('b' in out).toBe(false);
		expect(out.c).toBe(1);
	});

	it('is idempotent — quantising a quantised state changes nothing', () => {
		const once = quantizeDeep({ v: 1 / 3, list: [2 / 7, -5 / 9] });
		expect(quantizeDeep(once)).toEqual(once);
	});
});

describe('hashState', () => {
	it('ignores key insertion order', () => {
		expect(hashState({ a: 1, b: 2 })).toBe(hashState({ b: 2, a: 1 }));
	});

	it('separates values that differ anywhere', () => {
		expect(hashState({ a: 1 })).not.toBe(hashState({ a: 1.001 }));
		expect(hashState([1, 2])).not.toBe(hashState([2, 1]));
		expect(hashState({ a: 1 })).not.toBe(hashState({ b: 1 }));
	});

	it('separates a string from a number that prints the same', () => {
		expect(hashState({ a: '1' })).not.toBe(hashState({ a: 1 }));
	});

	it('notices a state that has gone non-finite', () => {
		expect(hashState({ a: 0 })).not.toBe(hashState({ a: NaN }));
	});

	it('returns an unsigned 32-bit integer', () => {
		const h = hashState({ deep: { list: [1, 'two', true, null] } });
		expect(Number.isInteger(h)).toBe(true);
		expect(h).toBeGreaterThanOrEqual(0);
		expect(h).toBeLessThanOrEqual(0xffffffff);
	});
});

describe('allNumbers', () => {
	it('finds every number in the tree', () => {
		expect(allNumbers({ a: 1, b: [2, { c: 3 }], d: 'x' }).sort()).toEqual([1, 2, 3]);
	});
});
