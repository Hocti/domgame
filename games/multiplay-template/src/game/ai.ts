// CPU paddle AI.
//
// The old version glued the paddle to `ball.y` every frame: unbeatable at close range, and it
// twitched in place because the target moved every tick. This one plays the way a person does —
// it *predicts where the ball will arrive*, decides once, and then commits:
//
//   1. When the ball turns towards this paddle, the brain solves for the y it will cross the
//      paddle plane at (wall bounces folded in), and adds ONE random aim error for that whole
//      approach. That is where the randomness lives — in the judgement of the landing spot, not
//      in the hand. The error is drawn once per approach and never re-rolled, so the paddle
//      travels to one place and stays there instead of vibrating.
//   2. It reacts late (reactionFrames) and re-checks its read only every refreshFrames, the way
//      a player glances at the ball rather than tracking it continuously.
//   3. Movement has a settle/wake dead-band (a Schmitt trigger): once parked it will not move
//      again for a nudge smaller than `wake`, which is what actually kills the jitter — a plain
//      dead-band still dithers around its own edge.
//   4. While the ball is heading away it drifts slowly back to a resting spot, also chosen once.
//
//   5. Sideways it has one simple idea: press up the field while the ball is coming in, drop
//      back to the goal line while it is away. Level 1 never presses at all, which is precisely
//      how the game played before paddles could move sideways.
//
// Difficulty (1..5, from Settings) scales all of it: foresight, aim error, reaction, top speed,
// how often it uses the boost window, how far it presses and how willing it is to dash.
//
// **The brain is a pure function and its memory lives in the state.** A CPU seat sends no input
// over the network — both machines run this code off the same seed — so if `CpuMemory` lived in
// a class field outside the snapshot, a rollback would rewind the world and leave the AI's plans
// behind, and the two machines would drift apart with nothing in the hash to catch it.
import type { Rng } from 'utils/rng';
import { frameDraw } from './random';
import type { CpuMemory, PongConst, PongInput, PongState } from './types';
import { IDLE_INPUT, Phase } from './types';
import { AXIS_MAX } from './tables';
import { clamp } from './constants';

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** How one difficulty level plays. All positions are normalized (0..1 across the field). */
export type CpuTuning = {
	/** 0 = chases where the ball is now, 1 = goes straight to where it will land. */
	foresight: number;
	/** Standard deviation of the aim error, drawn once per approach (0.1 ≈ 90 field units). */
	aimError: number;
	/** Frames between the ball turning towards it and it acting on the new read. */
	reactionFrames: number;
	/** Frames between re-reads of a ball already on its way in. */
	refreshFrames: number;
	/** Cap on the axis it feeds the paddle — its top speed as a fraction of the paddle's. */
	speedCap: number;
	/** Chance it uses its boost window after a hit. */
	boostChance: number;
	/** Chance it commits a dash to reach a ball it has read as out of reach. */
	dashChance: number;
	/** How far up the field it pushes when the ball is coming, as a fraction of its own half. */
	press: number;
};

/** **tuning** — how each difficulty plays. Index 0 is unused; levels are 1..5, like every other
 *  rule table. */
export const CPU_LEVELS: readonly CpuTuning[] = [
	{
		foresight: 0,
		aimError: 0,
		reactionFrames: 0,
		refreshFrames: 0,
		speedCap: 0,
		boostChance: 0,
		dashChance: 0,
		press: 0,
	},
	{
		foresight: 0.1,
		aimError: 0.22,
		reactionFrames: 34,
		refreshFrames: 26,
		speedCap: 0.45,
		boostChance: 0,
		dashChance: 0,
		press: 0,
	},
	{
		foresight: 0.35,
		aimError: 0.14,
		reactionFrames: 24,
		refreshFrames: 17,
		speedCap: 0.62,
		boostChance: 0.15,
		dashChance: 0.1,
		press: 0.1,
	},
	{
		foresight: 0.65,
		aimError: 0.07,
		reactionFrames: 12,
		refreshFrames: 9,
		speedCap: 0.85,
		boostChance: 0.35,
		dashChance: 0.25,
		press: 0.25,
	},
	{
		foresight: 0.85,
		aimError: 0.042,
		reactionFrames: 7,
		refreshFrames: 5,
		speedCap: 0.95,
		boostChance: 0.6,
		dashChance: 0.45,
		press: 0.4,
	},
	{
		foresight: 1,
		aimError: 0.02,
		reactionFrames: 3,
		refreshFrames: 3,
		speedCap: 1,
		boostChance: 0.85,
		dashChance: 0.7,
		press: 0.55,
	},
] as const;

export const CPU_LEVEL_MIN = 1;
export const CPU_LEVEL_MAX = CPU_LEVELS.length - 1;
/** What a fresh install plays against — the middle of the range. */
export const DEFAULT_CPU_LEVEL = 3;

export const cpuTuning = (level: number): CpuTuning =>
	CPU_LEVELS[clamp(Math.round(Number.isFinite(level) ? level : DEFAULT_CPU_LEVEL), CPU_LEVEL_MIN, CPU_LEVEL_MAX)]!;

// **tuning** — movement dead-band, in normalized units. `settle` is "close enough, stop"; `wake` is how far
// off it has to get before it bothers moving again. The gap between them is what keeps a parked
// paddle still. `band` is the distance over which it eases off to a crawl, so it arrives instead
// of overshooting and bouncing back (the paddle covers at most ~0.042/frame at rule level 5).
const SETTLE = 0.008;
const WAKE = 0.03;
const BAND = 0.07;
/** Top speed while strolling back to the resting spot — it is not in a hurry. */
const IDLE_SPEED = 0.4;

/**
 * Every draw a brain makes, keyed to *this seat, this frame, this decision* — see
 * `game/random.ts`. A seat carries no generator of its own: two brains on two machines agree
 * because they are asking the same question, not because they are running the same stream.
 */
function draw<T>(s: PongState, c: PongConst, seat: number, salt: string, fn: (r: Rng) => T): T {
	return frameDraw(c.seed, s.tick, `cpu:${seat}`, salt, fn);
}

/** A brain's starting memory — plans and timers only; nothing random is remembered. */
export function newCpuMemory(): CpuMemory {
	return {
		target: 0.5,
		aimError: 0,
		actAt: 0,
		nextRead: 0,
		lastDir: 0,
		parked: false,
		boostAt: -1,
		windowOpen: false,
		dashRoll: false,
		lastPhase: Phase.serve,
	};
}

/**
 * One CPU seat's input for this frame. Reads the state, updates that seat's memory *in place*
 * (the caller has already cloned the state for this frame), and returns what it would press.
 */
export function cpuThink(s: PongState, c: PongConst, seat: number): PongInput {
	const mem = s.cpu[seat];
	const p = s.paddles[seat];
	const st = c.seats[seat];
	if (!mem || !p || !st) return IDLE_INPUT;
	const tuning = cpuTuning(st.cpuLevel);
	const h = c.field.h;

	const dir = Math.sign(s.ball.vx);
	const incoming = dir !== 0 && (st.team === 0 ? dir < 0 : dir > 0);
	const served = s.phase === Phase.rally && mem.lastPhase !== Phase.rally;
	mem.lastPhase = s.phase;
	// A direction flip (a hit at the far end, or a fresh serve) starts a new approach: this is
	// the one moment the aim error is re-rolled.
	if (dir !== mem.lastDir || served) {
		mem.lastDir = dir;
		newApproach(s, c, mem, tuning, seat, incoming);
	} else if (incoming && s.tick >= mem.nextRead) {
		// Same approach, but the read is stale — refresh the prediction, keeping the same aim
		// error. The ball may have changed speed (boost/brake) since the last look.
		mem.nextRead = s.tick + tuning.refreshFrames;
		mem.target = readTarget(s, c, mem, tuning, seat);
	}

	const lenN = st.len / h;
	const goal = clamp(mem.target, lenN / 2, 1 - lenN / 2);
	const canAct = s.tick >= mem.actAt;
	const axis = canAct ? travel(mem, goal - p.y / h, incoming ? tuning.speedCap : IDLE_SPEED) : 0;
	const miss = Math.abs(goal - p.y / h);
	return {
		ax: canAct ? pressAxis(s, c, tuning, seat, incoming) : 0,
		// Quantised exactly like a human's stick (types.ts, PongInput): the CPU has to be
		// expressible as an input, or a replay of a match with CPUs could not be reproduced.
		ay: Math.round(clamp(axis, -1, 1) * AXIS_MAX),
		// One button, both jobs: steering the ball inside the post-hit window, and lunging.
		dash: wantsBoost(s, c, mem, tuning, seat) || wantsDash(s, mem, seat, incoming, miss),
		brake: false,
	};
}

/**
 * Sideways play: push up the field while the ball is coming, fall back to the goal line when it
 * is not. A weak CPU has `press: 0` and simply never leaves its line, which is exactly how this
 * game played before paddles could move sideways — so low difficulties keep their old feel.
 */
function pressAxis(s: PongState, c: PongConst, tuning: CpuTuning, seat: number, incoming: boolean): number {
	const p = s.paddles[seat]!;
	const st = c.seats[seat]!;
	const halfT = c.paddleThick / 2;
	const home = st.team === 0 ? halfT : c.field.w - halfT;
	const front = st.team === 0 ? s.line.x - s.line.half - halfT : s.line.x + s.line.half + halfT;
	const want = incoming ? home + (front - home) * tuning.press : home;
	const diff = want - p.x;
	// A dead-band the width of a paddle: without it the CPU shuffles sideways forever, which
	// looks like indecision and costs it the y-axis speed it actually needs.
	if (Math.abs(diff) < c.paddleThick) return 0;
	return diff > 0 ? AXIS_MAX : -AXIS_MAX;
}

/**
 * Dash for a ball it has read as out of reach — once per approach, and only when it is actually
 * behind. The draw is made in {@link newApproach} so the decision cannot flicker; this only asks
 * whether the moment has come, and spends the roll when it fires.
 */
function wantsDash(s: PongState, mem: CpuMemory, seat: number, incoming: boolean, miss: number): boolean {
	const p = s.paddles[seat]!;
	if (!mem.dashRoll || !incoming || p.dash || p.freeze > 0) return false;
	if (miss < 0.18) return false; // close enough to simply walk there
	mem.dashRoll = false;
	return true;
}

/** Re-read the ball and re-roll the aim error — called when the ball changes direction. */
function newApproach(
	s: PongState,
	c: PongConst,
	mem: CpuMemory,
	tuning: CpuTuning,
	seat: number,
	incoming: boolean
): void {
	if (incoming) {
		// gaussian: most reads are nearly right, the occasional one is badly off — which reads as
		// a human misjudging, where a flat random spread reads as noise.
		mem.aimError =
			clamp(
				draw(s, c, seat, 'aim', (r) => r.gaussian()),
				-2.5,
				2.5
			) * tuning.aimError;
		mem.dashRoll = draw(s, c, seat, 'dash', (r) => r.chance(tuning.dashChance));
		mem.actAt = s.tick + tuning.reactionFrames;
		mem.nextRead = s.tick + tuning.reactionFrames + tuning.refreshFrames;
		mem.target = readTarget(s, c, mem, tuning, seat);
	} else {
		// Ball is on its way out: amble back towards the middle, but not to the exact middle every
		// single time — a fixed resting spot is the tell of a machine.
		mem.aimError = 0;
		mem.dashRoll = false;
		mem.actAt = s.tick + tuning.reactionFrames;
		// Not consulted until the ball turns round, which starts a new approach and sets it again.
		// A finite number all the same: state crosses the wire as JSON, where `Infinity` is `null`.
		mem.nextRead = s.tick;
		mem.target = 0.5 + draw(s, c, seat, 'rest', (r) => r.spread(0.1)) * (1 - tuning.foresight * 0.5);
	}
}

/** Where it believes the ball is going, plus this approach's fixed error. */
function readTarget(s: PongState, c: PongConst, mem: CpuMemory, tuning: CpuTuning, seat: number): number {
	const now = s.ball.y / c.field.h;
	const landing = predictLanding(s, c, seat);
	return lerp(now, landing, tuning.foresight) + mem.aimError;
}

/**
 * Distance → axis, with the settle/wake dead-band. Easing off inside BAND is what stops the
 * overshoot-and-come-back wobble that a bang-bang controller has at its target.
 */
function travel(mem: CpuMemory, diff: number, cap: number): number {
	const dist = Math.abs(diff);
	if (mem.parked) {
		if (dist < WAKE) return 0;
		mem.parked = false;
	} else if (dist < SETTLE) {
		mem.parked = true;
		return 0;
	}
	return clamp(diff / BAND, -1, 1) * cap;
}

/**
 * The boost window is 10 frames wide and counts down; pressing earlier (higher `frames`) hits
 * harder. Both the yes/no and the timing are drawn once per window so the answer cannot change
 * from frame to frame, and a better CPU decides to press sooner.
 */
function wantsBoost(s: PongState, c: PongConst, mem: CpuMemory, tuning: CpuTuning, seat: number): boolean {
	const b = s.boost;
	if (!b || b.seat !== seat) {
		mem.windowOpen = false;
		return false;
	}
	if (!mem.windowOpen) {
		mem.windowOpen = true;
		mem.boostAt = draw(s, c, seat, 'boost', (r) =>
			r.chance(tuning.boostChance) ? b.frames - r.int(0, Math.round((1 - tuning.foresight) * 6)) : -1
		);
	}
	return mem.boostAt >= 0 && b.frames <= mem.boostAt;
}

/**
 * The y (normalized) at which the ball will cross seat `seat`'s paddle plane, wall bounces
 * included. Exported for the tests — it is pure geometry over the current ball, no brain state.
 *
 * The plane is that paddle's own x rather than a fixed edge: once paddles can leave their goal
 * line, "where the ball crosses my face" is a different question per paddle.
 */
export function predictLanding(s: PongState, c: PongConst, seat: number): number {
	const b = s.ball;
	const p = s.paddles[seat];
	const st = c.seats[seat];
	if (!p || !st) return b.y / c.field.h;
	if (b.vx === 0) return b.y / c.field.h;
	const face = st.team === 0 ? p.x + c.paddleThick / 2 + c.ballR : p.x - c.paddleThick / 2 - c.ballR;
	const time = (face - b.x) / b.vx;
	if (time <= 0) return b.y / c.field.h; // already past / heading away — nothing to predict
	// Unfold the bounces: reflecting off the two walls is the same as folding the straight-line
	// end point back into the band the ball's centre can occupy.
	const lo = c.ballR;
	const span = c.field.h - 2 * c.ballR;
	const raw = b.y + b.vy * time - lo;
	const cycle = 2 * span;
	let y = ((raw % cycle) + cycle) % cycle;
	if (y > span) y = cycle - y;
	return (y + lo) / c.field.h;
}
