// What the CPU is supposed to be: it predicts the landing spot, misjudges it by a fixed amount
// per approach (the difficulty knob), and holds still once it is there. These tests pin exactly
// that — the prediction, the "no vibrating in place", the level ordering, and determinism.
//
// The brain is now a pure function over the state, and its memory lives *in* the state. So a
// "run" here is simply stepping the game: the simulation calls the brain itself for every CPU
// seat, which is the same path a replay and (later) a rollback take.
import { describe, it, expect } from 'vitest';
import { PongGame } from '../src/game/PongGame';
import { FIELD, BALL_R, DEFAULT_RULE_LEVELS } from '../src/game/constants';
import { predictLanding, CPU_LEVELS, cpuTuning, DEFAULT_CPU_LEVEL } from '../src/game/ai';
import { Ev, Phase, type MatchConfig, type PongInput, type PongState } from '../src/game/types';

const idle: PongInput = { ax: 0, ay: 0, dash: false, brake: false };

/** Left = a human who never moves, right = the CPU under test (seat 1). */
const config = (seed: string, level: number): MatchConfig => ({
	players: [
		{ controllerIndex: 0, color: '#f00', team: 'left' },
		{ controllerIndex: -1, color: '#00f', team: 'right', cpu: true, cpuLevel: level },
	],
	targetScore: 999,
	timeLimitSec: 0,
	fieldColor: '#111',
	...DEFAULT_RULE_LEVELS,
	seed,
});

const S = (g: PongGame): PongState => g.fullState!;

/** A served match with the ball launched at the CPU (right) edge from a known position. */
function launch(seed: string, level: number, ball: { y: number; vx: number; vy: number }): PongGame {
	const g = new PongGame(config(seed, level));
	g.processFrame([idle, idle]); // the first frame is the serve
	Object.assign(S(g).ball, { x: FIELD.w / 2, ...ball });
	return g;
}

/** Step `frames` times and report the CPU seat's y each frame, normalized. */
function run(g: PongGame, frames: number): number[] {
	const ys: number[] = [];
	for (let i = 0; i < frames; i++) {
		g.processFrame([idle, idle]);
		ys.push(S(g).paddles[1]!.y / FIELD.h);
	}
	return ys;
}

/** The direction the CPU paddle moved each frame — its input, observed from the outside. */
function axes(g: PongGame, frames: number): number[] {
	const out: number[] = [];
	for (let i = 0; i < frames; i++) {
		const before = S(g).paddles[1]!.y;
		g.processFrame([idle, idle]);
		out.push(Math.sign(Math.round((S(g).paddles[1]!.y - before) * 1000)));
	}
	return out;
}

/** Two idle humans: nothing moves, so the ball's flight is the only thing under test. */
const still = (seed: string): MatchConfig => ({
	...config(seed, 1),
	players: [
		{ controllerIndex: 0, color: '#f00', team: 'left' },
		{ controllerIndex: 1, color: '#00f', team: 'right' },
	],
});

/**
 * Fly the ball to seat 1's paddle face and report the y it crosses at, interpolated between the
 * two frames either side of the crossing. That is the number `predictLanding` claims to know in
 * advance — with both paddles parked, nothing can deflect it on the way.
 */
function crossingY(g: PongGame, shot: { y: number; vx: number; vy: number }): { y: number; wall: boolean } {
	Object.assign(S(g).ball, { x: FIELD.w / 2, ...shot });
	const plane = S(g).paddles[1]!.x - g.fullConst!.paddleThick / 2 - BALL_R;
	S(g).paddles[1]!.y = g.fullConst!.seats[1]!.len / 2; // parked at the top, clear of the shot
	let wall = false;
	let prev = { x: S(g).ball.x, y: S(g).ball.y };
	for (let i = 0; i < 400; i++) {
		g.processFrame([idle, idle]);
		const b = S(g).ball;
		if (S(g).events.some((e) => e.k === Ev.wall && e.y < BALL_R * 3)) wall = true;
		if (b.x >= plane && prev.x < plane) {
			const t = (plane - prev.x) / (b.x - prev.x);
			return { y: prev.y + (b.y - prev.y) * t, wall };
		}
		prev = { x: b.x, y: b.y };
	}
	return { y: -1, wall };
}

describe('predictLanding', () => {
	it('matches where the ball actually crosses the plane, straight line', () => {
		const g = new PongGame(still('straight'));
		g.processFrame([idle, idle]);
		Object.assign(S(g).ball, { x: FIELD.w / 2, y: 200, vx: 700, vy: 260 });
		S(g).paddles[1]!.y = g.fullConst!.seats[1]!.len / 2;
		const predicted = predictLanding(S(g), g.fullConst!, 1) * FIELD.h;
		const { y } = crossingY(g, { y: 200, vx: 700, vy: 260 });
		expect(y).toBeGreaterThan(0);
		expect(predicted).toBeCloseTo(y, -1); // within a few units
	});

	it('folds wall bounces in', () => {
		// aimed steeply up: it must bounce off the top wall before reaching the right edge
		const g = new PongGame(still('bounce'));
		g.processFrame([idle, idle]);
		Object.assign(S(g).ball, { x: FIELD.w / 2, y: 300, vx: 600, vy: -900 });
		S(g).paddles[1]!.y = g.fullConst!.seats[1]!.len / 2;
		const predicted = predictLanding(S(g), g.fullConst!, 1) * FIELD.h;
		const { y, wall } = crossingY(g, { y: 300, vx: 600, vy: -900 });
		expect(wall).toBe(true);
		expect(y).toBeGreaterThan(0);
		expect(predicted).toBeCloseTo(y, -1);
	});

	it('reports the current y when the ball is heading away', () => {
		const g = launch('away', 5, { y: 640, vx: -700, vy: 0 });
		expect(predictLanding(S(g), g.fullConst!, 1) * FIELD.h).toBeCloseTo(640);
	});
});

describe('CPU movement', () => {
	it('parks instead of vibrating once it is on the ball', () => {
		const g = launch('park', 5, { y: 450, vx: 700, vy: 0 });
		const moved = axes(g, 120).slice(60);
		expect(moved.every((a) => a === 0)).toBe(true);
	});

	it('never oscillates: at most a handful of direction changes over a long rally', () => {
		for (const seed of ['a', 'b', 'c', 'd']) {
			const g = launch(seed, DEFAULT_CPU_LEVEL, { y: 250, vx: 620, vy: 340 });
			const moved = axes(g, 600).filter((a) => a !== 0);
			let flips = 0;
			for (let i = 1; i < moved.length; i++) if (moved[i] !== moved[i - 1]) flips++;
			// a jittering paddle flips every other frame (hundreds); real play needs only a few
			// per rally, and this run covers ~5 rallies
			expect(flips).toBeLessThan(25);
		}
	});

	it('holds one target for the whole approach — the aim error is not re-rolled per frame', () => {
		const g = launch('steady', 2, { y: 300, vx: 500, vy: 150 });
		run(g, 200);
		const settled = S(g).paddles[1]!.y / FIELD.h;
		// with the ball still incoming, a few more frames must not move it (it has committed)
		run(g, 20);
		expect(Math.abs(S(g).paddles[1]!.y / FIELD.h - settled)).toBeLessThan(0.02);
	});

	it('stays inside the field', () => {
		const g = launch('bounds', 4, { y: 60, vx: 800, vy: -600 });
		run(g, 900);
		const p = S(g).paddles[1]!;
		const half = g.fullConst!.seats[1]!.len / 2;
		expect(p.y).toBeGreaterThanOrEqual(half - 1e-6);
		expect(p.y).toBeLessThanOrEqual(FIELD.h - half + 1e-6);
	});
});

describe('difficulty', () => {
	it('the level table rises monotonically in every dimension', () => {
		for (let l = 2; l <= CPU_LEVELS.length - 1; l++) {
			const prev = cpuTuning(l - 1);
			const cur = cpuTuning(l);
			expect(cur.foresight).toBeGreaterThan(prev.foresight);
			expect(cur.aimError).toBeLessThan(prev.aimError); // better read = smaller error
			expect(cur.reactionFrames).toBeLessThan(prev.reactionFrames);
			expect(cur.speedCap).toBeGreaterThan(prev.speedCap);
			expect(cur.boostChance).toBeGreaterThan(prev.boostChance);
		}
	});

	it('clamps out-of-range and non-finite levels', () => {
		expect(cpuTuning(0)).toBe(cpuTuning(1));
		expect(cpuTuning(99)).toBe(cpuTuning(CPU_LEVELS.length - 1));
		expect(cpuTuning(NaN)).toBe(cpuTuning(DEFAULT_CPU_LEVEL));
	});

	it('a level 5 CPU concedes far fewer goals than a level 1 CPU', () => {
		// same seeds, same serves — the only difference is the brain
		const conceded = (level: number) => {
			let goals = 0;
			for (const seed of ['m1', 'm2', 'm3', 'm4', 'm5', 'm6']) {
				const g = new PongGame(config(seed, level));
				for (let i = 0; i < 3600; i++) g.processFrame([idle, idle]);
				goals += S(g).scores[0]; // balls that got past the CPU's edge
			}
			return goals;
		};
		expect(conceded(5)).toBeLessThan(conceded(1));
	});
});

describe('CPU determinism', () => {
	it('same seed and level replay identically', () => {
		const a = launch('replay', 3, { y: 320, vx: 640, vy: 220 });
		const b = launch('replay', 3, { y: 320, vx: 640, vy: 220 });
		expect(run(a, 400)).toEqual(run(b, 400));
	});

	it('different seeds misjudge the ball differently', () => {
		const shot = { y: 320, vx: 640, vy: 220 };
		const a = launch('seed-a', 2, shot);
		const b = launch('seed-b', 2, shot);
		run(a, 200);
		run(b, 200);
		expect(S(a).paddles[1]!.y).not.toBeCloseTo(S(b).paddles[1]!.y, 1);
	});

	it('the aim error lands where a level-2 read should: off, but not wildly', () => {
		const shot = { y: 320, vx: 640, vy: 220 };
		const misses: number[] = [];
		for (let i = 0; i < 40; i++) {
			const g = launch(`s${i}`, 2, shot);
			const truth = predictLanding(S(g), g.fullConst!, 1);
			run(g, 220);
			misses.push(S(g).paddles[1]!.y / FIELD.h - truth);
		}
		const spread = Math.sqrt(misses.reduce((a, m) => a + m * m, 0) / misses.length);
		expect(spread).toBeGreaterThan(0.01); // it really is random, not perfect
		expect(spread).toBeLessThan(0.35); // and not flailing
	});

	it('the brain is reproducible from the match seed alone', () => {
		const g = new PongGame(config('fixed', 4));
		expect(g.seed).toBe('fixed');
		const h = new PongGame(config('fixed', 4));
		for (let i = 0; i < 50; i++) {
			g.processFrame([idle, idle]);
			h.processFrame([idle, idle]);
		}
		expect(S(g).cpu[1]).toEqual(S(h).cpu[1]);
		expect(S(g).phase).not.toBe(Phase.ended);
	});

	it('a human seat has no brain memory at all', () => {
		const g = new PongGame(config('nomem', 3));
		expect(S(g).cpu[0]).toBeNull();
		expect(S(g).cpu[1]).not.toBeNull();
	});
});
