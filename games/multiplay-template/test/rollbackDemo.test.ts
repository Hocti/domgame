// A template, not a real test — fill in the `TODO(user)` spots with a real scenario and delete
// this header. The point of this file is that you shouldn't have to figure out `runScenario`'s
// shape from scratch: everything below already runs (with placeholder data) and typechecks: swap
// the placeholders for real values and it becomes a genuine regression test for one specific
// repro, headless — no server, no browser, no online connection, just `pnpm --filter
// multiplay-template exec vitest run test/rollbackDemo.test.ts`.
//
// What each piece means:
//  - `initialState` (optional): a captured `PongState` to start from instead of kickoff — the
//    same idea as the F3 dev key's save slot, just supplied directly. Leave it out to start a
//    fresh match instead.
//  - `steps`: one entry per frame from there on. `local` is *your own* machine's input for that
//    frame — always known immediately, no delay to model. `remote` is what another seat's input
//    was for that same frame, and — this is the part worth actually varying — `arrivesAtStep`
//    says which later step it's *delivered* to the session at, modelling network delay. Omit a
//    seat, or set `arrivesAtStep` past the end of `steps`, to model that input never arriving at
//    all (packet loss).
//  - `maxRollbackFrames`: the prediction budget under test — 0 means "never guess, stall instead"
//    (today's lockstep, for a baseline), higher numbers are what a real rollback session runs.
//
// See `test/rollbackConvergence.test.ts` for worked, non-placeholder examples of the same shape.
import { describe, it, expect } from 'vitest';
import type { MatchConfig, PongInput, PongState } from '../src/game/types';
import { runScenario, type ScenarioStep } from './rollbackScenario';

// TODO(user): a real match config — seed, rules, and the seats actually in play. This one is a
// plain two-human 1v1, copied from `rollbackConvergence.test.ts`'s own fixture.
const config: MatchConfig = {
	seed: 'demo',
	targetScore: 99,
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

// TODO(user): drop in a captured `PongState` here (e.g. the F3 dev key's saved JSON, parsed) to
// start from a specific mid-match moment instead of kickoff. Leave `undefined` to start fresh.
const initialState: PongState | undefined = undefined;

const idle: PongInput = { ax: 0, ay: 0, dash: false, brake: false };

// TODO(user): replace with the actual frame-by-frame input sequence that reproduces whatever
// you're chasing — in particular, vary `arrivesAtStep` below to model the delay/loss shape that
// matters (a burst of lateness around one specific frame, a seat that never confirms at all,
// etc.). This placeholder is just "both seats sit idle for 10 frames, seat 1 always on time".
const steps: ScenarioStep[] = Array.from({ length: 10 }, (_, i) => ({
	local: idle,
	remote: { 1: { input: idle, arrivesAtStep: i + 1 } },
}));

// TODO(user): the state you expect at the end — once you have real `steps`, run this file once,
// read `finalState` off the failure output (vitest prints the actual value on a mismatch), and
// paste whatever you expected instead. Leaving this as "assert something trivially true" so the
// file passes untouched until you've filled in the parts above.
describe('rollback demo — TODO(user): replace this scenario with a real repro', () => {
	it('runs the placeholder scenario end to end', () => {
		const { finalState } = runScenario({
			config,
			mySeat: 0,
			maxRollbackFrames: 6,
			initialState,
			steps,
		});

		// TODO(user): delete this line and assert on `finalState` (or `stateAt(someFrame)`, or a
		// specific field) for real instead.
		const startTick = initialState ? (initialState as PongState).tick : 0;
		expect(finalState.tick).toBe(startTick + steps.length);
	});
});
