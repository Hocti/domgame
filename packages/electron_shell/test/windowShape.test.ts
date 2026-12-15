// The window-placement arithmetic. It is pure so it can be pinned here rather than only in a
// running electron app, where a wrong answer shows up as "the window jumped" on a machine the
// author does not have — a second monitor, or one smaller than the minimum window.
import { describe, it, expect } from 'vitest';
import { ASPECTS, WINDOW_SHAPE, clampToShape, centredOn, keepInside, minSizeFor, nearestAspect } from '../src/windowShape';

const { minWidth, minHeight } = WINDOW_SHAPE;
/** A size is legal when it is one of the four shapes, at or above the minimum box. */
const legal = ([w, h]: [number, number]) =>
	w >= minWidth && h >= minHeight && ASPECTS.some((a) => Math.abs(w - h * a) <= 1 + a);

describe('minSizeFor', () => {
	it('covers the 1280x800 box in each shape, which is a different size in each', () => {
		expect(minSizeFor(4 / 3)).toEqual([1280, 960]); // out of height first
		expect(minSizeFor(16 / 10)).toEqual([1280, 800]); // the box itself
		expect(minSizeFor(16 / 9)).toEqual([1422, 800]); // out of width first
		expect(minSizeFor(21 / 9)).toEqual([1866, 800]);
		for (const a of ASPECTS) expect(legal(minSizeFor(a))).toBe(true);
	});
});

describe('nearestAspect', () => {
	it('picks the shape closest in proportion, not in raw difference', () => {
		expect(nearestAspect(1.5)).toBe(16 / 10); // between 4:3 and 16:10, nearer 16:10
		expect(nearestAspect(1.36)).toBe(4 / 3);
		expect(nearestAspect(1.75)).toBe(16 / 9);
		expect(nearestAspect(3.5)).toBe(21 / 9); // 32:9 ultrawide, clamped to the widest offered
		expect(nearestAspect(0.8)).toBe(4 / 3); // a portrait drag, snapped to the squarest offered
	});

	it('drops a shape whose own minimum could not fit the screen', () => {
		// 4:3 would demand 1280x960 — taller than a 1600x900 laptop panel, so a drag there can
		// never land on it however square the player pulls the window.
		const laptop = { width: 1600, height: 900 };
		expect(nearestAspect(1.34, laptop)).toBe(16 / 10);
		expect(nearestAspect(2.5, laptop)).toBe(16 / 9); // 21:9 needs 1866 wide; it does not fit either
	});
});

describe('clampToShape', () => {
	it('leaves a legal size alone', () => {
		expect(clampToShape(1920, 1080)).toEqual([1920, 1080]);
		expect(clampToShape(1280, 800)).toEqual([1280, 800]); // the minimum, exactly 16:10
		expect(clampToShape(2520, 1080)).toEqual([2520, 1080]); // exactly 21:9
		expect(clampToShape(1600, 1200)).toEqual([1600, 1200]); // 4:3 is one of the four now
	});

	it('lifts anything under the minimum, in the shape it was dragged to', () => {
		expect(clampToShape(800, 600)).toEqual([1280, 960]); // 4:3 in, 4:3 out
		expect(clampToShape(1280, 720)).toEqual([1422, 800]); // 16:9 in, the smallest legal 16:9
	});

	it('snaps a shape that is between two of the four to the nearer one', () => {
		// The bug this rule exists for: a drag used to be legal anywhere between 16:10 and 21:9,
		// so the window settled on whatever the corner happened to be at — a shape no layout in
		// the game was drawn for.
		const [w, h] = clampToShape(1700, 1000); // 1.70 — between 16:10 and 16:9
		expect(w / h).toBeCloseTo(16 / 9, 3);
		expect(legal([w, h])).toBe(true);
		expect(clampToShape(1500, 1100)).toEqual([1500, 1125]); // 1.36 → 4:3
	});

	it('keeps the larger of the two ways to draw the shape over the drag', () => {
		// A corner-drag should read as a resize: the dimension the player pulled survives and the
		// other grows to meet it, rather than the window collapsing back inside what they drew.
		expect(clampToShape(3840, 1080)).toEqual([3840, 1646]); // 32:9 in, 21:9 out, width kept
		expect(clampToShape(1600, 1400)).toEqual([1867, 1400]); // very square: the width gives way up
	});

	it('gives way to the screen, in the shape it settled on', () => {
		const area = { width: 1920, height: 1032 };
		const size = clampToShape(3000, 2000, area);
		expect(size).toEqual([1651, 1032]);
		expect(legal(size)).toBe(true);
	});

	it('keeps the minimum even on a screen too small to hold it', () => {
		// A window that fits a 1024x768 monitor is a window the game cannot draw in.
		expect(clampToShape(1280, 800, { width: 1024, height: 768 })).toEqual([1280, 800]);
	});

	it('is stable: snapping an already-snapped size changes nothing', () => {
		// The snap runs off the resize event, and its own setContentSize fires another one — so a
		// result that moved a second time would never settle.
		for (let i = 0; i < 2000; i++) {
			const w = 200 + Math.floor(Math.random() * 5000);
			const h = 200 + Math.floor(Math.random() * 4000);
			const area =
				Math.random() < 0.5
					? undefined
					: { width: 1024 + Math.floor(Math.random() * 3000), height: 600 + Math.floor(Math.random() * 2000) };
			const once = clampToShape(w, h, area);
			expect(legal(once)).toBe(true);
			expect(clampToShape(once[0], once[1], area)).toEqual(once);
		}
	});
});

describe('centredOn', () => {
	it('centres on the given screen, not on the desktop origin', () => {
		const second = { x: 1920, y: 0, width: 2560, height: 1440 };
		expect(centredOn(second, { width: 1280, height: 828 })).toEqual({ x: 2560, y: 306 });
	});
});

describe('keepInside', () => {
	const screen2 = { x: 1920, y: 0, width: 1920, height: 1040 };

	it('leaves a window that already fits exactly where the player put it', () => {
		expect(keepInside(screen2, { x: 2000, y: 40, width: 1280, height: 828 })).toEqual({ x: 2000, y: 40 });
	});

	// The regression that made "move to screen" look broken: the window arrives on the second
	// monitor, something resizes it, setContentSize anchors the top-left — and the window is now
	// hanging off that monitor far enough to count as being back on the first one.
	it('pulls a window that a resize left hanging off the right edge back onto its screen', () => {
		const hanging = { x: 3200, y: 40, width: 1280, height: 828 }; // right edge at 4480 > 3840
		expect(keepInside(screen2, hanging)).toEqual({ x: 2560, y: 40 });
	});

	it('pulls one back onto the screen it fell off to the left / above', () => {
		expect(keepInside(screen2, { x: 1000, y: -300, width: 1280, height: 828 })).toEqual({ x: 1920, y: 0 });
	});

	it('pins a window bigger than the screen to the top-left instead of dragging it about', () => {
		const small = { x: 0, y: 0, width: 1024, height: 768 };
		expect(keepInside(small, { x: 40, y: 40, width: 1280, height: 828 })).toEqual({ x: 0, y: 0 });
	});
});
