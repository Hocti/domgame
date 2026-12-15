// The roster is content, and content drifts. These are the guard rails that make a change to it
// deliberate: nobody may be quietly stronger than everyone else, and the baseline character must
// keep playing exactly the way this game played before characters existed.
import { describe, it, expect } from 'vitest';
import {
	BUDGET_TARGET,
	BUDGET_TOLERANCE,
	CHARACTERS,
	DEFAULT_CHARACTER,
	characterBudget,
	characterByColor,
	characterById,
	characterPower,
} from '../src/game/characters';
import { PALETTE, PALETTE_NAMES } from '../src/game/palette';
import { PongGame } from '../src/game/PongGame';
import { DEFAULT_RULE_LEVELS, FIELD } from '../src/game/constants';
import type { MatchConfig } from '../src/game/types';

const cfg = (charId: number, over: Partial<MatchConfig> = {}): MatchConfig => ({
	players: [
		{ controllerIndex: 0, color: PALETTE[charId]!, charId, team: 'left' },
		{ controllerIndex: 1, color: PALETTE[1]!, charId: 1, team: 'right' },
	],
	targetScore: 999,
	timeLimitSec: 0,
	fieldColor: '#111',
	...DEFAULT_RULE_LEVELS,
	seed: 'chars',
	...over,
});

describe('the roster', () => {
	it('has eight characters, ids matching their index', () => {
		expect(CHARACTERS).toHaveLength(8);
		CHARACTERS.forEach((c, i) => expect(c.id).toBe(i));
	});

	it('keeps nobody outside the power budget', () => {
		for (const c of CHARACTERS) {
			const b = characterBudget(c);
			expect(Math.abs(b - BUDGET_TARGET), `${c.name} budget ${b.toFixed(2)}`).toBeLessThanOrEqual(
				BUDGET_TOLERANCE
			);
		}
	});

	it('has no two characters with the same numbers', () => {
		const seen = new Set(
			CHARACTERS.map((c) => `${c.speedX}/${c.speedY}/${c.dashSpeed}/${c.dashDist}/${c.recoverFrames}`)
		);
		expect(seen.size).toBe(CHARACTERS.length);
	});

	it('states every value to at most 3 decimals, so quantisation cannot move them', () => {
		for (const c of CHARACTERS) {
			for (const v of [c.speedX, c.speedY, c.dashSpeed, c.dashDist, c.recoverFrames, characterPower(c)]) {
				expect(Math.round(v * 1000) / 1000).toBe(v);
			}
		}
	});

	it('the baseline character plays exactly as the game did before characters', () => {
		// 1.15 field-heights/sec was the old default paddle speed, and the speed rule's level 2 is
		// now a ×1.0 multiplier, so the two must still meet at the same number.
		expect(CHARACTERS[DEFAULT_CHARACTER]!.speedY).toBeCloseTo(1.15 * FIELD.h);
		expect(characterPower(CHARACTERS[DEFAULT_CHARACTER]!)).toBe(1);
	});
});

describe('palette is derived, not a second source of truth', () => {
	it('mirrors the roster exactly', () => {
		expect(PALETTE).toEqual(CHARACTERS.map((c) => c.color));
		expect(PALETTE_NAMES).toEqual(CHARACTERS.map((c) => c.colorName));
	});

	it('finds a character from a colour, and falls back rather than throwing', () => {
		expect(characterByColor(PALETTE[2]!).id).toBe(2);
		expect(characterByColor('#123456').id).toBe(DEFAULT_CHARACTER);
		expect(characterById(undefined).id).toBe(DEFAULT_CHARACTER);
		expect(characterById(99).id).toBe(99 % CHARACTERS.length);
		expect(characterById(-1).id).toBe(CHARACTERS.length - 1);
	});
});

describe('characters reach the simulation', () => {
	it('a seat gets its character’s own speeds, dash and power', () => {
		const c = new PongGame(cfg(3)).fullConst!;
		const ch = CHARACTERS[3]!;
		expect(c.seats[0]).toMatchObject({
			charId: 3,
			speedX: ch.speedX,
			speedY: ch.speedY,
			dashSpeed: ch.dashSpeed,
			dashDist: ch.dashDist,
			recoverFrames: ch.recoverFrames,
			power: characterPower(ch),
		});
	});

	it('the match-wide speed rule scales the character rather than replacing it', () => {
		const slow = new PongGame(cfg(3, { paddleSpeed: 1 })).fullConst!.seats[0]!;
		const fast = new PongGame(cfg(3, { paddleSpeed: 5 })).fullConst!.seats[0]!;
		expect(fast.speedY / slow.speedY).toBeCloseTo(fast.speedX / slow.speedX, 3);
		// two different characters stay different at every level of the rule
		const other = new PongGame(cfg(6, { paddleSpeed: 5 })).fullConst!.seats[0]!;
		expect(other.speedX).not.toBeCloseTo(fast.speedX);
	});

	it('falls back to matching the colour when no charId is given', () => {
		const c = new PongGame({
			...cfg(0),
			players: [
				{ controllerIndex: 0, color: PALETTE[5]!, team: 'left' },
				{ controllerIndex: 1, color: '#zzz', team: 'right' },
			],
		}).fullConst!;
		expect(c.seats[0]!.charId).toBe(5);
		expect(c.seats[1]!.charId).toBe(DEFAULT_CHARACTER);
	});
});

describe('which character the stat card shows', () => {
	it('prefers a commitment, falls back to the cursor, and has an empty state', async () => {
		const { shownCharacter } = await import('../src/components/CharStats');
		expect(shownCharacter(4, 2)).toBe(4); // decided beats hovering
		expect(shownCharacter(undefined, 2)).toBe(2); // still choosing
		expect(shownCharacter(undefined, undefined)).toBe(-1); // nobody has moved yet
		expect(shownCharacter(undefined, NaN)).toBe(-1); // a bad key is not a character
	});
});
