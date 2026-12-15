// The eight characters — the single source of truth for who you can pick and what they do.
//
// A colour *is* a character. The eight paddle colours were already the one thing every seat
// picks, replicated as `colorIdx` through room and member data, so making them mean something
// costs no new key anywhere: `palette.ts` is now two derived lines, and every screen that
// offered a colour is offering a character without changing a word of its own code.
//
// Five numbers separate them, and none of them touches an ordinary return. A character is not
// allowed to simply hit a plain ball harder — that would be a flat power creep with nothing to
// read or respond to. What they differ in is how they *move*, and how much they get out of the
// moments they spend something to create: `power` scales a dash strike and a boost-window press,
// both of which cost the player either recovery frames or a window they only get after a hit.
//
// This is a plain TypeScript table, not a `ModelLibrary` model set. Eight entries and six
// numbers do not need JSON, inheritance or async loading, and a table is typed, tree-shakeable
// and trivially deterministic. `PongConst.seats` takes resolved numbers, so if a future game
// wants hundreds of characters from data files, only this file changes.

import { t2 } from '../i18n';

export type CharacterStats = {
	/** Also the palette index — `colorIdx` in member data is exactly this. */
	id: number;
	color: string;
	/** The character's name, an i18n key. */
	name: string;
	/** The colour's own name, for the edge-colour picker's option list. */
	colorName: string;
	/** Sideways travel, field units / sec. */
	speedX: number;
	/** Up-and-down travel, field units / sec. */
	speedY: number;
	/** Speed while dashing, field units / sec. */
	dashSpeed: number;
	/** How far one dash carries, field units. */
	dashDist: number;
	/** Frames frozen after a dash ends. Lower is better, which is why the stat panel inverts it. */
	recoverFrames: number;
};

/**
 * **tuning** — the roster. Five numbers per character, and the only place any of them lives.
 *
 * White is the baseline: its `speedY` of 1035 is exactly what every paddle moved at before
 * characters existed, so picking white plays the game as it always did. `characterBudget` below
 * is the guard rail that stops an edit here from quietly producing a strictly better character.
 */
export const CHARACTERS: readonly CharacterStats[] = [
	{
		id: 0,
		color: '#ff5555',
		name: t2('Striker'),
		colorName: t2('Red'),
		speedX: 640,
		speedY: 1150,
		dashSpeed: 3400,
		dashDist: 220,
		recoverFrames: 26,
	},
	{
		id: 1,
		color: '#5599ff',
		name: t2('Guard'),
		colorName: t2('Blue'),
		speedX: 620,
		speedY: 1300,
		dashSpeed: 2700,
		dashDist: 200,
		recoverFrames: 18,
	},
	{
		id: 2,
		color: '#55dd77',
		name: t2('Runner'),
		colorName: t2('Green'),
		speedX: 980,
		speedY: 900,
		dashSpeed: 2800,
		dashDist: 280,
		recoverFrames: 38,
	},
	{
		id: 3,
		color: '#ffcc33',
		name: t2('Flash'),
		colorName: t2('Yellow'),
		speedX: 620,
		speedY: 820,
		dashSpeed: 4300,
		dashDist: 340,
		recoverFrames: 48,
	},
	{
		id: 4,
		color: '#cc66ff',
		name: t2('Trickster'),
		colorName: t2('Purple'),
		speedX: 880,
		speedY: 900,
		dashSpeed: 3300,
		dashDist: 210,
		recoverFrames: 22,
	},
	{
		id: 5,
		color: '#ff8844',
		name: t2('Bruiser'),
		colorName: t2('Orange'),
		speedX: 540,
		speedY: 780,
		dashSpeed: 4000,
		dashDist: 340,
		recoverFrames: 28,
	},
	{
		id: 6,
		color: '#44dddd',
		name: t2('Skimmer'),
		colorName: t2('Cyan'),
		speedX: 1050,
		speedY: 1100,
		dashSpeed: 2300,
		dashDist: 150,
		recoverFrames: 16,
	},
	{
		id: 7,
		color: '#ffffff',
		name: t2('Standard'),
		colorName: t2('White'),
		speedX: 800,
		speedY: 1035,
		dashSpeed: 3000,
		dashDist: 240,
		recoverFrames: 28,
	},
];

/** The character every fallback lands on: the baseline one. */
export const DEFAULT_CHARACTER = 7;

export const characterById = (id: number | undefined): CharacterStats =>
	CHARACTERS[(((id ?? DEFAULT_CHARACTER) % CHARACTERS.length) + CHARACTERS.length) % CHARACTERS.length]!;

/** The character wearing `color`, for callers that only kept the hex string. */
export const characterByColor = (color: string): CharacterStats =>
	CHARACTERS.find((c) => c.color.toLowerCase() === color.toLowerCase()) ?? CHARACTERS[DEFAULT_CHARACTER]!;

/**
 * **tuning** — how hard this character's *accelerations* hit — a dash strike and a boost-window press —
 * relative to the baseline. It falls straight out of `dashSpeed`, which is the point: the one
 * number that says "this character explodes" says it about their movement and about the ball
 * they hit while exploding, so a dash specialist is a dash specialist in both senses at once.
 * A character never gets a bonus on an ordinary return.
 */
export const characterPower = (c: CharacterStats): number =>
	Math.round((c.dashSpeed / CHARACTERS[DEFAULT_CHARACTER]!.dashSpeed) * 100) / 100;

/**
 * **tuning** — a guard rail, not a truth. It exists so that adding a character, or nudging a number, cannot
 * quietly produce one who is simply better than everyone else — a unit test holds every entry
 * inside {@link BUDGET_TOLERANCE} of {@link BUDGET_TARGET}. To make a deliberately stronger
 * character, move the target: the point is that it takes saying so out loud.
 *
 * `dashSpeed` is weighted heavily because it buys two things at once (travel and `power`), and
 * `recoverFrames` is inverted because less of it is better.
 */
export const characterBudget = (c: CharacterStats): number =>
	c.speedX / 100 + c.speedY / 100 + c.dashSpeed / 350 + c.dashDist / 40 + (60 - c.recoverFrames) / 12;

export const BUDGET_TARGET = 35.8;
export const BUDGET_TOLERANCE = 1;

/** Highest value of each stat across the roster — the stat panel's bar scale. */
export const STAT_MAX = {
	speedX: Math.max(...CHARACTERS.map((c) => c.speedX)),
	speedY: Math.max(...CHARACTERS.map((c) => c.speedY)),
	dashSpeed: Math.max(...CHARACTERS.map((c) => c.dashSpeed)),
	dashDist: Math.max(...CHARACTERS.map((c) => c.dashDist)),
	recoverFrames: Math.max(...CHARACTERS.map((c) => c.recoverFrames)),
} as const;
