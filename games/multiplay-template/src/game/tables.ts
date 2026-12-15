// Every angle the simulation needs, as literal constants.
//
// `Math.cos`/`Math.sin`/`Math.hypot`/`Math.atan2` are *not* specified to a particular result by
// ECMAScript — two engines may differ in the last bits. That is invisible in a single-player
// match and fatal in a rollback netcode, where both machines must agree on a frame exactly. So
// the simulation contains no trigonometry at all: it looks the answer up here.
//
// The values are already rounded to 3 decimals, the same precision `quantizeDeep` keeps, so
// reading a table entry can never introduce a digit the next quantisation would change.
//
// Regenerate with `scripts/gen-tables.mjs` if a constant above changes.

/** The offset→angle span a paddle hit can produce, in degrees. Baked into {@link BOUNCE}. */
export const MAX_OFFSET_DEG = 42;
/** {@link BOUNCE} has `BOUNCE_STEPS + 1` entries; index 0 = offset −1, last = offset +1. */
export const BOUNCE_STEPS = 64;

/** Serve angles span ±`SERVE_DEG`, one entry per whole degree. */
export const SERVE_DEG = 30;

/**
 * Ball bounce direction off a paddle's face: `BOUNCE[i] = [cos, sin]` of
 * `(i / BOUNCE_STEPS * 2 - 1) * MAX_OFFSET_DEG` degrees. Use {@link bounceIndex}.
 */
export const BOUNCE: readonly (readonly [number, number])[] = [
	[0.743, -0.669],
	[0.758, -0.652],
	[0.773, -0.634],
	[0.787, -0.617],
	[0.801, -0.598],
	[0.815, -0.58],
	[0.828, -0.561],
	[0.84, -0.542],
	[0.853, -0.522],
	[0.864, -0.503],
	[0.876, -0.483],
	[0.887, -0.463],
	[0.897, -0.442],
	[0.907, -0.422],
	[0.916, -0.401],
	[0.925, -0.38],
	[0.934, -0.358],
	[0.942, -0.337],
	[0.949, -0.315],
	[0.956, -0.293],
	[0.962, -0.271],
	[0.968, -0.249],
	[0.974, -0.227],
	[0.979, -0.205],
	[0.983, -0.182],
	[0.987, -0.16],
	[0.991, -0.137],
	[0.993, -0.114],
	[0.996, -0.092],
	[0.998, -0.069],
	[0.999, -0.046],
	[1.0, -0.023],
	[1.0, 0.0],
	[1.0, 0.023],
	[0.999, 0.046],
	[0.998, 0.069],
	[0.996, 0.092],
	[0.993, 0.114],
	[0.991, 0.137],
	[0.987, 0.16],
	[0.983, 0.182],
	[0.979, 0.205],
	[0.974, 0.227],
	[0.968, 0.249],
	[0.962, 0.271],
	[0.956, 0.293],
	[0.949, 0.315],
	[0.942, 0.337],
	[0.934, 0.358],
	[0.925, 0.38],
	[0.916, 0.401],
	[0.907, 0.422],
	[0.897, 0.442],
	[0.887, 0.463],
	[0.876, 0.483],
	[0.864, 0.503],
	[0.853, 0.522],
	[0.84, 0.542],
	[0.828, 0.561],
	[0.815, 0.58],
	[0.801, 0.598],
	[0.787, 0.617],
	[0.773, 0.634],
	[0.758, 0.652],
	[0.743, 0.669],
];

/** `offset` in −1..1 (where on the paddle face the ball landed) → a {@link BOUNCE} index. */
export function bounceIndex(offset: number): number {
	const clamped = offset < -1 ? -1 : offset > 1 ? 1 : offset;
	const i = Math.round((clamped + 1) * (BOUNCE_STEPS / 2));
	return i < 0 ? 0 : i > BOUNCE_STEPS ? BOUNCE_STEPS : i;
}

/**
 * Serve direction: `SERVE_TRIG[d]` is `[cos, sin]` of `d - SERVE_DEG` degrees, so a serve draws
 * one integer in `0..SERVE_DEG * 2` instead of a float angle. Drawing an integer is the point —
 * the whole serve is then decided by a value that survives quantisation untouched.
 */
export const SERVE_TRIG: readonly (readonly [number, number])[] = [
	[0.866, -0.5],
	[0.875, -0.485],
	[0.883, -0.469],
	[0.891, -0.454],
	[0.899, -0.438],
	[0.906, -0.423],
	[0.914, -0.407],
	[0.921, -0.391],
	[0.927, -0.375],
	[0.934, -0.358],
	[0.94, -0.342],
	[0.946, -0.326],
	[0.951, -0.309],
	[0.956, -0.292],
	[0.961, -0.276],
	[0.966, -0.259],
	[0.97, -0.242],
	[0.974, -0.225],
	[0.978, -0.208],
	[0.982, -0.191],
	[0.985, -0.174],
	[0.988, -0.156],
	[0.99, -0.139],
	[0.993, -0.122],
	[0.995, -0.105],
	[0.996, -0.087],
	[0.998, -0.07],
	[0.999, -0.052],
	[0.999, -0.035],
	[1.0, -0.017],
	[1.0, 0.0],
	[1.0, 0.017],
	[0.999, 0.035],
	[0.999, 0.052],
	[0.998, 0.07],
	[0.996, 0.087],
	[0.995, 0.105],
	[0.993, 0.122],
	[0.99, 0.139],
	[0.988, 0.156],
	[0.985, 0.174],
	[0.982, 0.191],
	[0.978, 0.208],
	[0.974, 0.225],
	[0.97, 0.242],
	[0.966, 0.259],
	[0.961, 0.276],
	[0.956, 0.292],
	[0.951, 0.309],
	[0.946, 0.326],
	[0.94, 0.342],
	[0.934, 0.358],
	[0.927, 0.375],
	[0.921, 0.391],
	[0.914, 0.407],
	[0.906, 0.423],
	[0.899, 0.438],
	[0.891, 0.454],
	[0.883, 0.469],
	[0.875, 0.485],
	[0.866, 0.5],
];

/**
 * Quantised stick input `(ax, ay)`, each −4..4, → a movement vector of magnitude ≤ 1.
 *
 * Diagonals are normalised: holding two directions at once must not travel 41% faster than
 * holding one, which is the difference between "four-way movement" and "always walk diagonally".
 * Normalising costs a square root, and a square root per paddle per frame is both a real cost
 * and (unlike the arithmetic around it) something to keep out of the hot path — 81 possible
 * inputs is small enough to simply enumerate. Index with {@link axisIndex}.
 */
export const AXIS_NORM: readonly (readonly [number, number])[] = [
	[-0.707, -0.707],
	[-0.6, -0.8],
	[-0.447, -0.894],
	[-0.243, -0.97],
	[0.0, -1.0],
	[0.243, -0.97],
	[0.447, -0.894],
	[0.6, -0.8],
	[0.707, -0.707],
	[-0.8, -0.6],
	[-0.707, -0.707],
	[-0.5, -0.75],
	[-0.25, -0.75],
	[0.0, -0.75],
	[0.25, -0.75],
	[0.5, -0.75],
	[0.707, -0.707],
	[0.8, -0.6],
	[-0.894, -0.447],
	[-0.75, -0.5],
	[-0.5, -0.5],
	[-0.25, -0.5],
	[0.0, -0.5],
	[0.25, -0.5],
	[0.5, -0.5],
	[0.75, -0.5],
	[0.894, -0.447],
	[-0.97, -0.243],
	[-0.75, -0.25],
	[-0.5, -0.25],
	[-0.25, -0.25],
	[0.0, -0.25],
	[0.25, -0.25],
	[0.5, -0.25],
	[0.75, -0.25],
	[0.97, -0.243],
	[-1.0, 0.0],
	[-0.75, 0.0],
	[-0.5, 0.0],
	[-0.25, 0.0],
	[0.0, 0.0],
	[0.25, 0.0],
	[0.5, 0.0],
	[0.75, 0.0],
	[1.0, 0.0],
	[-0.97, 0.243],
	[-0.75, 0.25],
	[-0.5, 0.25],
	[-0.25, 0.25],
	[0.0, 0.25],
	[0.25, 0.25],
	[0.5, 0.25],
	[0.75, 0.25],
	[0.97, 0.243],
	[-0.894, 0.447],
	[-0.75, 0.5],
	[-0.5, 0.5],
	[-0.25, 0.5],
	[0.0, 0.5],
	[0.25, 0.5],
	[0.5, 0.5],
	[0.75, 0.5],
	[0.894, 0.447],
	[-0.8, 0.6],
	[-0.707, 0.707],
	[-0.5, 0.75],
	[-0.25, 0.75],
	[0.0, 0.75],
	[0.25, 0.75],
	[0.5, 0.75],
	[0.707, 0.707],
	[0.8, 0.6],
	[-0.707, 0.707],
	[-0.6, 0.8],
	[-0.447, 0.894],
	[-0.243, 0.97],
	[0.0, 1.0],
	[0.243, 0.97],
	[0.447, 0.894],
	[0.6, 0.8],
	[0.707, 0.707],
];

/** The largest magnitude either input axis may carry — see {@link AXIS_NORM}. */
export const AXIS_MAX = 4;

/** `(ax, ay)` in −4..4 → an {@link AXIS_NORM} index. Out-of-range input is clamped, not wrapped. */
export function axisIndex(ax: number, ay: number): number {
	const x = ax < -AXIS_MAX ? -AXIS_MAX : ax > AXIS_MAX ? AXIS_MAX : ax | 0;
	const y = ay < -AXIS_MAX ? -AXIS_MAX : ay > AXIS_MAX ? AXIS_MAX : ay | 0;
	return (y + AXIS_MAX) * 9 + (x + AXIS_MAX);
}

/**
 * The eight directions a dash may travel, as unit vectors already rounded to 3 decimals
 * (0.707 = √½). Eight is a game-design choice as much as a determinism one: a dash the opponent
 * can read is a dash they can punish, and a continuous angle reads as noise.
 */
export const DASH_DIR: readonly (readonly [number, number])[] = [
	[1.0, 0.0],
	[0.707, 0.707],
	[0.0, 1.0],
	[-0.707, 0.707],
	[-1.0, 0.0],
	[-0.707, -0.707],
	[0.0, -1.0],
	[0.707, -0.707],
];

/**
 * `(sign(ax) + 1) * 3 + (sign(ay) + 1)` → a {@link DASH_DIR} index; −1 for "no direction held".
 * Pure comparison, so folding a stick to eight ways never touches `atan2`.
 */
export const DIR_INDEX: readonly number[] = [
	// ay = -1:   ax = -1, 0, +1
	5, 6, 7,
	// ay =  0
	4, -1, 0,
	// ay = +1
	3, 2, 1,
];

/** `(ax, ay)` → a {@link DASH_DIR} index, or −1 when nothing is held. */
export function dashDirIndex(ax: number, ay: number): number {
	const sx = ax < 0 ? -1 : ax > 0 ? 1 : 0;
	const sy = ay < 0 ? -1 : ay > 0 ? 1 : 0;
	return DIR_INDEX[(sy + 1) * 3 + (sx + 1)] as number;
}
