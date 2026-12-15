import { describe, it, expect } from 'vitest';
import { Rng } from 'utils/rng';
import { allNumbers, hashState, quantizeDeep } from 'utils/state';
import { PongGame } from '../src/game/PongGame';
import { DEFAULT_RULE_LEVELS, FIELD, MAX_SPEED, THICK, BALL_R, len2d } from '../src/game/constants';
import { Ev, Phase, type MatchConfig, type PongInput, type PongState } from '../src/game/types';

const idle: PongInput = { ax: 0, ay: 0, dash: false, brake: false };
const none = [idle, idle];

const cfg: MatchConfig = {
	players: [
		{ controllerIndex: 0, color: '#f00', team: 'left' },
		{ controllerIndex: 100, color: '#00f', team: 'right' },
	],
	targetScore: 3,
	timeLimitSec: 0,
	fieldColor: '#111',
	...DEFAULT_RULE_LEVELS,
	seed: 'test',
};

/** A game with the opening serve already played, so the ball is in flight. */
function started(over: Partial<MatchConfig> = {}): PongGame {
	const g = new PongGame({ ...cfg, ...over });
	g.processFrame(none);
	return g;
}

const S = (g: PongGame): PongState => g.fullState!;

describe('PongGame setup', () => {
	it('starts waiting to serve, ball centred, 0-0', () => {
		const g = new PongGame(cfg);
		const s = S(g);
		expect(s.phase).toBe(Phase.serve);
		expect(s.ball.x).toBeCloseTo(FIELD.w / 2);
		expect(s.scores).toEqual([0, 0]);
		expect(s.paddles[0]!.x).toBeCloseTo(THICK / 2);
		expect(s.paddles[1]!.x).toBeCloseTo(FIELD.w - THICK / 2);
	});

	it('the first frame serves and the ball is moving', () => {
		const g = started();
		expect(S(g).phase).toBe(Phase.rally);
		expect(len2d(S(g).ball.vx, S(g).ball.vy)).toBeGreaterThan(0);
	});

	it('resolves rule levels into the constants once, and keeps controllerIndex out of them', () => {
		const c = new PongGame(cfg).fullConst!;
		expect(c.seats[0]!.len).toBeCloseTo(0.2 * FIELD.h);
		expect(c.seats[0]!.speedY).toBeCloseTo(1.15 * FIELD.h);
		expect(c.seats).not.toHaveProperty('0.controllerIndex');
	});

	it('labels human seats P1, P2… and CPU seats CPU', () => {
		const c = new PongGame({
			...cfg,
			players: [
				cfg.players[0]!,
				{ controllerIndex: -1, color: '#00f', team: 'right', cpu: true },
				cfg.players[1]!,
			],
		}).fullConst!;
		expect(c.seats.map((s) => s.label)).toEqual(['P1', 'CPU', 'P2']);
	});
});

describe('paddles', () => {
	it('travel along y and clamp to the field', () => {
		const g = started({ targetScore: 99 });
		const up: PongInput = { ...idle, ay: -4 };
		for (let i = 0; i < 600; i++) g.processFrame([up, idle]);
		const len = g.fullConst!.seats[0]!.len;
		expect(S(g).paddles[0]!.y).toBeCloseTo(len / 2);
	});

	it('do not leave their own half — the centre strip is a wall for paddles', () => {
		const g = started({ targetScore: 99 });
		const right: PongInput = { ...idle, ax: 4 };
		for (let i = 0; i < 600; i++) g.processFrame([right, idle]);
		const s = S(g);
		expect(s.paddles[0]!.x + THICK / 2).toBeLessThanOrEqual(s.line.x - s.line.half + 1e-6);
	});

	it('the right team is held on the other side of the strip', () => {
		const g = started({ targetScore: 99 });
		const left: PongInput = { ...idle, ax: -4 };
		for (let i = 0; i < 600; i++) g.processFrame([idle, left]);
		const s = S(g);
		expect(s.paddles[1]!.x - THICK / 2).toBeGreaterThanOrEqual(s.line.x + s.line.half - 1e-6);
	});

	it('travel diagonally no faster than straight — the diagonal is normalised', () => {
		const dist = (inp: PongInput) => {
			const g = started({ targetScore: 99 });
			const p0 = { ...S(g).paddles[0]! };
			g.processFrame([inp, idle]);
			const p1 = S(g).paddles[0]!;
			return len2d(p1.x - p0.x, p1.y - p0.y);
		};
		const straight = dist({ ...idle, ay: 4 });
		const diagonal = dist({ ...idle, ax: 4, ay: 4 });
		// The two speeds differ (sideways is slower than forward), so a diagonal is not simply
		// equal to a straight run — but it must never be the *fastest* way to travel.
		expect(diagonal).toBeLessThanOrEqual(straight + 1e-6);
		expect(diagonal).toBeGreaterThan(0);
	});

	it('support 1v3 on one edge', () => {
		const g = new PongGame({
			...cfg,
			players: [
				{ controllerIndex: 0, color: '#f00', team: 'left' },
				{ controllerIndex: 1, color: '#0f0', team: 'right' },
				{ controllerIndex: 100, color: '#00f', team: 'right' },
				{ controllerIndex: 101, color: '#ff0', team: 'right' },
			],
		});
		const teams = g.fullConst!.seats.map((s) => s.team);
		expect(teams.filter((t) => t === 1)).toHaveLength(3);
		expect(teams.filter((t) => t === 0)).toHaveLength(1);
		expect(S(g).paddles).toHaveLength(4);
	});
});

describe('the centre strip', () => {
	it('opens at a tenth of the field, centred', () => {
		const s = S(new PongGame(cfg));
		expect(s.line.half * 2).toBeCloseTo(FIELD.w * 0.1);
		expect(s.line.x).toBeCloseTo(FIELD.w / 2);
	});

	it('gives the leading team the smaller half', () => {
		const g = started({ targetScore: 99 });
		S(g).scores[0] = 4;
		g.processFrame(none);
		const s = S(g);
		const leftRoom = s.line.x - s.line.half;
		const rightRoom = FIELD.w - (s.line.x + s.line.half);
		expect(leftRoom).toBeLessThan(rightRoom);
	});

	it('stops moving once the lead is big enough — no runaway snowball', () => {
		const at = (lead: number) => {
			const g = started({ targetScore: 999 });
			S(g).scores[0] = lead;
			g.processFrame(none);
			return S(g).line.x;
		};
		expect(at(5)).toBeLessThan(at(2));
		expect(at(9)).toBeCloseTo(at(5)); // capped
	});

	it('lineBias 0 pins it to the centre whatever the score', () => {
		const g = started({ targetScore: 999, lineBias: 0 });
		S(g).scores[0] = 7;
		g.processFrame(none);
		expect(S(g).line.x).toBeCloseTo(FIELD.w / 2);
	});

	it('widens as a timed match runs down, and never in an untimed one', () => {
		const timed = started({ targetScore: 999, timeLimitSec: 10 });
		const opening = S(timed).line.half;
		for (let i = 0; i < 300; i++) timed.processFrame(none);
		expect(S(timed).line.half).toBeGreaterThan(opening);

		const untimed = started({ targetScore: 999, timeLimitSec: 0 });
		for (let i = 0; i < 300; i++) untimed.processFrame(none);
		expect(S(untimed).line.half).toBeCloseTo(opening);
	});

	it('never leaves a paddle standing inside it after a goal moves it', () => {
		const g = started({ targetScore: 999 });
		// push the left paddle right up against the strip, then score for the left team
		for (let i = 0; i < 200; i++) g.processFrame([{ ...idle, ax: 4 }, idle]);
		Object.assign(S(g).ball, { x: FIELD.w - 30, vx: 900, vy: 0 });
		S(g).paddles[1]!.y = 100;
		for (let i = 0; i < 30 && S(g).scores[0] === 0; i++) g.processFrame(none);
		expect(S(g).scores[0]).toBe(1);
		const s = S(g);
		expect(s.paddles[0]!.x + THICK / 2).toBeLessThanOrEqual(s.line.x - s.line.half + 1e-6);
	});
});

describe('scoring', () => {
	it('the right team scores when the ball passes an undefended left edge', () => {
		const g = started();
		Object.assign(S(g).ball, { x: 30, vx: -900, vy: 0 });
		S(g).paddles[0]!.y = FIELD.h - 100; // left paddle out of the way
		for (let i = 0; i < 30 && S(g).phase === Phase.rally; i++) g.processFrame(none);
		expect(S(g).phase).toBe(Phase.goal);
		expect(S(g).scores[1]).toBe(1);
	});

	it('a centred paddle bounces the ball back instead', () => {
		const g = started();
		Object.assign(S(g).ball, { x: 60, y: FIELD.h / 2, vx: -900, vy: 0 });
		S(g).paddles[0]!.y = FIELD.h / 2;
		for (let i = 0; i < 10 && S(g).phase === Phase.rally; i++) g.processFrame(none);
		expect(S(g).scores[1]).toBe(0);
		expect(S(g).ball.vx).toBeGreaterThan(0);
	});

	it('the time limit ends the match with the higher score winning', () => {
		const g = started({ timeLimitSec: 1 });
		S(g).scores[0] = 2;
		for (let i = 0; i < 61 && S(g).phase !== Phase.ended; i++) g.processFrame(none);
		expect(S(g).phase).toBe(Phase.ended);
		expect(g.getResult().winner).toBe('left');
	});
});

describe('boost window', () => {
	it('boosting inside the window speeds the ball up, once', () => {
		const g = started();
		Object.assign(S(g).ball, { vx: 400, vy: 0 });
		S(g).boost = { seat: 0, frames: 10 };
		const before = len2d(S(g).ball.vx, S(g).ball.vy);
		g.processFrame([{ ...idle, dash: true }, idle]);
		expect(len2d(S(g).ball.vx, S(g).ball.vy)).toBeGreaterThan(before);
		expect(S(g).boost).toBeNull(); // consumed — cannot repeat
	});

	it('braking inside the window slows it down', () => {
		const g = started();
		Object.assign(S(g).ball, { vx: 900, vy: 0 });
		S(g).boost = { seat: 0, frames: 10 };
		g.processFrame([{ ...idle, brake: true }, idle]);
		expect(len2d(S(g).ball.vx, S(g).ball.vy)).toBeLessThan(900);
	});
});

// The rules screen only ever hands over levels; these pin what each level actually changes.
describe('rule levels', () => {
	/** Bounce a ball of `speed` off a centred left paddle and report its speed afterwards. */
	const speedAfterBounce = (g: PongGame, speed: number): number => {
		Object.assign(S(g).ball, { x: 60, y: FIELD.h / 2, vx: -speed, vy: 0 });
		S(g).paddles[0]!.y = FIELD.h / 2;
		for (let i = 0; i < 10 && S(g).ball.vx < 0; i++) g.processFrame(none);
		return len2d(S(g).ball.vx, S(g).ball.vy);
	};

	it('ball acceleration 0 (the default) keeps the ball at one speed', () => {
		expect(speedAfterBounce(started({ ballAccel: 0 }), 900)).toBeCloseTo(900, 0);
	});

	it('a higher ball acceleration speeds the ball up on every hit', () => {
		const slow = speedAfterBounce(started({ ballAccel: 1 }), 900);
		const fast = speedAfterBounce(started({ ballAccel: 5 }), 900);
		expect(slow).toBeGreaterThan(900);
		expect(fast).toBeGreaterThan(slow);
	});

	it('ball speed sets how hard the ball is served', () => {
		const speedOf = (level: number) => {
			const s = S(started({ ballSpeed: level }));
			return len2d(s.ball.vx, s.ball.vy);
		};
		expect(speedOf(1)).toBeLessThan(speedOf(3));
		expect(speedOf(3)).toBeLessThan(speedOf(5));
	});

	it('paddle length sets how much of the edge a paddle covers', () => {
		const lenOf = (level: number) => new PongGame({ ...cfg, paddleLen: level }).fullConst!.seats[0]!.len;
		expect(lenOf(1)).toBeLessThan(lenOf(2));
		expect(lenOf(5)).toBeGreaterThan(lenOf(2));
	});

	it('paddle speed sets how far a paddle travels per tick', () => {
		const travelOf = (level: number) => {
			const g = started({ paddleSpeed: level });
			const before = S(g).paddles[0]!.y;
			g.processFrame([{ ...idle, ay: 4 }, idle]);
			return S(g).paddles[0]!.y - before;
		};
		expect(travelOf(5)).toBeGreaterThan(travelOf(2));
		expect(travelOf(2)).toBeGreaterThan(travelOf(1));
	});
});

describe('events', () => {
	it('are cleared at the top of every frame', () => {
		const g = started();
		Object.assign(S(g).ball, { x: 30, vx: -900, vy: 0 });
		S(g).paddles[0]!.y = FIELD.h - 100;
		let sawScore = false;
		for (let i = 0; i < 30; i++) {
			g.processFrame(none);
			if (S(g).events.some((e) => e.k === Ev.score)) sawScore = true;
		}
		expect(sawScore).toBe(true);
		// the frame after the goal must not still be carrying it
		const scoreFrames = (() => {
			const h = started();
			Object.assign(S(h).ball, { x: 30, vx: -900, vy: 0 });
			S(h).paddles[0]!.y = FIELD.h - 100;
			let count = 0;
			for (let i = 0; i < 30; i++) {
				h.processFrame(none);
				count += S(h).events.filter((e) => e.k === Ev.score).length;
			}
			return count;
		})();
		expect(scoreFrames).toBe(1);
	});

	it('a paddle hit reports where it happened, so the renderer can draw there', () => {
		const g = started();
		Object.assign(S(g).ball, { x: 60, y: FIELD.h / 2, vx: -900, vy: 0 });
		S(g).paddles[0]!.y = FIELD.h / 2;
		let hit: { x: number; y: number } | undefined;
		for (let i = 0; i < 10 && !hit; i++) {
			g.processFrame(none);
			const e = S(g).events.find((ev) => ev.k === Ev.hit);
			if (e && e.k === Ev.hit) hit = { x: e.x, y: e.y };
		}
		expect(hit).toBeDefined();
		expect(hit!.x).toBeCloseTo(THICK + BALL_R, 0);
	});
});

describe('dash', () => {
	const press: PongInput = { ...idle, dash: true };

	it('lunges forward when no direction is held, and locks that direction', () => {
		const g = started({ targetScore: 999 });
		const x0 = S(g).paddles[0]!.x;
		g.processFrame([press, idle]);
		expect(S(g).paddles[0]!.dash).not.toBeNull();
		expect(S(g).events.some((e) => e.k === Ev.dash)).toBe(true);
		// pull the stick the other way mid-dash: the committed direction must not change
		for (let i = 0; i < 3; i++) g.processFrame([{ ...idle, ax: -4 }, idle]);
		expect(S(g).paddles[0]!.x).toBeGreaterThan(x0);
	});

	it('follows the direction held at the moment it starts', () => {
		const g = started({ targetScore: 999 });
		const y0 = S(g).paddles[0]!.y;
		g.processFrame([{ ...press, ay: 4 }, idle]);
		for (let i = 0; i < 6; i++) g.processFrame([idle, idle]);
		expect(S(g).paddles[0]!.y).toBeGreaterThan(y0 + 100);
	});

	it('freezes the paddle afterwards — a visible, punishable opening', () => {
		const g = started({ targetScore: 999 });
		g.processFrame([press, idle]);
		for (let i = 0; i < 10 && S(g).paddles[0]!.dash; i++) g.processFrame([idle, idle]);
		expect(S(g).paddles[0]!.dash).toBeNull();
		expect(S(g).paddles[0]!.freeze).toBeGreaterThan(0);

		// input is ignored while frozen
		const frozenY = S(g).paddles[0]!.y;
		g.processFrame([{ ...idle, ay: 4 }, idle]);
		expect(S(g).paddles[0]!.y).toBe(frozenY);
	});

	it('cannot be started again while recovering', () => {
		const g = started({ targetScore: 999 });
		g.processFrame([press, idle]);
		for (let i = 0; i < 10 && S(g).paddles[0]!.dash; i++) g.processFrame([idle, idle]);
		expect(S(g).paddles[0]!.freeze).toBeGreaterThan(0);
		g.processFrame([press, idle]);
		expect(S(g).paddles[0]!.dash).toBeNull();
	});

	it('running into the strip cuts the dash short but still charges the full recovery', () => {
		const g = started({ targetScore: 999 });
		// walk up to the strip first, so there is nowhere left to lunge
		for (let i = 0; i < 200; i++) g.processFrame([{ ...idle, ax: 4 }, idle]);
		const x0 = S(g).paddles[0]!.x;
		g.processFrame([press, idle]);
		expect(S(g).events.some((e) => e.k === Ev.dashWall)).toBe(true);
		expect(S(g).paddles[0]!.dash).toBeNull();
		expect(S(g).paddles[0]!.freeze).toBe(g.fullConst!.seats[0]!.recoverFrames);
		expect(S(g).paddles[0]!.x).toBeCloseTo(x0, 1);
	});

	it('a dash strike sends the ball back harder than a standing return', () => {
		const speedAfter = (dashing: boolean) => {
			const g = started({ targetScore: 999, ballAccel: 0 });
			// close enough that the ball arrives while the dash is still travelling
			Object.assign(S(g).ball, { x: 150, y: FIELD.h / 2, vx: -900, vy: 0 });
			S(g).paddles[0]!.y = FIELD.h / 2;
			for (let i = 0; i < 40; i++) {
				g.processFrame([dashing ? press : idle, idle]);
				if (S(g).ball.vx > 0) return len2d(S(g).ball.vx, S(g).ball.vy);
			}
			return 0;
		};
		const plain = speedAfter(false);
		const dashed = speedAfter(true);
		expect(plain).toBeGreaterThan(0);
		expect(dashed).toBeGreaterThan(plain);
	});

	it('reports a dash strike as power 2, so the renderer can draw it bigger', () => {
		const g = started({ targetScore: 999, ballAccel: 0 });
		Object.assign(S(g).ball, { x: 150, y: FIELD.h / 2, vx: -900, vy: 0 });
		S(g).paddles[0]!.y = FIELD.h / 2;
		let power = 0;
		for (let i = 0; i < 40 && !power; i++) {
			g.processFrame([{ ...idle, dash: true }, idle]);
			for (const e of S(g).events) if (e.k === Ev.hit) power = e.power;
		}
		expect(power).toBe(2);
	});

	it('still boosts the ball when the press lands inside the post-hit window', () => {
		const g = started({ targetScore: 999 });
		Object.assign(S(g).ball, { vx: 400, vy: 0 });
		S(g).boost = { seat: 0, frames: 10 };
		const before = len2d(S(g).ball.vx, S(g).ball.vy);
		g.processFrame([press, idle]);
		// one button, both effects: the paddle lunged AND the ball sped up
		expect(S(g).paddles[0]!.dash).not.toBeNull();
		expect(len2d(S(g).ball.vx, S(g).ball.vy)).toBeGreaterThan(before);
	});

	it('brake never dashes — two buttons would mean two ways to move, and no cost', () => {
		const g = started({ targetScore: 999 });
		g.processFrame([{ ...idle, brake: true }, idle]);
		expect(S(g).paddles[0]!.dash).toBeNull();
		expect(S(g).paddles[0]!.freeze).toBe(0);
	});
});

describe('collision', () => {
	// The ball covers 28 units a frame at the speed cap and a paddle is 24 thick: a single-step
	// integration already misses paddles today, which is why moveBall substeps.
	it('never passes through a paddle, from any starting distance, at the speed cap', () => {
		for (let x = 40; x <= 400; x += 3) {
			const g = started({ targetScore: 99 });
			Object.assign(S(g).ball, { x, y: FIELD.h / 2, vx: -MAX_SPEED, vy: 0 });
			S(g).paddles[0]!.y = FIELD.h / 2;
			let bounced = false;
			for (let i = 0; i < 30 && !bounced; i++) {
				g.processFrame(none);
				if (S(g).ball.vx > 0) bounced = true;
			}
			expect(bounced, `ball starting at x=${x} was not returned`).toBe(true);
			expect(S(g).scores[1]).toBe(0);
		}
	});

	it('leaves the ball outside the paddle box, never buzzing inside it', () => {
		const g = started({ targetScore: 99 });
		Object.assign(S(g).ball, { x: 45, y: FIELD.h / 2, vx: -1200, vy: 200 });
		S(g).paddles[0]!.y = FIELD.h / 2;
		for (let i = 0; i < 120; i++) {
			g.processFrame(none);
			const s = S(g);
			const p = s.paddles[0]!;
			const len = g.fullConst!.seats[0]!.len;
			const insideX = Math.abs(s.ball.x - p.x) < THICK / 2 + BALL_R - 0.5;
			const insideY = Math.abs(s.ball.y - p.y) < len / 2 + BALL_R - 0.5;
			expect(insideX && insideY, `ball inside the paddle at tick ${s.tick}`).toBe(false);
		}
	});
});

//the safety net==============================================================
//
// Everything above pins one rule. These pin the property the whole rewrite exists for: the same
// inputs always produce the same frames, on this machine and (once netplay lands) on the other
// one. Every gameplay change from here is guarded by them.

/** A scripted match: pseudo-random but reproducible per-seat input for `frames` frames. */
function script(seed: string, frames: number, seats: number): PongInput[][] {
	const r = new Rng(seed);
	const out: PongInput[][] = [];
	for (let f = 0; f < frames; f++) {
		const row: PongInput[] = [];
		for (let i = 0; i < seats; i++) {
			row.push({ ax: r.int(-4, 4), ay: r.int(-4, 4), dash: r.chance(0.05), brake: r.chance(0.03) });
		}
		out.push(row);
	}
	return out;
}

const replayCfg: MatchConfig = { ...cfg, targetScore: 999, seed: 'determinism' };

function hashesOf(config: MatchConfig, frames: PongInput[][], every = 100): number[] {
	const g = new PongGame(config);
	const out: number[] = [];
	frames.forEach((inputs, i) => {
		g.processFrame(inputs);
		if (i % every === 0) out.push(hashState(g.fullState));
	});
	return out;
}

describe('determinism', () => {
	it('the same seed and the same inputs replay to the same frames', () => {
		const frames = script('inputs', 3600, 2);
		expect(hashesOf(replayCfg, frames)).toEqual(hashesOf(replayCfg, frames));
	});

	it('a different seed plays out differently', () => {
		const frames = script('inputs', 600, 2);
		const a = hashesOf(replayCfg, frames);
		const b = hashesOf({ ...replayCfg, seed: 'other' }, frames);
		expect(a).not.toEqual(b);
	});

	it('CPU seats replay too — their memory is in the snapshot, not in a brain object', () => {
		const withCpu: MatchConfig = {
			...replayCfg,
			players: [cfg.players[0]!, { controllerIndex: -1, color: '#00f', team: 'right', cpu: true, cpuLevel: 4 }],
		};
		const frames = script('inputs', 1800, 2);
		expect(hashesOf(withCpu, frames)).toEqual(hashesOf(withCpu, frames));
	});

	it('restore + re-run reproduces the frames exactly (what rollback will do)', () => {
		const frames = script('rollback', 200, 2);
		const g = new PongGame(replayCfg);
		for (let i = 0; i < 100; i++) g.processFrame(frames[i]!);

		const snapshot = structuredClone(g.fullState!);
		for (let i = 100; i < 108; i++) g.processFrame(frames[i]!);
		const straightThrough = hashState(g.fullState);

		g.restore(snapshot);
		for (let i = 100; i < 108; i++) g.processFrame(frames[i]!);
		expect(hashState(g.fullState)).toBe(straightThrough);
	});

	it('a frame never mutates the frame it came from', () => {
		const g = new PongGame(replayCfg);
		g.processFrame(none);
		const previous = g.fullState!;
		const before = hashState(previous);
		g.processFrame([
			{ ...idle, ay: 4 },
			{ ...idle, ay: -4 },
		]);
		expect(hashState(previous)).toBe(before);
		expect(g.fullState).not.toBe(previous);
	});

	it('produces no NaN, no Infinity and no -0 over a long match', () => {
		const g = new PongGame(replayCfg);
		for (const inputs of script('numbers', 3600, 2)) g.processFrame(inputs);
		for (const n of allNumbers(g.fullState)) {
			expect(Number.isFinite(n)).toBe(true);
			expect(Object.is(n, -0)).toBe(false);
		}
	});

	it('holds every float to 3 decimals, so two engines cannot drift apart in the low bits', () => {
		const g = new PongGame(replayCfg);
		for (const inputs of script('quant', 400, 2)) g.processFrame(inputs);
		// Quantising an already-quantised state is a no-op; if it were not, the frame carried
		// digits that survived a step and could differ between engines.
		expect(quantizeDeep(g.fullState)).toEqual(g.fullState);
	});
});

// A draw is a pure function of (seed, who is asking, which frame, what for) — `game/random.ts`.
// The properties below are the ones that make it worth having replaced a stored generator: no rng
// state in the snapshot at all, and a re-run of a frame drawing that frame's numbers however many
// times it is re-run.
describe('frame-derived randomness', () => {
	it('keeps no generator in the state — there is nothing left to drift', () => {
		const g = new PongGame({
			...cfg,
			players: [cfg.players[0]!, { controllerIndex: -1, color: '#00f', team: 'right', cpu: true, cpuLevel: 4 }],
		});
		for (let i = 0; i < 200; i++) g.processFrame(none);
		const s = g.fullState! as unknown as Record<string, unknown>;
		expect(s.rng).toBeUndefined();
		expect(g.fullState!.cpu[1]).not.toBeNull();
		expect((g.fullState!.cpu[1] as unknown as Record<string, unknown>).rng).toBeUndefined();
	});

	it('draws the same numbers for a frame however often that frame is re-run', () => {
		// The rollback property, stated as randomness rather than as physics: run to a frame, keep
		// it, run on, come back and run on again. A stream would have advanced past those draws and
		// handed out different ones the second time.
		const g = new PongGame(cfg);
		for (let i = 0; i < 40; i++) g.processFrame(none);
		const at40 = structuredClone(g.fullState!);
		const straight: number[] = [];
		for (let i = 0; i < 12; i++) straight.push(hashState(g.processFrame(none)));
		g.restore(at40);
		const again: number[] = [];
		for (let i = 0; i < 12; i++) again.push(hashState(g.processFrame(none)));
		expect(again).toEqual(straight);
	});

	it('the frame number is the match clock: 0 at kick-off, +1 per frame, never anything else', () => {
		const g = new PongGame(cfg);
		expect(g.fullState!.tick).toBe(0);
		for (let i = 1; i <= 30; i++) expect(g.processFrame(none).tick).toBe(i);
		// A finished match stops counting — there is no frame to number.
		const ended = new PongGame({ ...cfg, targetScore: 1 });
		ended.restore({ ...ended.fullState!, phase: Phase.ended });
		const at = ended.fullState!.tick;
		ended.processFrame(none);
		expect(ended.fullState!.tick).toBe(at);
	});

	it('two seats drawing on the same frame do not get the same number', () => {
		// Every draw names itself and names what it is for; without that, "the random number for
		// frame 91" would be one number that every CPU on the field shared.
		const four: MatchConfig = {
			...cfg,
			players: [0, 1, 2, 3].map((i) => ({
				controllerIndex: -1,
				color: ['#f00', '#0f0', '#00f', '#ff0'][i]!,
				team: i % 2 === 0 ? ('left' as const) : ('right' as const),
				cpu: true,
				cpuLevel: 3,
			})),
		};
		const g = new PongGame(four);
		for (let i = 0; i < 120; i++) g.processFrame([]);
		const targets = g.fullState!.cpu.map((m) => m?.target);
		expect(new Set(targets).size).toBeGreaterThan(1);
	});
});
