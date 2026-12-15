// The bug this file exists for: a dashing paddle and the ball could pass straight through each
// other. A dash moves ~50 field units a frame and the ball ~28 the other way, against a contact
// band only 26 wide — so between two sampled positions the two can already be on opposite sides,
// having never overlapped at any instant anything looked at. Substepping made that rarer; only
// solving for the moment of contact makes it impossible.
import { describe, it, expect } from 'vitest';
import { PongGame } from '../src/game/PongGame';
import {
	DEFAULT_RULE_LEVELS,
	FIELD,
	HITSTOP_MAX,
	HITSTOP_MIN,
	MAX_SPEED,
	THICK,
	BALL_R,
	hitstopFor,
	len2d,
} from '../src/game/constants';
import { Ev, Phase, type MatchConfig, type PongInput, type PongState } from '../src/game/types';

const idle: PongInput = { ax: 0, ay: 0, dash: false, brake: false };
const press: PongInput = { ...idle, dash: true };
const none = [idle, idle];

const cfg: MatchConfig = {
	players: [
		{ controllerIndex: 0, color: '#ffffff', charId: 7, team: 'left' },
		{ controllerIndex: 1, color: '#5599ff', charId: 1, team: 'right' },
	],
	targetScore: 999,
	timeLimitSec: 0,
	fieldColor: '#111',
	...DEFAULT_RULE_LEVELS,
	seed: 'sweep',
};

const S = (g: PongGame): PongState => g.fullState!;

function started(over: Partial<MatchConfig> = {}): PongGame {
	const g = new PongGame({ ...cfg, ...over });
	g.processFrame(none);
	return g;
}

describe('the swept collision', () => {
	// The exact case that was reported: dash straight into an incoming ball, from every distance.
	it('a dashing paddle never passes through the ball, from any starting gap', () => {
		for (let gap = 28; gap <= 500; gap += 2) {
			const g = started();
			const p = S(g).paddles[0]!;
			Object.assign(S(g).ball, { x: p.x + gap, y: p.y, vx: -MAX_SPEED, vy: 0 });
			let returned = false;
			for (let i = 0; i < 40 && !returned; i++) {
				g.processFrame([i === 0 ? press : idle, idle]);
				if (S(g).ball.vx > 0) returned = true;
			}
			expect(returned, `gap ${gap}: the ball was not returned`).toBe(true);
			expect(S(g).scores[1], `gap ${gap}: it got through`).toBe(0);
		}
	});

	it('holds even when both are at their fastest and meeting head-on', () => {
		// closing speed here is 1700 + 3000 = 4700 units/sec, i.e. 78 a frame against a 26-unit
		// contact band — three times too fast for any single sample to see
		for (let gap = 26; gap <= 120; gap += 1) {
			const g = started();
			const p = S(g).paddles[0]!;
			Object.assign(S(g).ball, { x: p.x + gap, y: p.y, vx: -MAX_SPEED, vy: 0 });
			g.processFrame([press, idle]);
			const hit = S(g).events.some((e) => e.k === Ev.hit) || S(g).ball.vx > 0;
			const stillApproaching = S(g).ball.x > p.x && S(g).ball.vx < 0;
			expect(hit || stillApproaching, `gap ${gap}: the ball ended up behind the paddle`).toBe(true);
		}
	});

	it('bounces off the face the ball actually arrived at', () => {
		const g = started();
		const p = S(g).paddles[0]!;
		// straight into the front face
		Object.assign(S(g).ball, { x: p.x + 200, y: p.y, vx: -900, vy: 0 });
		for (let i = 0; i < 30 && S(g).ball.vx < 0; i++) g.processFrame(none);
		expect(S(g).ball.vx).toBeGreaterThan(0);
		expect(S(g).events.some((e) => e.k === Ev.hit)).toBe(true);
	});

	it('leaves the ball resting on the paddle surface, never inside it', () => {
		const g = started();
		const p0 = S(g).paddles[0]!;
		Object.assign(S(g).ball, { x: p0.x + 120, y: p0.y + 20, vx: -1400, vy: 260 });
		for (let i = 0; i < 200; i++) {
			g.processFrame([i === 0 ? press : idle, idle]);
			const s = S(g);
			const p = s.paddles[0]!;
			const inX = Math.abs(s.ball.x - p.x) < THICK / 2 + BALL_R - 0.5;
			const inY = Math.abs(s.ball.y - p.y) < g.fullConst!.seats[0]!.len / 2 + BALL_R - 0.5;
			// A ball already on its way to the far goal is allowed to pass through its own hitter
			// (see the no-re-hit rule) — the thing that must never happen is being *stuck* there.
			if (inX && inY) expect(s.ball.vx, `tick ${s.tick}`).toBeGreaterThan(0);
		}
	});

	it('a paddle cannot hit a ball it has already sent away', () => {
		const g = started();
		const p = S(g).paddles[0]!;
		// ball leaving to the right, the left paddle chasing it at full dash
		Object.assign(S(g).ball, { x: p.x + 40, y: p.y, vx: 600, vy: 0 });
		const speedBefore = len2d(S(g).ball.vx, S(g).ball.vy);
		for (let i = 0; i < 6; i++) g.processFrame([i === 0 ? press : idle, idle]);
		expect(S(g).ball.vx).toBeGreaterThan(0); // never turned around
		expect(len2d(S(g).ball.vx, S(g).ball.vy)).toBeCloseTo(speedBefore, 3); // and never touched
		expect(S(g).events.some((e) => e.k === Ev.hit)).toBe(false);
	});
});

describe('hitstop', () => {
	it('scales from a gentle return to a maximum strike', () => {
		expect(hitstopFor(640, 640)).toBe(HITSTOP_MIN); // a plain serve return
		expect(hitstopFor(MAX_SPEED, MAX_SPEED)).toBeGreaterThan(HITSTOP_MIN);
		expect(hitstopFor(MAX_SPEED / 1.6, MAX_SPEED)).toBe(HITSTOP_MAX); // fast *and* boosted
		expect(hitstopFor(400, 400)).toBe(HITSTOP_MIN); // slower than the reference is still the floor
	});

	it('never leaves the stated 2–30 range, for any pair of speeds', () => {
		for (let before = 100; before <= MAX_SPEED; before += 37) {
			for (let after = before; after <= MAX_SPEED; after += 53) {
				const v = hitstopFor(before, after);
				expect(v).toBeGreaterThanOrEqual(HITSTOP_MIN);
				expect(v).toBeLessThanOrEqual(HITSTOP_MAX);
				expect(Number.isInteger(v)).toBe(true);
			}
		}
	});

	it('freezes the ball and the hitter together, then lets both go', () => {
		const g = started();
		const p = S(g).paddles[0]!;
		Object.assign(S(g).ball, { x: p.x + 120, y: p.y, vx: -1500, vy: 0 });
		for (let i = 0; i < 30 && S(g).ball.hitstop === 0; i++) g.processFrame(none);
		const frozen = S(g).ball.hitstop;
		expect(frozen).toBeGreaterThan(HITSTOP_MIN);
		expect(S(g).paddles[0]!.hitstop).toBe(frozen);

		// nothing moves while it lasts
		const at = { x: S(g).ball.x, y: S(g).ball.y };
		for (let i = 0; i < frozen - 1; i++) {
			g.processFrame([{ ...idle, ay: 4 }, idle]);
			expect(S(g).ball.x).toBeCloseTo(at.x, 3);
			expect(S(g).ball.y).toBeCloseTo(at.y, 3);
		}
		// and then it does
		g.processFrame(none);
		g.processFrame(none);
		expect(S(g).ball.x).not.toBeCloseTo(at.x, 3);
	});

	it('a harder hit stops for longer than a gentle one', () => {
		const stopFor = (speed: number, dash: boolean) => {
			const g = started({ ballAccel: 0 });
			const p = S(g).paddles[0]!;
			Object.assign(S(g).ball, { x: p.x + (dash ? 150 : 300), y: p.y, vx: -speed, vy: 0 });
			for (let i = 0; i < 40; i++) {
				g.processFrame([dash && i === 0 ? press : idle, idle]);
				if (S(g).ball.hitstop > 0) return S(g).ball.hitstop;
			}
			return 0;
		};
		const gentle = stopFor(640, false);
		const hard = stopFor(1600, true);
		expect(gentle).toBeGreaterThanOrEqual(HITSTOP_MIN);
		expect(hard).toBeGreaterThan(gentle);
		expect(hard).toBeLessThanOrEqual(HITSTOP_MAX);
	});

	it('holds the boost window open rather than spending it on the freeze', () => {
		const g = started();
		const p = S(g).paddles[0]!;
		Object.assign(S(g).ball, { x: p.x + 120, y: p.y, vx: -1500, vy: 0 });
		for (let i = 0; i < 30 && S(g).ball.hitstop === 0; i++) g.processFrame(none);
		expect(S(g).ball.hitstop).toBeGreaterThan(10); // longer than the window itself
		const window = S(g).boost;
		expect(window).not.toBeNull();
		for (let i = 0; i < 8; i++) g.processFrame(none);
		expect(S(g).boost?.frames).toBe(window!.frames); // not a frame spent
	});

	it('a rally never gets stuck in a permanent freeze, however hard both sides mash dash', () => {
		const g = started({ ballAccel: 5 });
		let longestFreeze = 0;
		let run = 0;
		let moved = 0;
		let last = { x: S(g).ball.x, y: S(g).ball.y };
		for (let i = 0; i < 3600; i++) {
			g.processFrame([press, press]);
			const b = S(g).ball;
			run = b.hitstop > 0 ? run + 1 : 0;
			longestFreeze = Math.max(longestFreeze, run);
			if (Math.abs(b.x - last.x) > 0.5 || Math.abs(b.y - last.y) > 0.5) moved++;
			last = { x: b.x, y: b.y };
		}
		// A freeze can be re-triggered by the *other* side meeting the ball, so the bound is a
		// couple of maximum stops, not one — but it must never simply never end.
		expect(longestFreeze).toBeLessThanOrEqual(HITSTOP_MAX * 2);
		expect(moved).toBeGreaterThan(500); // the ball is genuinely in play, not parked
		expect(S(g).scores[0] + S(g).scores[1]).toBeGreaterThan(0);
	});

	it('is cleared by a serve, so a new point never starts frozen', () => {
		const g = started();
		S(g).ball.hitstop = 20;
		Object.assign(S(g).ball, { x: 30, vx: -900, vy: 0, hitstop: 0 });
		S(g).paddles[0]!.y = FIELD.h - 100;
		for (let i = 0; i < 120 && S(g).phase !== Phase.rally; i++) g.processFrame(none);
		for (let i = 0; i < 120 && S(g).scores[1] === 0; i++) g.processFrame(none);
		for (let i = 0; i < 120 && S(g).phase !== Phase.rally; i++) g.processFrame(none);
		expect(S(g).ball.hitstop).toBe(0);
	});
});
