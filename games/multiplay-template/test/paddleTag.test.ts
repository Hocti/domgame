// The in-canvas tag exists under a rule (games/AGENTS.md): position-linked, display-only, and
// unable to affect the simulation. "Display-only" is the part a future change could break without
// anything looking wrong, so it is held here.
import { describe, it, expect } from 'vitest';
import { PaddleTag, makeTagOverlay } from '../src/game/PaddleTag';
import { PongGame } from '../src/game/PongGame';
import { DEFAULT_RULE_LEVELS, FIELD } from '../src/game/constants';
import { hashState } from 'utils/state';
import type { MatchConfig, PongInput } from '../src/game/types';

const idle: PongInput = { ax: 0, ay: 0, dash: false, brake: false };
const cfg: MatchConfig = {
	players: [
		{ controllerIndex: 0, color: '#ffffff', charId: 7, team: 'left' },
		{ controllerIndex: 1, color: '#5599ff', charId: 1, team: 'right' },
	],
	targetScore: 999,
	timeLimitSec: 0,
	fieldColor: '#111',
	...DEFAULT_RULE_LEVELS,
	seed: 'tags',
};

const game = () => {
	const g = new PongGame(cfg);
	g.processFrame([idle, idle]);
	return g;
};

describe('PaddleTag', () => {
	it('is invisible to hit testing, root and children alike', () => {
		const overlay = makeTagOverlay();
		const g = game();
		const tag = new PaddleTag(g.fullConst!.seats[0]!);
		overlay.addChild(tag as never);

		expect(overlay.eventMode).toBe('none');
		expect(overlay.interactiveChildren).toBe(false);
		expect(tag.eventMode).toBe('none');
		expect(tag.interactiveChildren).toBe(false);
		for (const child of tag.children) expect(child.eventMode).toBe('none');
	});

	it('rides on top of its paddle, in field units', () => {
		const g = game();
		const seat = g.fullConst!.seats[0]!;
		const tag = new PaddleTag(seat);
		const p = { ...g.fullState!.paddles[0]!, x: 300, y: 500 };
		tag.update(p, seat.len / 2);
		expect(tag.position.x).toBe(300);
		expect(tag.position.y).toBeLessThan(500 - seat.len / 2); // above the paddle, never over it
	});

	it('shows a draining recovery bar only while frozen', () => {
		const g = game();
		const seat = g.fullConst!.seats[0]!;
		const tag = new PaddleTag(seat);
		const base = g.fullState!.paddles[0]!;

		// child order is documented on the class: 0 = bar background, 1 = bar fill, 2 = caption
		const [barBg, fill] = tag.children;

		tag.update({ ...base, freeze: 0 }, seat.len / 2);
		expect(barBg!.visible).toBe(false); // nothing to say while the paddle is free
		expect(fill!.visible).toBe(false);

		tag.update({ ...base, freeze: seat.recoverFrames }, seat.len / 2);
		expect(barBg!.visible).toBe(true);
		expect(fill!.scale.x).toBeCloseTo(1, 2);

		// half recovered = half a bar
		tag.update({ ...base, freeze: Math.round(seat.recoverFrames / 2) }, seat.len / 2);
		expect(fill!.scale.x).toBeGreaterThan(0.4);
		expect(fill!.scale.x).toBeLessThan(0.6);
	});

	it('cannot touch the simulation — updating a tag leaves the frame identical', () => {
		const g = game();
		const seat = g.fullConst!.seats[0]!;
		const tag = new PaddleTag(seat);
		const before = hashState(g.fullState);
		for (let i = 0; i < 20; i++) tag.update(g.fullState!.paddles[0]!, seat.len / 2);
		expect(hashState(g.fullState)).toBe(before);
		expect(g.fullState!.paddles[0]!.y).toBeLessThanOrEqual(FIELD.h);
	});
});
