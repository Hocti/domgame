// "How big, and what shape" — the two questions that replace a list of resolutions.
//
// A resolution list was always a fiction. On web there is no window to resize, so 1920x1080 only
// ever meant "render at 1920x1080 and scale it into whatever the tab happens to be"; under a
// native shell the window cannot take most of the sizes on the list anyway (see WindowShape),
// and the ones it can take depend on a monitor the list knows nothing about. What a player
// actually wants to say is *how much of their screen the game should take* and *what shape it
// should be* — a percentage and an aspect, both of which mean the same thing on every machine.
//
// Everything here is pure arithmetic over a screen size, so it is testable without a shell and
// gives the same answers in the settings panel and at boot. The policy — which of these numbers
// drives the window and which drives the renderer — belongs to the game (see a game's video.ts).
import { windowShape, type WindowShape } from './index';

/** The shapes a game may be drawn at, narrowest first. Labels, because they are shown to players. */
export const ASPECT_KEYS = ['4:3', '16:10', '16:9', '21:9'] as const;
export type AspectKey = (typeof ASPECT_KEYS)[number];

/**
 * A shape the player did not pick from the list — they dragged the window into it, or the screen
 * itself is one (3:2 laptops, 32:9 ultrawides). Nothing *sets* it; it is what the row reads back
 * when the window matches none of {@link ASPECT_KEYS}.
 */
export const CUSTOM_ASPECT = 'custom';
export type AspectChoice = AspectKey | typeof CUSTOM_ASPECT;

export const ASPECT_RATIOS: Record<AspectKey, number> = {
	'4:3': 4 / 3,
	'16:10': 16 / 10,
	'16:9': 16 / 9,
	'21:9': 21 / 9,
};

/** Percentages are offered in 5% steps — a finer grid is noise at these sizes. */
export const PERCENT_STEP = 5;

/** What a shell that reports no shape of its own is assumed to want (the electron shells' rule). */
const DEFAULT_MIN = { minWidth: 1280, minHeight: 800 };

export type ScreenSize = { width: number; height: number };

function limits(shape?: WindowShape): { minWidth: number; minHeight: number } {
	const s = shape ?? windowShape();
	return s ? { minWidth: s.minWidth, minHeight: s.minHeight } : DEFAULT_MIN;
}

/**
 * The smallest box of this shape that still covers the minimum. 1280x800 is a box to cover, not
 * a size: 4:3 runs out of height first (1280x960), 21:9 runs out of width (1866x800).
 *
 * The half pixel is not a rounding flourish, it is the whole point: a window is whole pixels, and
 * a 16:9 one 1422 wide is 799.875 tall — i.e. **800** on screen, which covers the minimum. Asking
 * for `ceil(800 × 16/9)` = 1423 instead would reject that window for a height it does not
 * actually have, and a screen whose own logical size is 1422x800 (1920x1080 at 135%) would be
 * told its own shape is impossible while the whole-pixel window fits it exactly.
 */
export function minSizeFor(ratio: number, shape?: WindowShape): [number, number] {
	const { minWidth, minHeight } = limits(shape);
	const w = Math.max(minWidth, Math.ceil((minHeight - 0.5) * ratio));
	return [w, Math.round(w / ratio)];
}

/** The largest box of this shape that fits the screen — i.e. what 100% means. */
export function fullSizeFor(ratio: number, screen: ScreenSize): [number, number] {
	const w = Math.min(screen.width, screen.height * ratio);
	return [Math.round(w), Math.round(w / ratio)];
}

/**
 * `pct`% of the screen, in this shape, never below the minimum. 100% is the whole screen for a
 * screen of the same shape, and the largest box that fits it for one of any other.
 */
export function sizeAtPercent(pct: number, ratio: number, screen: ScreenSize, shape?: WindowShape): [number, number] {
	const [fullW] = fullSizeFor(ratio, screen);
	const [minW, minH] = minSizeFor(ratio, shape);
	const w = Math.max(Math.round((fullW * pct) / 100), minW);
	return [w, Math.max(Math.round(w / ratio), minH)];
}

/**
 * What percentage a window of this width is, snapped to the offered step.
 *
 * A window at its minimum reads as {@link minPercent} exactly, not as whatever its width happens
 * to divide into: that is the reading a row can show, and the one that gives the same window back
 * when it is applied again. Rounding it like any other width would report a percentage the row
 * cannot offer, and the next launch would then grow a window the player never resized.
 */
export function percentOfScreen(width: number, ratio: number, screen: ScreenSize, shape?: WindowShape): number {
	const [fullW] = fullSizeFor(ratio, screen);
	if (width <= minSizeFor(ratio, shape)[0]) return minPercent(ratio, screen, shape);
	const raw = (width / (fullW || 1)) * 100;
	return Math.min(100, Math.max(PERCENT_STEP, Math.round(raw / PERCENT_STEP) * PERCENT_STEP));
}

/**
 * The smallest percentage worth offering: below it every step would give the same minimum-sized
 * window, so the row would be pretending to do something. On a screen barely bigger than the
 * minimum that is 100 — one choice, which is the honest answer rather than a slider that lies.
 *
 * Rounded **down** to the step, so this percentage *is* the minimum-sized window rather than the
 * first one past it. Rounding up would put the smallest window the player can have below the
 * bottom of the row: on a 2560x1440 screen a 16:10 window at its 1280x800 minimum reads as 55%,
 * and a row starting at 60% could neither show it nor return to it once the player left.
 */
export function minPercent(ratio: number, screen: ScreenSize, shape?: WindowShape): number {
	const [fullW] = fullSizeFor(ratio, screen);
	const [minW] = minSizeFor(ratio, shape);
	const raw = (minW / (fullW || 1)) * 100;
	return Math.min(100, Math.max(PERCENT_STEP, Math.floor(raw / PERCENT_STEP) * PERCENT_STEP));
}

/**
 * The shapes worth offering on this screen: one whose own minimum does not fit is a choice that
 * could only produce a window hanging off the edge. Never empty — a screen smaller than every
 * minimum still has to be given something, and the minimum beats the screen (WindowShape).
 */
export function aspectChoices(screen: ScreenSize, shape?: WindowShape): AspectKey[] {
	const allowed = allowedRatios(shape);
	const fits = ASPECT_KEYS.filter((k) => {
		if (!allowed.some((a) => close(a, ASPECT_RATIOS[k]))) return false;
		const [w, h] = minSizeFor(ASPECT_RATIOS[k], shape);
		return w <= screen.width && h <= screen.height;
	});
	return fits.length ? fits : [nearestAspectKey(screen.width / screen.height)];
}

/** The shell's own shape list where it has one, else all four (web: nothing constrains a page). */
function allowedRatios(shape?: WindowShape): readonly number[] {
	const s = shape ?? windowShape();
	return s?.aspects?.length ? s.aspects : Object.values(ASPECT_RATIOS);
}

const close = (a: number, b: number) => Math.abs(a - b) < 1e-3;

/**
 * The listed shape nearest `ratio`, judged *proportionally* — 4:3→16:10 is a 20% step and
 * 16:9→21:9 a 31% one, so a plain subtraction would treat the wide end as the near one.
 */
export function nearestAspectKey(ratio: number, screen?: ScreenSize, shape?: WindowShape): AspectKey {
	const from = screen ? aspectChoices(screen, shape) : [...ASPECT_KEYS];
	let best = from[0];
	for (const k of from) {
		if (Math.abs(Math.log(ratio / ASPECT_RATIOS[k])) < Math.abs(Math.log(ratio / ASPECT_RATIOS[best]))) best = k;
	}
	return best;
}

/**
 * Which listed shape a real window *is*, or `undefined` when it is none of them — that is what
 * the row shows as "custom". Whole-pixel slack, because a 16:9 window 1422 wide is 799.9 tall
 * and has to round somewhere.
 */
export function matchedAspectKey(width: number, height: number): AspectKey | undefined {
	return ASPECT_KEYS.find((k) => Math.abs(width - height * ASPECT_RATIOS[k]) <= 1 + ASPECT_RATIOS[k] / 2);
}

/** The ratio a stored choice means. `custom` has no ratio of its own — it keeps what is there. */
export function ratioOf(choice: AspectChoice, current: number): number {
	return choice === CUSTOM_ASPECT ? current : ASPECT_RATIOS[choice];
}
