import { StateGame } from '@domgame-netkit/modelstategame';
import { randomSeed } from 'utils/rng';
import { quantizeDeep, quantizeInPlace } from 'utils/state';
import {
	BALL_ACCEL,
	BALL_R,
	BAND_BASE,
	BAND_MAX,
	DASH_HIT,
	BOOST_MAX,
	BOOST_WINDOW,
	BRAKE_MAX,
	DEFAULT_RULE_LEVELS,
	DT,
	FIELD,
	GOAL_PAUSE_TICKS,
	LINE_BIAS,
	hitstopFor,
	MAX_SHIFT,
	MAX_SPEED,
	MIN_SPEED,
	MOTION_TRANSFER,
	PADDLE_LEN,
	PADDLE_SPEED,
	SERVE_SPEED,
	SHIFT_PER_POINT,
	THICK,
	byLevel,
	clamp,
	len2d,
} from './constants';
import { AXIS_NORM, BOUNCE, DASH_DIR, SERVE_DEG, SERVE_TRIG, axisIndex, bounceIndex, dashDirIndex } from './tables';
import { DEFAULT_CPU_LEVEL, cpuThink, newCpuMemory } from './ai';
import { frameDraw } from './random';
import { characterById, characterByColor, characterPower } from './characters';
import {
	Ev,
	IDLE_INPUT,
	Phase,
	teamIdx,
	teamName,
	type MatchConfig,
	type MatchResult,
	type PaddleState,
	type PongConst,
	type PongInput,
	type PongState,
	type SeatConst,
	type TeamIdx,
} from './types';

export { FIELD, THICK, BALL_R, DEFAULT_RULE_LEVELS } from './constants';

/**
 * Pong as a `StateGame`: the whole match is `(state, inputs) → state'` and nothing else.
 *
 * There is no renderer here, no audio, no clock, no `Math.random()`, and no mutable field
 * outside `fullState`. That is not tidiness — it is the precondition for everything downstream.
 * A match is replayable from its seed, a frame can be saved and restored exactly, and a rollback
 * netcode can re-simulate the last dozen frames without anything noticing.
 *
 * Side effects leave through `state.events`, which the presentation layer reads (see
 * `GameScreen`) and which, being part of the state, is covered by the desync hash.
 */
export class PongGame extends StateGame<PongState, PongConst, PongInput> {
	/** Kept only to hand back with the result — the simulation itself never reads it. */
	readonly config: MatchConfig;

	constructor(cfg: MatchConfig, cpuLevelDefault: number = DEFAULT_CPU_LEVEL) {
		super();
		this.config = cfg;
		this.fullConst = buildConst(cfg, cpuLevelDefault);
		this.fullState = initialState(this.fullConst);
	}

	/** The `StateGame` contract's async factory; the constructor has already done the work. */
	async initState(): Promise<{ state: PongState; const: PongConst }> {
		return { state: initialState(this.fullConst!), const: this.fullConst! };
	}

	/** The seed every random decision in this match derives from. */
	get seed(): string {
		return this.fullConst!.seed;
	}

	/**
	 * Clone-then-mutate: `quantizeDeep` copies the previous frame *and* rounds every float to 3
	 * decimals in one pass, so `step()` gets to be ordinary imperative physics code while the
	 * frame it came from stays untouched for a rollback buffer to hold.
	 *
	 * Rounding again on the way out is not redundant: it makes the frame that gets *stored* and
	 * *hashed* identical to the one the next step will read, so a desync check compares the
	 * numbers the simulation actually runs on rather than digits no engine agrees about.
	 */
	processFrameInner(inputs: readonly PongInput[]): PongState {
		const next = quantizeDeep(this.fullState!, 3);
		step(next, inputs, this.fullConst!);
		quantizeInPlace(next, 3);
		return next;
	}

	/** Build a result from a supplied authoritative frame when rollback presentation is lagging
	 * behind the speculative simulation; defaults to the live state for local/lockstep play. */
	getResult(state: PongState = this.fullState!): MatchResult {
		const s = state;
		return {
			config: this.config,
			scores: { left: s.scores[0], right: s.scores[1] },
			winner: s.winner === 2 || s.winner === -1 ? 'draw' : teamName(s.winner),
		};
	}
}

//setup=======================================================================

/** `MatchConfig` (levels, colours, controllers) → `PongConst` (numbers the simulation runs on). */
export function buildConst(cfg: MatchConfig, cpuLevelDefault: number = DEFAULT_CPU_LEVEL): PongConst {
	const globalCpu = cfg.cpuLevel ?? cpuLevelDefault;
	let humans = 0;
	// The match-wide speed rule is a multiplier now: it scales whoever you picked rather than
	// overwriting them, so turning it up does not flatten the roster into one paddle.
	const speedMult = byLevel(PADDLE_SPEED, cfg.paddleSpeed, DEFAULT_RULE_LEVELS.paddleSpeed);
	const seats: SeatConst[] = cfg.players.map((p): SeatConst => {
		const cpu = !!p.cpu;
		const ch = p.charId === undefined ? characterByColor(p.color) : characterById(p.charId);
		return {
			team: teamIdx(p.team),
			cpu,
			charId: ch.id,
			cpuLevel: p.cpuLevel ?? globalCpu,
			// **tuning** — how long this paddle is: the seat's own handicap level if it set one,
			// otherwise the match-wide rule. The table is PADDLE_LEN in constants.ts.
			len: byLevel(PADDLE_LEN, p.paddleLenLevel ?? cfg.paddleLen, DEFAULT_RULE_LEVELS.paddleLen) * FIELD.h,
			// Sideways and forward speeds are separate numbers, and diagonals are normalised
			// (tables.ts, AXIS_NORM) so holding two directions is not the fastest way to travel.
			speedX: ch.speedX * speedMult,
			speedY: ch.speedY * speedMult,
			dashSpeed: ch.dashSpeed,
			dashDist: ch.dashDist,
			recoverFrames: ch.recoverFrames,
			power: characterPower(ch),
			color: p.color,
			edgeColor: p.edgeColor,
			label: cpu ? 'CPU' : `P${++humans}`,
		};
	});
	return {
		seed: cfg.seed || randomSeed(),
		field: { w: FIELD.w, h: FIELD.h },
		rules: {
			targetScore: cfg.targetScore,
			timeLimitSec: cfg.timeLimitSec,
			fieldColor: cfg.fieldColor,
			ballSpeed: cfg.ballSpeed,
			paddleSpeed: cfg.paddleSpeed,
			paddleLen: cfg.paddleLen,
			ballAccel: cfg.ballAccel,
			lineBias: cfg.lineBias,
		},
		serveSpeed: byLevel(SERVE_SPEED, cfg.ballSpeed, DEFAULT_RULE_LEVELS.ballSpeed),
		ballAccel: byLevel(BALL_ACCEL, cfg.ballAccel, DEFAULT_RULE_LEVELS.ballAccel, 0),
		ballR: BALL_R,
		paddleThick: THICK,
		line: {
			biasPerPoint: SHIFT_PER_POINT * byLevel(LINE_BIAS, cfg.lineBias, DEFAULT_RULE_LEVELS.lineBias, 0),
			maxShift: MAX_SHIFT,
			bandBase: BAND_BASE * FIELD.w,
			bandMax: BAND_MAX * FIELD.w,
		},
		seats,
	};
}

/** Frame zero. Paddles start on their goal line, centred; the ball waits to be served. */
export function initialState(c: PongConst): PongState {
	const paddles: PaddleState[] = c.seats.map((seat): PaddleState => {
		const x = seat.team === 0 ? c.paddleThick / 2 : c.field.w - c.paddleThick / 2;
		const y = c.field.h / 2;
		return { x, y, px: x, py: y, dash: null, freeze: 0, hitstop: 0 };
	});
	const s: PongState = {
		tick: 0,
		phase: Phase.serve,
		timeLeftSec: c.rules.timeLimitSec,
		goalTimer: 0,
		scores: [0, 0],
		lastGoal: -1,
		winner: -1,
		ball: { x: c.field.w / 2, y: c.field.h / 2, vx: 0, vy: 0, hitstop: 0 },
		paddles,
		line: { x: c.field.w / 2, half: c.line.bandBase / 2 },
		boost: null,
		cpu: c.seats.map((seat) => (seat.cpu ? newCpuMemory() : null)),
		explosions: c.seats.map(() => ({ active: false, startFrame: 0, x: 0, y: 0, dx: 0, dy: 0, size: 0 })),
		events: [],
	};
	updateLine(s, c);
	clampPaddles(s, c);
	return s;
}

//the frame===================================================================

/**
 * One fixed step, in place, on a state that has already been cloned for this frame.
 *
 * The order is fixed and part of the contract: **clear events → CPU brains think → move paddles
 * → move the ball in substeps, colliding as it goes**. Two machines that ran it in a different
 * order would produce different frames, so nothing here may depend on object key order or on
 * anything outside `s` and `c`.
 */
export function step(s: PongState, inputs: readonly PongInput[], c: PongConst): void {
	s.events.length = 0;
	if (s.phase === Phase.ended) return;

	// **First**, and before anything reads it. `tick` is the frame number every random draw in the
	// frame is derived from (`game/random.ts`), so it has to be *this* frame's number by the time
	// the first of them happens — a CPU brain deciding on frame N must not be drawing frame N−1's
	// numbers. It is also the only clock the match has: 0 at kickoff, +1 here and nowhere else,
	// and untouched while paused, because a paused match never reaches this line.
	s.tick++;

	// CPU seats are driven from the state, not from a controller — both machines run this and
	// get the same answer, which is why a CPU seat needs no packets.
	const eff: PongInput[] = c.seats.map((seat, i) => (seat.cpu ? cpuThink(s, c, i) : (inputs[i] ?? IDLE_INPUT)));

	movePaddles(s, eff, c);
	updateLine(s, c);
	clampPaddles(s, c);

	if (s.phase === Phase.goal) {
		if (--s.goalTimer <= 0) s.phase = Phase.serve;
		return;
	}
	if (s.phase === Phase.serve) {
		serve(s, c);
		return;
	}

	applyBoost(s, eff, c);

	if (c.rules.timeLimitSec > 0) {
		s.timeLeftSec -= DT;
		if (s.timeLeftSec <= 0) {
			s.timeLeftSec = 0;
			endMatch(s, s.scores[0] === s.scores[1] ? 2 : s.scores[0] > s.scores[1] ? 0 : 1);
			return;
		}
	}

	moveBall(s, c);
}

function movePaddles(s: PongState, inputs: readonly PongInput[], c: PongConst): void {
	// Seat order, lowest first. Fixed, because the order paddles move in is visible in the hash.
	for (let i = 0; i < s.paddles.length; i++) {
		const p = s.paddles[i]!;
		const seat = c.seats[i]!;
		const inp = inputs[i] ?? IDLE_INPUT;
		p.px = p.x;
		p.py = p.y;

		if (p.hitstop > 0) {
			// Impact freeze. Nothing about this paddle advances — not its position, not its dash,
			// not its recovery — which is exactly what makes the pause read as force rather than
			// as a dropped frame.
			p.hitstop--;
			continue;
		}
		if (p.dash) {
			advanceDash(s, c, i);
			continue;
		}
		if (p.freeze > 0) {
			p.freeze--;
			continue; // recovering from a dash: the paddle is a statue, and a readable one
		}
		if (inp.dash) {
			startDash(s, c, i, inp);
			advanceDash(s, c, i);
			continue;
		}

		const [ux, uy] = AXIS_NORM[axisIndex(inp.ax, inp.ay)]!;
		p.x += ux * seat.speedX * DT;
		p.y += uy * seat.speedY * DT;
		clampPaddle(s, c, i);
	}
}

/**
 * Commit to a dash: one of eight directions, fixed for the whole lunge.
 *
 * With no direction held it goes *forward*, towards the strip — the aggressive default, and the
 * one a player who just wants to hit something means. Locking the direction at the start is what
 * makes a dash readable: the opponent sees where you committed and gets to punish the guess.
 */
function startDash(s: PongState, c: PongConst, seat: number, inp: PongInput): void {
	const p = s.paddles[seat]!;
	const st = c.seats[seat]!;
	const idx = dashDirIndex(inp.ax, inp.ay);
	const [dx, dy] = idx < 0 ? (DASH_DIR[st.team === 0 ? 0 : 4] as readonly [number, number]) : DASH_DIR[idx]!;
	p.dash = { dx, dy, frames: Math.max(1, Math.round((st.dashDist / st.dashSpeed) * 60)) };
	s.events.push({ k: Ev.dash, seat });
}

/**
 * One frame of a dash, substepped.
 *
 * The substeps are only about *stopping at the right place*: a dash covers up to 70 field units
 * a frame, and moving that in one jump would overshoot the strip before noticing it. Ball
 * collision is not checked here at all — `moveBall` sweeps the paddle's whole path against the
 * ball's, which catches contacts no sampling rate could.
 *
 * Running into the strip (or a wall) ends the dash early **but still charges the full recovery**.
 * That is what stops "mash dash while facing the middle" from being free: standing on the line
 * and dashing buys three units of travel and half a second of standing still.
 */
function advanceDash(s: PongState, c: PongConst, seat: number): void {
	const p = s.paddles[seat]!;
	const st = c.seats[seat]!;
	const d = p.dash!;
	const dist = st.dashSpeed * DT;
	const n = 1 + ((dist / (c.ballR * 1.5)) | 0);
	const slice = dist / n;
	for (let k = 0; k < n; k++) {
		const wasX = p.x;
		const wasY = p.y;
		p.x += d.dx * slice;
		p.y += d.dy * slice;
		clampPaddle(s, c, seat);
		if (p.x !== wasX + d.dx * slice || p.y !== wasY + d.dy * slice) {
			p.dash = null;
			p.freeze = st.recoverFrames;
			s.events.push({ k: Ev.dashWall, seat });
			return;
		}
	}
	if (--d.frames <= 0) {
		p.dash = null;
		p.freeze = st.recoverFrames;
	}
}

/** {@link clampPaddles} for one seat — the per-substep version a dash needs. */
function clampPaddle(s: PongState, c: PongConst, seat: number): void {
	const p = s.paddles[seat]!;
	const halfT = c.paddleThick / 2;
	const halfLen = c.seats[seat]!.len / 2;
	const [lo, hi] =
		c.seats[seat]!.team === 0
			? [halfT, s.line.x - s.line.half - halfT]
			: [s.line.x + s.line.half + halfT, c.field.w - halfT];
	p.x = clamp(p.x, Math.min(lo, hi), Math.max(lo, hi));
	p.y = clamp(p.y, halfLen, c.field.h - halfLen);
}

/**
 * The neutral strip down the middle. It is stored in the state rather than recomputed by every
 * reader because collision, clamping and the AI all want it several times per frame, and because
 * being in the state puts it in the hash — a change to the formula shows up as a desync in the
 * test rather than as behaviour that quietly differs.
 */
export function updateLine(s: PongState, c: PongConst): void {
	// **tuning** — how fast the field closes up, and how far the score pushes the strip off
	// centre. The dials are BAND_BASE / BAND_MAX / SHIFT_PER_POINT / MAX_SHIFT / LINE_BIAS.
	const L = c.line;
	// Widen with the clock. No time limit means no countdown to widen against, so the strip
	// simply stays as it opened.
	const progress = c.rules.timeLimitSec > 0 ? clamp(1 - s.timeLeftSec / c.rules.timeLimitSec, 0, 1) : 0;
	const band = L.bandBase + (L.bandMax - L.bandBase) * progress;
	// Split what is left by the score, and give the *leader* the smaller half: being ahead costs
	// you ground, so a lead stays catchable without any points being handed back.
	const lead = s.scores[0] - s.scores[1];
	const frac = 0.5 - clamp(lead * L.biasPerPoint, -L.maxShift, L.maxShift);
	s.line.x = (c.field.w - band) * frac + band / 2;
	s.line.half = band / 2;
}

/**
 * Put every paddle back inside its own half.
 *
 * Called after movement *and* after a goal, because the strip moves the instant the score
 * changes and can land on top of a paddle that had pushed forward. Missing either call leaves a
 * paddle stuck inside the forbidden zone — and if the two machines clamp at different moments,
 * they desync.
 */
export function clampPaddles(s: PongState, c: PongConst): void {
	for (let i = 0; i < s.paddles.length; i++) clampPaddle(s, c, i);
}

/** Put the ball back in the middle and send it towards `lastGoal`'s opponent (or at random). */
function serve(s: PongState, c: PongConst): void {
	const b = s.ball;
	b.x = c.field.w / 2;
	b.y = c.field.h / 2;
	// An integer draw, not a float angle: the whole serve is then decided by a number that
	// survives quantisation untouched. Index into the pre-computed trig table.
	const towardsRight =
		s.lastGoal === -1 ? frameDraw(c.seed, s.tick, 'serve', 'side', (r) => r.chance()) : s.lastGoal === 0;
	const deg = frameDraw(c.seed, s.tick, 'serve', 'angle', (r) => r.int(0, SERVE_DEG * 2));
	const [cos, sin] = SERVE_TRIG[deg]!;
	b.vx = (towardsRight ? 1 : -1) * cos * c.serveSpeed;
	b.vy = sin * c.serveSpeed;
	b.hitstop = 0;
	s.boost = null;
	s.phase = Phase.rally;
}

//boost / brake===============================================================

function applyBoost(s: PongState, inputs: readonly PongInput[], c: PongConst): void {
	if (!s.boost) return;
	const inp = inputs[s.boost.seat];
	const seat = s.boost.seat;
	const power = c.seats[seat]?.power ?? 1;
	const strength = s.boost.frames / BOOST_WINDOW; // 1 = pressed the instant after the hit
	if (inp?.dash) {
		const before = len2d(s.ball.vx, s.ball.vy);
		scaleSpeed(s, 1 + BOOST_MAX * strength * power);
		// Speeding the ball up is an impact too — the freeze is what makes a well-timed boost
		// *land* instead of merely showing up on the next frame as a faster ball.
		freezeOnImpact(s, seat, before, len2d(s.ball.vx, s.ball.vy));
		s.events.push({ k: Ev.boost, seat, up: true });
		s.boost = null;
	} else if (inp?.brake) {
		scaleSpeed(s, 1 - BRAKE_MAX * strength);
		s.events.push({ k: Ev.boost, seat, up: false });
		s.boost = null;
	} else if (s.ball.hitstop <= 0 && --s.boost.frames <= 0) {
		// The window is ten frames of *play*. Letting it run down during a hitstop would mean the
		// harder the hit, the less chance the hitter got to follow it up — backwards.
		s.boost = null;
	}
}

function scaleSpeed(s: PongState, factor: number): void {
	const b = s.ball;
	const sp = len2d(b.vx, b.vy) || 1;
	const target = clamp(sp * factor, MIN_SPEED, MAX_SPEED);
	b.vx = (b.vx / sp) * target;
	b.vy = (b.vy / sp) * target;
}

//ball movement and collision=================================================

/**
 * Move the ball for one frame, resolving every contact **continuously**.
 *
 * Substepping was not enough. A dashing paddle covers ~70 field units a frame and the ball
 * covers ~28 the other way, so between two samples the two can be on opposite sides of each
 * other having never overlapped at any sampled instant — they pass straight through. Sampling
 * finely enough to catch that is both slow and never quite provably safe.
 *
 * So the frame is solved instead of sampled: for each paddle, take the box the ball sweeps
 * (its path, grown by its radius) and the box the paddle sweeps (its path, grown by its half
 * size). If those two boxes miss, nothing can have happened — that is the cheap rejection. If
 * they overlap, solve for the exact instant of contact, put the ball there, and bounce it.
 * Whatever the two speeds are, a contact cannot be missed.
 */
function moveBall(s: PongState, c: PongConst): void {
	const b = s.ball;
	// A ball in hitstop does not travel. It can still be *struck* — the opponent meeting a
	// frozen ball at the strip is a real play — so the sweep below still runs, over a path of
	// zero length.
	const frozen = b.hitstop > 0;
	if (frozen) b.hitstop--;

	let done = 0; // fraction of the frame already spent
	// Three contacts in one frame is already far past anything reachable; the bound is here so a
	// pathological arrangement cannot spin.
	for (let pass = 0; pass < 3 && done < 1; pass++) {
		const span = 1 - done;
		const bdx = frozen ? 0 : b.vx * DT * span;
		const bdy = frozen ? 0 : b.vy * DT * span;

		let bestT = Infinity;
		let bestSeat = -1;
		let bestAxis: 0 | 1 = 0;
		// Seat order decides ties, and the order is in the hash — it may not change.
		for (let seat = 0; seat < s.paddles.length; seat++) {
			const hit = sweepBallVsPaddle(s, c, seat, bdx, bdy, done, span);
			if (hit && hit.t < bestT) {
				bestT = hit.t;
				bestSeat = seat;
				bestAxis = hit.axis;
			}
		}

		if (bestSeat < 0) {
			b.x += bdx;
			b.y += bdy;
			bounceWalls(s, c);
			break;
		}

		b.x += bdx * bestT;
		b.y += bdy * bestT;
		done += span * bestT;
		resolveHit(s, c, bestSeat, bestAxis, done);
		if (b.hitstop > 0) break; // struck: it stops dead, exactly where it was hit
	}
	if (!frozen) checkGoal(s, c);
}

function bounceWalls(s: PongState, c: PongConst): void {
	const b = s.ball;
	const lo = c.ballR;
	const hi = c.field.h - c.ballR;
	// Mirror the overshoot rather than parking the ball on the wall. Clamping instead would
	// silently throw away however far past the wall the ball got this substep, which shortens
	// its flight — enough that the AI's own landing prediction stops matching where the ball
	// really arrives.
	if (b.y < lo && b.vy < 0) {
		b.y = Math.min(2 * lo - b.y, hi);
		b.vy = Math.abs(b.vy);
		s.events.push({ k: Ev.wall, x: b.x, y: b.y });
	} else if (b.y > hi && b.vy > 0) {
		b.y = Math.max(2 * hi - b.y, lo);
		b.vy = -Math.abs(b.vy);
		s.events.push({ k: Ev.wall, x: b.x, y: b.y });
	}
}

/** One axis of the ray-vs-box test: the interval of `t` inside this slab, or null for never. */
function slab(pos: number, delta: number, ext: number): readonly [number, number] | null {
	if (delta === 0) return Math.abs(pos) <= ext ? ([-Infinity, Infinity] as const) : null;
	const t1 = (-ext - pos) / delta;
	const t2 = (ext - pos) / delta;
	return t1 < t2 ? ([t1, t2] as const) : ([t2, t1] as const);
}

/**
 * When, within `[done, 1]` of this frame, the ball first touches paddle `seat` — and on which
 * face. `null` for "not this frame".
 *
 * Two stages, exactly as the geometry suggests:
 *
 *  1. **Swept AABBs.** The box the ball's path occupies (inflated by its radius) against the box
 *     the paddle's path occupies (inflated by its half size). Disjoint ⇒ impossible ⇒ done. This
 *     is what makes running the exact test against every paddle cheap.
 *  2. **Ray versus box, in the paddle's frame.** Hold the paddle still and give the ball the
 *     *relative* displacement; grow the paddle's box by the ball's radius (a Minkowski sum) and
 *     the moving circle becomes a moving point. The standard slab test then gives the exact
 *     entry time. Only comparisons, subtractions and divisions — all IEEE-specified, so both
 *     machines get the same answer bit for bit.
 */
function sweepBallVsPaddle(
	s: PongState,
	c: PongConst,
	seat: number,
	bdx: number,
	bdy: number,
	done: number,
	span: number
): { t: number; axis: 0 | 1 } | null {
	const b = s.ball;
	const p = s.paddles[seat]!;
	const st = c.seats[seat]!;

	// Once the ball is on its way to the far goal, the side that sent it there cannot touch it
	// again. Without this rule a paddle sitting on its own shot re-hits it every frame, and with
	// hitstop in play that is a ball frozen forever between two freezes it keeps re-triggering.
	if (st.team === 0 ? b.vx > 0 : b.vx < 0) return null;

	const r = c.ballR;
	const halfW = c.paddleThick / 2;
	const halfH = st.len / 2;

	// where the paddle starts and how far it travels over the part of the frame that is left
	const psx = p.px + (p.x - p.px) * done;
	const psy = p.py + (p.y - p.py) * done;
	const pdx = (p.x - p.px) * span;
	const pdy = (p.y - p.py) * span;

	// stage 1 — swept boxes
	if (
		Math.max(b.x, b.x + bdx) + r < Math.min(psx, psx + pdx) - halfW ||
		Math.min(b.x, b.x + bdx) - r > Math.max(psx, psx + pdx) + halfW ||
		Math.max(b.y, b.y + bdy) + r < Math.min(psy, psy + pdy) - halfH ||
		Math.min(b.y, b.y + bdy) - r > Math.max(psy, psy + pdy) + halfH
	) {
		return null;
	}

	// stage 2 — ray versus the Minkowski-expanded box
	const dx = bdx - pdx;
	const dy = bdy - pdy;
	const rx = b.x - psx;
	const ry = b.y - psy;
	const ex = halfW + r;
	const ey = halfH + r;

	const sx = slab(rx, dx, ex);
	if (!sx) return null;
	const sy = slab(ry, dy, ey);
	if (!sy) return null;
	const tEnter = Math.max(sx[0], sy[0]);
	const tExit = Math.min(sx[1], sy[1]);
	if (tEnter > tExit || tExit < 0 || tEnter > 1) return null;

	const axis: 0 | 1 = sx[0] > sy[0] ? 0 : 1;
	// Touching but separating — which is what every frame right after a hit looks like. Reporting
	// those as collisions is how a ball ends up buzzing against a paddle it already left.
	const closing = axis === 0 ? (rx < 0 ? dx : -dx) : ry < 0 ? dy : -dy;
	if (closing <= 0) return null;

	return { t: tEnter < 0 ? 0 : tEnter, axis };
}

/**
 * Put the ball on the paddle's surface at the instant of contact and send it back.
 *
 * `at` is the fraction of the frame the contact happened at, so the paddle's position is read
 * *there* rather than at the end of its travel — with a dash that difference is most of a paddle
 * length, and using the wrong one puts the bounce angle badly out.
 */
function resolveHit(s: PongState, c: PongConst, seat: number, axis: 0 | 1, at: number): void {
	const b = s.ball;
	const p = s.paddles[seat]!;
	const st = c.seats[seat]!;
	const r = c.ballR;
	const halfW = c.paddleThick / 2;
	const halfH = st.len / 2;
	const cx = p.px + (p.x - p.px) * at;
	const cy = p.py + (p.y - p.py) * at;
	const pvx = (p.x - p.px) / DT;
	const pvy = (p.y - p.py) / DT;
	const dashing = p.dash !== null;
	const before = len2d(b.vx, b.vy);

	if (axis === 1) {
		// The paddle's end cap. A thud, not a shot: no speed-up, no boost window and no hitstop,
		// because clipping the tip should not be the strongest way to return a ball — and because
		// a cap hit does not turn the ball around, so a freeze here could recur.
		const side = b.y < cy ? -1 : 1;
		b.y = cy + side * (halfH + r);
		b.vy = -b.vy + transfer(pvy, dashing ? st.speedY : Infinity);
		s.events.push({ k: Ev.wall, x: b.x, y: b.y });
		return;
	}

	const side = b.x < cx ? -1 : 1;
	b.x = cx + side * (halfW + r);
	const offset = clamp((b.y - cy) / halfH, -1, 1);
	const [cos, sin] = BOUNCE[bounceIndex(offset)]!;
	let speed = Math.min(before * c.ballAccel, MAX_SPEED);
	// A dash strike is the reward for spending the recovery: harder, and scaled by how much dash
	// this character has (see SeatConst.power).
	// **tuning** — what a dash strike is worth (DASH_HIT, scaled by the character's power).
	if (dashing) speed = Math.min(speed * (1 + (DASH_HIT - 1) * st.power), MAX_SPEED);
	b.vx = side * speed * cos;
	b.vy = speed * sin;
	// A moving paddle imparts spin and speed. The sideways part only counts when it pushes the
	// ball *away* — driving forward flattens the angle, which is what makes a dash return hard to
	// reach; backing off does not get to slow the ball down for free.
	//
	// A dash is four times walking pace, and handing all of that to the ball would pin every dash
	// strike to the speed cap — making all eight characters hit identically, and making `power`
	// (and DASH_HIT above) invisible. So the transfer is capped at walking pace: the dash's own
	// reward is the multiplier, not the raw velocity.
	b.vy += transfer(pvy, dashing ? st.speedY : Infinity);
	if (side * pvx > 0) b.vx += transfer(pvx, dashing ? st.speedX : Infinity);
	clampSpeed(s);
	s.boost = { seat, frames: BOOST_WINDOW };
	freezeOnImpact(s, seat, before, len2d(b.vx, b.vy));
	s.events.push({ k: Ev.hit, seat, x: b.x, y: b.y, power: dashing ? 2 : 1 });
	// This paddle's own slot, overwritten — see `ExplosionSlot`. `dx`/`dy` is the ball's own
	// post-hit velocity, already computed above; no new physics and no `Math.atan2`.
	s.explosions[seat] = { active: true, startFrame: s.tick, x: b.x, y: b.y, dx: b.vx, dy: b.vy, size: dashing ? 2 : 1 };
}

/**
 * Freeze the ball and whoever hit it for a moment, in proportion to how hard the hit was.
 *
 * The longer of the two freezes wins rather than the newer one, and they never add up. A boost
 * lands a frame or two after the hit that opened its window, so adding would mean the hardest
 * shots — the ones the player most wants to *see* — pause for a whole second and turn a rally
 * into a slideshow. Taking the maximum keeps one hit worth one pause.
 */
function freezeOnImpact(s: PongState, seat: number, before: number, after: number): void {
	// **tuning** — how long a hit freezes for. The formula is `hitstopFor` in constants.ts.
	const frames = hitstopFor(before, after);
	s.ball.hitstop = Math.max(s.ball.hitstop, frames);
	const p = s.paddles[seat];
	// The hitter freezes too, and for the same length: they unfreeze together, so the pair cannot
	// drift into each other while one of them is held still.
	if (p) p.hitstop = Math.max(p.hitstop, frames);
}

/** Paddle velocity handed to the ball, limited to `cap` before the transfer coefficient. */
function transfer(v: number, cap: number): number {
	const limited = v < -cap ? -cap : v > cap ? cap : v;
	return limited * MOTION_TRANSFER;
}

function clampSpeed(s: PongState): void {
	const b = s.ball;
	const sp = len2d(b.vx, b.vy);
	if (sp > MAX_SPEED) {
		b.vx = (b.vx / sp) * MAX_SPEED;
		b.vy = (b.vy / sp) * MAX_SPEED;
	}
}

/** Past an edge is a goal for the other side. A paddle that left its line does not change that. */
function checkGoal(s: PongState, c: PongConst): boolean {
	const b = s.ball;
	if (b.x - c.ballR <= 0) return goal(s, c, 1);
	if (b.x + c.ballR >= c.field.w) return goal(s, c, 0);
	return false;
}

//scoring=====================================================================

function goal(s: PongState, c: PongConst, team: TeamIdx): boolean {
	s.scores[team]++;
	s.lastGoal = team;
	s.events.push({ k: Ev.score, team });
	// The strip moves the moment the score does, so a paddle may now be standing inside it.
	updateLine(s, c);
	clampPaddles(s, c);
	if (s.scores[team] >= c.rules.targetScore) {
		endMatch(s, team);
		return true;
	}
	s.phase = Phase.goal;
	s.boost = null;
	s.goalTimer = GOAL_PAUSE_TICKS;
	return true;
}

function endMatch(s: PongState, winner: TeamIdx | 2): void {
	s.phase = Phase.ended;
	s.winner = winner;
	s.boost = null;
}

// Randomness lives in `game/random.ts` and nowhere else — read its header before adding a draw.
// Nothing in this file may call `Math.random()`, and nothing may keep a generator between frames.
