// "How much of the screen, and what shape" — the arithmetic a settings panel offers instead of a
// list of resolutions. Pure, so it is pinned here rather than only in a running shell, where a
// wrong answer is a window that opens off the edge of a monitor the author does not own.
import { describe, it, expect } from 'vitest';
import {
	ASPECT_RATIOS,
	aspectChoices,
	fullSizeFor,
	matchedAspectKey,
	minPercent,
	minSizeFor,
	nearestAspectKey,
	percentOfScreen,
	ratioOf,
	sizeAtPercent,
	type WindowShape,
} from '../src/index';

/** What the electron/steam shells report. */
const SHAPE: WindowShape = {
	minWidth: 1280,
	minHeight: 800,
	minAspect: 4 / 3,
	maxAspect: 21 / 9,
	aspects: [4 / 3, 16 / 10, 16 / 9, 21 / 9],
};

const HD = { width: 1920, height: 1080 };
const LAPTOP = { width: 1600, height: 900 };
const UW = { width: 3440, height: 1440 };

describe('minSizeFor', () => {
	it('covers the minimum *box*, which is a different size in every shape', () => {
		expect(minSizeFor(ASPECT_RATIOS['4:3'], SHAPE)).toEqual([1280, 960]);
		expect(minSizeFor(ASPECT_RATIOS['16:10'], SHAPE)).toEqual([1280, 800]);
		expect(minSizeFor(ASPECT_RATIOS['16:9'], SHAPE)).toEqual([1422, 800]);
		expect(minSizeFor(ASPECT_RATIOS['21:9'], SHAPE)).toEqual([1866, 800]);
	});

	// Measured in whole pixels, which is what a window is: 1422 wide at 16:9 is 799.875 tall and
	// therefore 800 on screen. A minimum a pixel wider than that would rule the shape out on a
	// screen exactly wide enough for it — a 1080p panel at 135% is 1422x800 logical.
	it('is the smallest whole-pixel window that still covers it', () => {
		for (const r of Object.values(ASPECT_RATIOS)) {
			const [w, h] = minSizeFor(r, SHAPE);
			expect(w).toBeGreaterThanOrEqual(SHAPE.minWidth);
			expect(h).toBeGreaterThanOrEqual(SHAPE.minHeight);
			// one pixel narrower stops covering it — through the width rule or the height one
			expect(w - 1 < SHAPE.minWidth || Math.round((w - 1) / r) < SHAPE.minHeight).toBe(true);
		}
	});

	it('leaves the screen its own shape when that is all it has room for', () => {
		const scaled = { width: 1422, height: 800 }; // 1920x1080 at 135%
		expect(aspectChoices(scaled, SHAPE)).toEqual(['16:10', '16:9']);
		expect(sizeAtPercent(100, ASPECT_RATIOS['16:9'], scaled, SHAPE)).toEqual([1422, 800]);
	});
});

describe('fullSizeFor / sizeAtPercent', () => {
	it('100% is the whole screen when the shapes agree, and the largest box that fits when not', () => {
		expect(fullSizeFor(ASPECT_RATIOS['16:9'], HD)).toEqual([1920, 1080]);
		expect(fullSizeFor(ASPECT_RATIOS['4:3'], HD)).toEqual([1440, 1080]); // out of height
		expect(fullSizeFor(ASPECT_RATIOS['21:9'], HD)).toEqual([1920, 823]); // out of width
	});

	it('scales that box, and stops at the minimum rather than going under it', () => {
		// The 16:9 box on a 21:9 monitor is 2560 wide, not 3440 — the percentage is of the box.
		expect(sizeAtPercent(75, ASPECT_RATIOS['16:9'], UW, SHAPE)).toEqual([1920, 1080]);
		// 10% of a 1080p screen is 192px wide: what comes back is the smallest legal 16:10 window,
		// not a tenth of anything. The row stops offering those steps — see minPercent.
		expect(sizeAtPercent(10, ASPECT_RATIOS['16:10'], HD, SHAPE)).toEqual([1280, 800]);
	});

	it('reads a real window back as the percentage it is, on the offered grid', () => {
		expect(percentOfScreen(1440, ASPECT_RATIOS['16:9'], HD)).toBe(75);
		expect(percentOfScreen(1500, ASPECT_RATIOS['16:9'], HD)).toBe(80); // 78.1 → nearest step
	});

	it('minPercent is the step the minimum window itself sits on, and 100 when only one size fits', () => {
		expect(minPercent(ASPECT_RATIOS['16:9'], UW, SHAPE)).toBe(55); // 1422 of a 2560-wide box
		expect(minPercent(ASPECT_RATIOS['16:9'], HD, SHAPE)).toBe(70); // 1422/1920 = 74.1% → 70
		expect(minPercent(ASPECT_RATIOS['16:10'], { width: 1280, height: 800 }, SHAPE)).toBe(100);
	});

	// The bottom of the row and the smallest window have to be the same thing, in both directions:
	// the step reads back as itself, and applying it gives the minimum rather than something past
	// it. A row that started above the minimum could not show a minimum-sized window, and could
	// never return to one — a player who nudged the slider up was stuck there.
	it('the bottom step is the minimum window, and reads back as itself', () => {
		for (const screen of [HD, LAPTOP, UW, { width: 1422, height: 800 }]) {
			for (const key of aspectChoices(screen, SHAPE)) {
				const r = ASPECT_RATIOS[key];
				const min = minPercent(r, screen, SHAPE);
				expect(sizeAtPercent(min, r, screen, SHAPE)).toEqual(minSizeFor(r, SHAPE));
				expect(percentOfScreen(minSizeFor(r, SHAPE)[0], r, screen, SHAPE)).toBe(min);
			}
		}
	});
});

describe('choosing a shape', () => {
	it('offers only shapes whose own minimum fits the screen', () => {
		expect(aspectChoices(HD, SHAPE)).toEqual(['4:3', '16:10', '16:9', '21:9']);
		// 4:3 wants 1280x960 and 21:9 wants 1866x800 — neither exists on a 1600x900 panel.
		expect(aspectChoices(LAPTOP, SHAPE)).toEqual(['16:10', '16:9']);
	});

	it('picks the nearest in proportion, from what the screen allows', () => {
		expect(nearestAspectKey(1920 / 1080, HD, SHAPE)).toBe('16:9');
		expect(nearestAspectKey(3440 / 1440, UW, SHAPE)).toBe('21:9');
		expect(nearestAspectKey(1.34, LAPTOP, SHAPE)).toBe('16:10'); // 4:3 does not fit there
	});

	it('reads a window back as one of the four, or as nothing at all', () => {
		expect(matchedAspectKey(1920, 1080)).toBe('16:9');
		expect(matchedAspectKey(1423, 800)).toBe('16:9'); // the rounded minimum still counts
		expect(matchedAspectKey(1280, 960)).toBe('4:3');
		expect(matchedAspectKey(1500, 1000)).toBeUndefined(); // 3:2 — the 'custom' reading
	});

	it("'custom' has no ratio of its own: it keeps whatever is on screen", () => {
		expect(ratioOf('16:10', 1.5)).toBeCloseTo(1.6);
		expect(ratioOf('custom', 1.5)).toBe(1.5);
	});
});
