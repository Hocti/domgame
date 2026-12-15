// game2's transition curve, plus the main menu's staggered "float in". The lifecycle/geometry
// plumbing (fill/clean, input-freeze via enterAni/exitAni/suspend/resume) lives in domgameui's
// util/transitions.ts, shared with game1 — this file only supplies what makes game2's motion
// its own, and re-exports `floatIn` since domgameui's default curve already matches game2's.
//
// Deliberately unlike game1's: game2's UI is fluid (it never calls UIMaster.setSize), so there
// is no AnimScreen counterpart here — only panels animate.
import { makeAnimPanel, type TransitionCurve } from 'domgameui';

export { floatIn } from 'domgameui';

const curve: TransitionCurve = {
	enterMs: 240,
	exitMs: 160,
};

/**
 * A DguPanel that scales/fades in on enter and out on exit, freezing input for the duration.
 * Subclasses that need side effects override enterAni/exitAni and `await super.…()` around them.
 */
export const AnimPanel = makeAnimPanel(curve);
