// Where the window is allowed to be, as pure arithmetic — no electron, so it is unit-testable
// (test/windowShape.test.ts) and the electron half stays a thin layer that only applies results.
//
// The window is not freely resizable, and not merely *bounded* either: it may only take one of
// four shapes. The game is drawn for a wide screen and every one of its layouts is authored
// against one of 4:3, 16:10, 16:9 and 21:9, so a window at 1.78 and a hair is not a slightly
// different 16:9 — it is a shape nothing was designed for, with a strip of dead space wherever
// the arithmetic did not come out. Anything below 1280x800 stops fitting the menus at all.
//
// So a drag is a *request for a shape*: the player pulls the corner wherever they like, and the
// window lands on the one allowed shape nearest to what they drew.

/** A rectangle in screen coordinates (electron's `Display.workArea` shape). */
export type Rect = { x: number; y: number; width: number; height: number };
export type Size = { width: number; height: number };

/**
 * The shapes a window may take, widest last. Aspect is width/height throughout this file.
 *
 * Reported to the renderer (see display.ts `snapshot`) so the game's settings panel can offer
 * exactly these and nothing else — a choice the window would only snap away from is not a
 * choice, it is a trap.
 */
export const ASPECTS = [4 / 3, 16 / 10, 16 / 9, 21 / 9] as const;

/**
 * Shape must match platform_env's WindowShape — the game reads this over ipc. `minAspect` /
 * `maxAspect` are the ends of {@link ASPECTS}, kept because they are what a "could the window
 * ever be this?" test wants and what older readers of this contract already understand.
 */
export const WINDOW_SHAPE = {
	minWidth: 1280,
	minHeight: 800,
	minAspect: ASPECTS[0],
	maxAspect: ASPECTS[ASPECTS.length - 1],
	aspects: ASPECTS,
} as const;

/**
 * The smallest window of this shape. 1280x800 is a *box* the window must cover, not a size:
 * 4:3 hits the width limit first and has to be 1280x960, 21:9 hits the height limit and has to
 * be 1866x800. Both are still "the minimum" — just of different shapes.
 *
 * The half pixel matters: a window is whole pixels, and a 16:9 one 1422 wide is 799.875 tall —
 * **800** on screen, so it does cover the box. `ceil(800 × 16/9)` = 1423 would reject it for a
 * height it does not have, and rule the shape out on a screen 1422 logical pixels wide (a 1080p
 * panel at 135%), which is exactly the width that window needs. Kept identical to
 * platform_env's windowScale.ts — the game offers what this then enforces.
 */
export function minSizeFor(aspect: number): [number, number] {
	const { minWidth, minHeight } = WINDOW_SHAPE;
	const w = Math.max(minWidth, Math.ceil((minHeight - 0.5) * aspect));
	return [w, Math.round(w / aspect)];
}

/**
 * The one window of this shape that is `width` wide — the height is not a second degree of
 * freedom, it is arithmetic, and every size this file returns comes from here. That is what
 * makes a result reproducible: feed a snapped size back in and the same numbers come out.
 */
function sized(width: number, aspect: number): [number, number] {
	const w = Math.max(Math.round(width), minSizeFor(aspect)[0]);
	return [w, Math.round(w / aspect)];
}

/**
 * The allowed shape closest to `ratio` — closest *proportionally*, so 4:3 and 16:10 (a 20%
 * step) are not judged by the same yardstick as 16:9 and 21:9 (a 31% one).
 *
 * `area` drops the shapes that could not fit that screen even at their minimum size: snapping a
 * 1600x900 laptop's window to 4:3 would demand 1280x960, which does not exist there, and the
 * player would be left with a window hanging off the bottom of their own screen. If nothing
 * fits, nothing is dropped — the minimum wins over a small screen (see {@link clampToShape}),
 * and this then picks the shape that overflows least.
 */
export function nearestAspect(ratio: number, area?: Size): number {
	const fits = ASPECTS.filter((a) => {
		const [w, h] = minSizeFor(a);
		return !area || (w <= area.width && h <= area.height);
	});
	const from = fits.length ? fits : ASPECTS;
	let best = from[0];
	for (const a of from) if (Math.abs(Math.log(ratio / a)) < Math.abs(Math.log(ratio / best))) best = a;
	return best;
}

/**
 * Nearest size that obeys WINDOW_SHAPE, and fits `area` when one is given.
 *
 * The shape comes first ({@link nearestAspect}), and then the size is the *larger* of the two
 * ways to draw that shape over what the player dragged — width kept, or height kept. Covering
 * the drag rather than fitting inside it is what makes a corner-drag feel like a resize: the
 * dimension the player actually pulled is the one that survives, and the other grows to meet it
 * instead of collapsing back.
 *
 * Only then do the limits bite, in the order they must: the minimum lifts a window too small to
 * draw in, and the screen shrinks one too big to live on — but never back below the minimum. A
 * window that fits a 1024x768 monitor would be a window the game cannot draw in.
 */
export function clampToShape(w: number, h: number, area?: Size): [number, number] {
	const W0 = Math.max(1, Math.round(w));
	const H0 = Math.max(1, Math.round(h));
	const aspect = nearestAspect(W0 / H0, area);

	// Settled already? Say so unchanged. The snap runs off the resize event and its own
	// setContentSize fires another one, so a size that moved even a pixel on the second pass
	// would keep re-triggering the snap and creep across the screen.
	const here = sized(W0, aspect);
	if (here[0] === W0 && here[1] === H0 && (!area || (W0 <= area.width && H0 <= area.height))) return here;

	// Cover the dragged rectangle in this shape, then let the screen shrink it — but never back
	// below the minimum, which `sized` re-imposes and which a small screen does not get to break.
	let W = Math.max(W0, H0 * aspect);
	if (area) W = Math.min(W, area.width, area.height * aspect);
	return sized(W, aspect);
}

/** Centre a window of this outer size on `area`. */
export function centredOn(area: Rect, outer: Size): { x: number; y: number } {
	return {
		x: Math.round(area.x + (area.width - outer.width) / 2),
		y: Math.round(area.y + (area.height - outer.height) / 2),
	};
}

/**
 * Nudge a window back inside `area`, moving it as little as possible — it keeps a position the
 * player chose and only corrects one that has fallen off the screen.
 *
 * This is what a resize needs afterwards: electron's `setContentSize` anchors the **top-left**
 * corner, so shrinking a window that was centred on a screen leaves it hanging off that screen's
 * right/bottom edge, and on a multi-monitor desktop that can be enough to push it onto the
 * neighbouring monitor — which reads as "the window jumped back by itself".
 *
 * A window larger than the area (the minimum size beats a small screen) is pinned to its
 * top-left corner rather than dragged around.
 */
export function keepInside(area: Rect, outer: Rect): { x: number; y: number } {
	const fit = (pos: number, start: number, span: number, size: number) =>
		Math.round(Math.min(Math.max(pos, start), Math.max(start, start + span - size)));
	return {
		x: fit(outer.x, area.x, area.width, outer.width),
		y: fit(outer.y, area.y, area.height, outer.height),
	};
}
