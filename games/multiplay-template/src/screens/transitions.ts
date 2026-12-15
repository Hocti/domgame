// game1's transition curve. The lifecycle/geometry plumbing (fill/clean, input-freeze via
// enterAni/exitAni/suspend/resume) lives in domgameui's util/transitions.ts, shared with
// game2 — this file only supplies the numbers that make game1's motion its own.
import { makeAnimScreen, makeAnimPanel, type TransitionCurve } from 'domgameui';

const curve: TransitionCurve = {
	enterMs: 260,
	exitMs: 180,
	enterFrom: { opacity: 0, scale: 0.88, y: 20 },
	exitTo: { opacity: 0, scale: 0.92, y: -14 },
	enterHoldMs: 150,
};

/**
 * A DguScreen that fades/scales in on enter and out on exit, freezing input for the duration.
 * Subclasses that need side effects (audio, phase setup) override enterAni/exitAni and `await
 * super.…()` around them — see ResultScreen / GameScreen.
 */
export const AnimScreen = makeAnimScreen(curve);

/** The panel counterpart of {@link AnimScreen}; keeps DguPanel.close() (which awaits exitAni). */
export const AnimPanel = makeAnimPanel(curve);
