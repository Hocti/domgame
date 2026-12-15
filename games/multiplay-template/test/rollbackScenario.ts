// A headless scenario runner for `libs/netkit/rollback` against the *real* game logic — no server, no
// browser, no online connection: a real `PongGame` (a `Simulatable<PongState, PongInput>` with
// zero adapter code, since it already extends `modelstategame`'s `StateGame`) driven by a real
// `RollbackSession`, fed a scripted sequence of "this machine's own input" plus "what arrived
// from the network, and when" — the delay/loss simulation lives entirely in the gap between a
// remote input's own frame and the step it's actually delivered at.
//
// Not a test file itself — `rollbackConvergence.test.ts` and `rollbackDemo.test.ts` both import
// `runScenario` from here.
import { RollbackSession } from '@domgame-netkit/rollback';
import { PongGame } from '../src/game/PongGame';
import { IDLE_INPUT, type MatchConfig, type PongInput, type PongState } from '../src/game/types';

export type ScenarioStep = {
	/** This machine's own input for this step's frame — always known immediately, exactly as it
	 *  would be in real play (no network involved in learning your own input). */
	local: PongInput;
	/**
	 * Other seats' input for *this* step's frame, keyed by seat index, and the later step at
	 * which each one is actually delivered to the session — the delay simulation. Omit a seat
	 * here, or give it an `arrivesAtStep` past the scenario's own length, to model that packet
	 * never arriving at all — the loss simulation. `arrivesAtStep` equal to this step's own index
	 * models a perfect, zero-added-latency link.
	 */
	remote?: Partial<Record<number, { input: PongInput; arrivesAtStep: number }>>;
};

export type ScenarioOpts = {
	config: MatchConfig;
	/** Which seat this machine owns — the only one whose input is submitted via `local`. */
	mySeat: number;
	maxRollbackFrames: number;
	cpuLevel?: number;
	/** Start from this exact state instead of a fresh kickoff — a hand-captured mid-match state
	 *  (ball already in flight, a particular score) works exactly like the real F3/F4 dev keys'
	 *  save/load, just fed in directly instead of through a running match. `steps[0]` describes
	 *  the frame right after this one (`initialState.tick + 1`). */
	initialState?: PongState;
	steps: ScenarioStep[];
};

export type ScenarioResult = {
	/** The state after the scenario's last step — `undefined` entries in `history` (stalled
	 *  steps) don't move this forward, matching what a real match on screen would show. */
	finalState: PongState;
	/** One entry per step, `null` where that step stalled (no frame was simulated). **A point-in-
	 *  time snapshot** — if a later step's reconciliation corrects an earlier frame (a delayed
	 *  input finally confirming or contradicting a guess), this array's entry for that frame is
	 *  *not* updated to match; use {@link stateAt} for "what do we know about frame N right now". */
	history: (PongState | null)[];
	/** The *current*, possibly-corrected state at frame `frame` — reads straight from the live
	 *  session, so unlike `history` it always reflects the latest reconciliation. `undefined` once
	 *  the frame has aged out of the kept window (`maxRollbackFrames` past) or was never reached. */
	stateAt(frame: number): PongState | undefined;
};

export function runScenario(opts: ScenarioOpts): ScenarioResult {
	const game = new PongGame(opts.config, opts.cpuLevel);
	if (opts.initialState) game.restore(opts.initialState);
	const startFrame = game.fullState!.tick;
	const seats = opts.config.players.length;
	const isCpu = (s: number) => !!opts.config.players[s]?.cpu;

	const session = new RollbackSession<PongState, PongInput>({
		sim: game,
		seats,
		startFrame,
		idleInput: IDLE_INPUT,
		isCpu,
		maxRollbackFrames: opts.maxRollbackFrames,
	});

	// Pre-sort every remote input by the step it's delivered at, not the step it describes —
	// that's the whole point: a step's own `remote` entry is when the input was *sent*, this map
	// is when it's *received*.
	const deliveries = new Map<number, { seat: number; frame: number; input: PongInput }[]>();
	opts.steps.forEach((step, i) => {
		const frame = startFrame + i + 1;
		for (const [seatStr, d] of Object.entries(step.remote ?? {})) {
			if (!d) continue;
			const seat = Number(seatStr);
			const list = deliveries.get(d.arrivesAtStep) ?? [];
			list.push({ seat, frame, input: d.input });
			deliveries.set(d.arrivesAtStep, list);
		}
	});

	const history: (PongState | null)[] = [];
	for (let i = 0; i < opts.steps.length; i++) {
		const stepIndex = i + 1;
		const frame = startFrame + stepIndex;
		session.setLocalInput(opts.mySeat, frame, opts.steps[i]!.local);
		for (const d of deliveries.get(stepIndex) ?? []) session.receiveRemoteInput(d.seat, d.frame, d.input);
		const result = session.advance();
		history.push(result.stalled ? null : result.state);
	}
	return { finalState: game.fullState!, history, stateAt: (frame) => session.stateAt(frame) };
}
