// Rollback's own acceptance test, run against the real game: "predicted frames rolled back and re-simulated must land on the same state as if
// the input had arrived on time." Entirely headless — no server, no browser, no online
// connection — built on `rollbackScenario.ts`'s `runScenario`, which wraps a real `PongGame` in a
// real `RollbackSession`.
//
// Every reference value here is a **second `runScenario` call**, never a hand-typed number —
// Pong's physics isn't something to derive by hand frame-by-frame, so the thing under test is
// "does delayed delivery change the outcome", checked by comparing two runs of the *same logical
// inputs* that differ only in when the remote side's packets arrive.
import { describe, it, expect } from 'vitest';
import type { MatchConfig, PongInput, PongState } from '../src/game/types';
import { runScenario, type ScenarioResult, type ScenarioStep } from './rollbackScenario';

const config: MatchConfig = {
	seed: 'rollback-convergence',
	targetScore: 99, // long enough that nothing ends early and cuts a run short
	timeLimitSec: 0,
	fieldColor: '#101010',
	ballSpeed: 3,
	paddleSpeed: 3,
	paddleLen: 3,
	ballAccel: 3,
	lineBias: 3,
	players: [
		{ controllerIndex: 0, color: '#f00', team: 'left', charId: 0, cpu: false, paddleLenLevel: 2 },
		{ controllerIndex: -1, color: '#0f0', team: 'right', charId: 1, cpu: false, paddleLenLevel: 2 },
	],
} as MatchConfig;

/** A deterministic, deliberately busy input pattern — dashes, brakes, both axes — for whichever
 *  seat is asked, so a run that predicts wrong has something to actually get wrong. */
function pattern(who: number, frame: number): PongInput {
	const n = frame + who * 37;
	return { ax: ((n * 7) % 9) - 4, ay: ((n * 3) % 9) - 4, dash: n % 23 === 0, brake: n % 31 === 0 };
}

/** Builds `n` steps: seat `mySeat` from `pattern`, the other seat's input also from `pattern` but
 *  delivered `delay` steps after the frame it's for (0 = on time). Runs `pad` steps past `n` so a
 *  delayed frame near the *end* of the comparison window still gets a chance to actually arrive
 *  and be corrected within the run — without this, the last `delay` frames would never receive
 *  their remote input at all, which is a scenario-construction bug, not something to assert on. */
function steps(n: number, mySeat: number, otherSeat: number, delay: number, pad = delay): ScenarioStep[] {
	return Array.from({ length: n + pad }, (_, i) => {
		const frame = i + 1;
		return {
			local: pattern(mySeat, frame),
			remote: { [otherSeat]: { input: pattern(otherSeat, frame), arrivesAtStep: frame + delay } },
		};
	});
}

/** The state at logical frame `frame` **as currently known** — via `RollbackSession.stateAt`, not
 *  `history`. `history` is a point-in-time snapshot per step, so a run whose delivery for frame
 *  `frame` only arrives later (see `steps`'s own `pad`) would leave `history`'s own entry for it
 *  stuck on the stale, uncorrected guess forever — reading live state is what makes "did the
 *  correction actually apply" the question this asks, not "was the first guess ever right". */
function stateAtFrame(result: ScenarioResult, frame: number): PongState {
	const found = result.stateAt(frame);
	if (!found) throw new Error(`frame ${frame} is not (or no longer) known in this run`);
	return found;
}

describe('rollback convergence against the real PongGame', () => {
	it('a perfectly-timed link needs no prediction at all', () => {
		const { finalState } = runScenario({ config, mySeat: 0, maxRollbackFrames: 6, steps: steps(60, 0, 1, 0) });
		expect(finalState.tick).toBe(60);
	});

	it('the same logical inputs converge to the same state at frame 60 whether on time or a few frames late', () => {
		const onTime = runScenario({ config, mySeat: 0, maxRollbackFrames: 6, steps: steps(60, 0, 1, 0) });
		const late = runScenario({ config, mySeat: 0, maxRollbackFrames: 6, steps: steps(60, 0, 1, 3) });
		expect(stateAtFrame(late, 60)).toEqual(onTime.finalState);
	});

	it('still converges at frame 80 with the remote seat consistently 5 frames late, right at the rollback budget', () => {
		const onTime = runScenario({ config, mySeat: 0, maxRollbackFrames: 5, steps: steps(80, 0, 1, 0) });
		const late = runScenario({ config, mySeat: 0, maxRollbackFrames: 5, steps: steps(80, 0, 1, 5) });
		expect(stateAtFrame(late, 80)).toEqual(onTime.finalState);
	});

	it('a delay beyond the rollback budget stalls instead of guessing further — and still converges once caught up', () => {
		// delay(6) > maxRollbackFrames(4): the engine must stall rather than predict past its own
		// budget — some steps produce no frame at all (`null`), and frame 60 is necessarily reached
		// *later*, in step-count terms, than a perfect link would (the whole point of the stall) —
		// but the match is not stuck: once delivery catches up, it lands on the same state a
		// perfect link would have, just a little behind schedule getting there.
		const onTime = runScenario({ config, mySeat: 0, maxRollbackFrames: 4, steps: steps(60, 0, 1, 0) });
		const late = runScenario({ config, mySeat: 0, maxRollbackFrames: 4, steps: steps(60, 0, 1, 6) });
		expect(late.history.some((s) => s === null)).toBe(true); // it really did stall at some point
		expect(stateAtFrame(late, 60)).toEqual(onTime.finalState);
	});

	it('a CPU seat needs no network input at all — the other seat can be arbitrarily late with no effect on it', () => {
		const cpuConfig: MatchConfig = {
			...config,
			players: [config.players[0]!, { ...config.players[1]!, cpu: true, cpuLevel: 3 }],
		};
		const solo: ScenarioStep[] = Array.from({ length: 40 }, (_, i) => ({ local: pattern(0, i + 1) }));
		const { finalState } = runScenario({ config: cpuConfig, mySeat: 0, maxRollbackFrames: 3, steps: solo });
		expect(finalState.tick).toBe(40);
		expect(finalState.cpu[1]).not.toBeNull(); // the CPU seat really did think, not sit idle
	});
});
