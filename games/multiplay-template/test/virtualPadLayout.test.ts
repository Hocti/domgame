// The rules the pad editor enforces while a thumb is dragging a button around. They are pure
// geometry, so they are pinned here rather than through a simulated drag: the editor is only
// as trustworthy as "can this button sit here?" and "how big may it get?".
import { describe, it, expect, beforeEach } from 'vitest';
import type { PadWidget } from 'domvirtualpad';
import {
	defaultPadLayout,
	editedPadLayout,
	overlapFraction,
	clampWidgetScale,
	MAX_OVERLAP,
	MIN_WIDGET_SCALE,
	MAX_WIDGET_SCALE,
} from '../src/components/VirtualPad';
import { settings, DEFAULT_SETTINGS } from '../src/store/settings';

const circle = (x: number, y: number, r: number) => ({ c: { x, y }, r });
/** shortcut buttons carry no radius of their own — every widget this file touches does */
const radiusOf = (w: PadWidget): number => ('radius' in w ? w.radius : NaN);

beforeEach(() => {
	// an array is replaced by the merge, so this really does clear previous edits
	settings.set({ virtualPad: { layout: [...DEFAULT_SETTINGS.virtualPad.layout] } });
});

describe('overlap rule', () => {
	it('is 0 for circles that only touch', () => {
		expect(overlapFraction(circle(0, 0, 50), circle(100, 0, 50))).toBe(0);
		expect(overlapFraction(circle(0, 0, 50), circle(300, 0, 50))).toBe(0);
	});

	it('is 1 when one button is buried in another — never allowed', () => {
		expect(overlapFraction(circle(0, 0, 50), circle(0, 0, 50))).toBe(1); // exactly stacked
		expect(overlapFraction(circle(0, 0, 60), circle(5, 0, 20))).toBe(1); // small one swallowed
		expect(1).toBeGreaterThan(MAX_OVERLAP);
	});

	it('measures the shared area against the smaller button', () => {
		// centres one radius apart: the classic lens, ~39% of a circle's area
		const f = overlapFraction(circle(0, 0, 50), circle(50, 0, 50));
		expect(f).toBeGreaterThan(0.35);
		expect(f).toBeLessThan(0.45);
		expect(f).toBeGreaterThan(MAX_OVERLAP); // so the editor refuses this placement
	});

	it('allows the quarter-overlap the rule promises', () => {
		// nudged apart until only a sliver is shared
		const f = overlapFraction(circle(0, 0, 50), circle(78, 0, 50));
		expect(f).toBeGreaterThan(0);
		expect(f).toBeLessThanOrEqual(MAX_OVERLAP);
	});
});

describe('widget scale', () => {
	it('clamps to 50%–150%', () => {
		expect(clampWidgetScale(0.1)).toBe(MIN_WIDGET_SCALE);
		expect(clampWidgetScale(9)).toBe(MAX_WIDGET_SCALE);
		expect(clampWidgetScale(1.2)).toBeCloseTo(1.2);
	});

	it('treats nonsense as "unchanged" rather than collapsing a button', () => {
		expect(clampWidgetScale(NaN)).toBe(1);
		expect(clampWidgetScale(0)).toBe(1);
		expect(clampWidgetScale(-2)).toBe(1);
	});
});

describe('saved layout', () => {
	it('is the shipped layout until the player edits something', () => {
		expect(editedPadLayout()).toEqual(defaultPadLayout());
	});

	it('applies a saved move and resize to the right widget only', () => {
		settings.set({ virtualPad: { layout: [{ id: 'boost', x: -200, y: -300, scale: 1.25 }] } });
		const edited = editedPadLayout();
		const shipped = defaultPadLayout();
		const boost = edited.widgets.find((w) => w.id === 'boost')!;
		const brake = edited.widgets.find((w) => w.id === 'brake')!;
		const shippedBoost = shipped.widgets.find((w) => w.id === 'boost')!;

		expect('offset' in boost && boost.offset).toEqual({ x: -200, y: -300 });
		expect(radiusOf(boost)).toBe(radiusOf(shippedBoost) * 1.25);
		expect(brake).toEqual(shipped.widgets.find((w) => w.id === 'brake'));
	});

	it('ignores an edit for a widget the layout no longer has', () => {
		settings.set({ virtualPad: { layout: [{ id: 'ghost', x: 0, y: 0, scale: 1 }] } });
		expect(editedPadLayout()).toEqual(defaultPadLayout());
	});

	it('never trusts a stored scale outside the allowed range', () => {
		settings.set({ virtualPad: { layout: [{ id: 'menu', x: -44, y: 44, scale: 12 }] } });
		const menu = editedPadLayout().widgets.find((w) => w.id === 'menu')!;
		const shipped = defaultPadLayout().widgets.find((w) => w.id === 'menu')!;
		expect(radiusOf(menu)).toBe(radiusOf(shipped) * MAX_WIDGET_SCALE);
	});
});
