// Physical constants and the rule-level → field-units tables.
//
// Its own file because both the simulation (`PongGame`) and the AI (`ai`) need them, and having
// one import the other would make the two mutually dependent for the sake of a few numbers.
//
// ## `// **tuning**`
//
// Every number or formula that exists to be *felt* rather than to be correct carries that marker,
// here and in `characters.ts`, `venues.ts`, `ai.ts` and `PongGame.ts`. `grep -rn '\*\*tuning\*\*' src/`
// is the whole list, and it is the fastest way to find "how long is a paddle", "how quickly does
// the field close up", "how long does a hit freeze for" without reading the simulation.
//
// The marker means: **changing this changes how the game feels and nothing else breaks.** It is
// deliberately not on the things that only look like dials — `FIELD`, `DT`, `len2d` — because
// those are contracts (aspect ratio, the fixed step, determinism) and moving them breaks the
// rollback hash, not the feel.

/** 16:9 playfield, in field units. Everything in the simulation is measured in these. */
export const FIELD = { w: 1600, h: 900 } as const;
/** Paddle thickness. */
export const THICK = 24;
/** Ball radius. */
export const BALL_R = 14;
/** Fixed simulation step. The presentation layer's accumulator feeds exactly this. */
export const DT = 1 / 60;

//the rule tables============================================================= **tuning**
//
// Rule levels → field units. Index 0 of the 1..5 tables is never read (levels start at 1);
// BALL_ACCEL is the exception — it starts at level 0, which means "no speed-up at all".
// The DEFAULT_RULE_LEVELS entry of each table is exactly the value this game shipped with
// before the rules screen gained these rows, so the defaults play identically.

/** **tuning** — how much of its edge a paddle covers, as a fraction of field height, per level. */
export const PADDLE_LEN = [0, 0.13, 0.2, 0.27, 0.34, 0.42];
/**
 * **tuning** — the match-wide paddle-speed rule, as a **multiplier on the character's own speed**.
 *
 * It used to be the absolute speed; a character table makes that the wrong shape — a rule that
 * sets everyone to the same number erases the characters it is applied to. So it scales instead:
 * "let us play a slower game tonight" is a rule, "how fast am I" is who you picked.
 *
 * Level 2 is 1.0 on purpose. It was the default before, so a saved setting keeps meaning what it
 * meant, and every other level scales by exactly the ratio it used to.
 */
export const PADDLE_SPEED = [0, 0.739, 1, 1.304, 1.696, 2.174];
/** **tuning** — serve speed per level. */
export const SERVE_SPEED = [0, 420, 520, 640, 800, 990];
/** **tuning** — per-hit speed gain per level. */
export const BALL_ACCEL = [1, 1.015, 1.03, 1.05, 1.08, 1.12];

//ball and the post-hit window=============================================== **tuning**

export const MAX_SPEED = 1700;
export const MIN_SPEED = 320;
export const GOAL_PAUSE_TICKS = 45;
/** How much of a moving paddle's velocity is handed to the ball. */
export const MOTION_TRANSFER = 0.55;
/** Frames after a hit during which the hitter may boost or brake the ball. */
export const BOOST_WINDOW = 10;
export const BOOST_MAX = 0.6; // +60% speed when confirming immediately
export const BRAKE_MAX = 0.45; // −45% speed when cancelling immediately

//dash======================================================================= **tuning**
//
// The boost button gained a second job. It always dashes the paddle — a short, fixed-direction
// lunge — and, if it happens to land inside the post-hit window, it still boosts the ball as it
// always did. One button, two effects, and the acceleration is finally *visible*, because the
// paddle physically threw itself forward.
//
// The cost is paid afterwards: `recoverFrames` in which the paddle is a statue. Frozen, not
// slowed — a punishable opening the opponent can see, rather than a mushy penalty they cannot.

/** Extra ball speed from being struck by a dashing paddle. Scaled by the seat's `power`. */
export const DASH_HIT = 1.35;

//hitstop=================================================================== **tuning**
//
// The impact freeze a fighting game uses: on a hit, both the ball and the paddle that hit it
// stop dead for a few frames while the renderer shakes them. It is the cheapest way to make a
// hit *feel* like it happened — the eye reads the pause as force, and the pause is also what
// gives the player time to see what just occurred before the ball is gone again.
//
// How long is a function of the two things the player can influence: how fast the ball is
// leaving, and how much of that speed the hit just added. A gentle return off a serve is the
// floor; a dash strike on a boosted rally ball at the speed cap is the ceiling.

// Measured pacing, so these can be tuned from a number rather than a hunch: with two level-4
// CPUs the ball spends roughly **40% of a rally frozen**. That is not the formula misbehaving —
// motion transfer pushes the ball to `MAX_SPEED` within about four hits and it stays there, so
// nearly every hit is a "fast" one. If that reads as too heavy in play, the two dials are
// `HITSTOP_MAX` (how long the hardest hit lasts) and `HITSTOP_SPEED_WEIGHT` (how much of the
// answer is raw speed rather than the speed just gained).
export const HITSTOP_MIN = 2;
export const HITSTOP_MAX = 30;
/** Ball speed below which a hit is worth the minimum — roughly a default serve. */
export const HITSTOP_SPEED_REF = 640;
/** The relative speed gain that counts as full strength: an immediate boost is +60%. */
export const HITSTOP_GAIN_REF = 0.6;
/** How much of the total is raw speed rather than the gain. */
export const HITSTOP_SPEED_WEIGHT = 0.7;

/** Shake radius while frozen, in field units — furthest at full hitstop, least as it runs out. */
export const HITSTOP_SHAKE_NEAR = 4;
export const HITSTOP_SHAKE_FAR = 16;

/**
 * **tuning** — frames of hitstop for a hit that took the ball from `before` to `after` units/sec.
 *
 * Deliberately not a function of *who* hit it: a character's `power` already changed `after`, so
 * counting it again here would pay the same difference twice.
 */
export function hitstopFor(before: number, after: number): number {
	const fast = clamp((after - HITSTOP_SPEED_REF) / (MAX_SPEED - HITSTOP_SPEED_REF), 0, 1);
	const gain = clamp((after / Math.max(before, 1) - 1) / HITSTOP_GAIN_REF, 0, 1);
	const t = clamp(fast * HITSTOP_SPEED_WEIGHT + gain * (1 - HITSTOP_SPEED_WEIGHT), 0, 1);
	return Math.round(HITSTOP_MIN + (HITSTOP_MAX - HITSTOP_MIN) * t);
}

//paddle-hit explosion======================================================= **tuning**
//
// Fire, in `render.ts`. `size` (1 = a normal hit, 2 = a dash hit — the same `power` signal
// `Ev.hit` already carries) is the only thing the state stores; how long it lives is a pure
// function of that, same style as `hitstopFor()`.

export const EXPLOSION_FRAMES_BASE = 15;
export const EXPLOSION_FRAMES_PER_SIZE = 6;

/** **tuning** — how many frames a size-`size` explosion's fire lasts. */
export function explosionFramesFor(size: number): number {
	return Math.round(EXPLOSION_FRAMES_BASE + EXPLOSION_FRAMES_PER_SIZE * Math.max(0, size - 1));
}

//the centre strip========================================================== **tuning**
//
// The field is three zones, not two: left, right, and a neutral strip down the middle that no
// paddle may enter. The strip does two jobs at once.
//
// It **widens as the clock runs down**, so both sides lose ground together, rallies shorten and
// a timed match cannot end in a stalemate — a gameplay clock rather than a HUD one. (With no
// time limit set there is nothing to count down, so it stays at its opening width.)
//
// And it **sits off-centre according to the score, giving the leader the smaller half**. The
// side that is ahead has less room to cover, which is a handicap, not a reward: it keeps a
// runaway lead catchable without ever taking a point back. `MAX_SHIFT` caps how lopsided it can
// get, and `rules.lineBias` scales the whole effect (level 0 = the strip never moves at all).

/** Opening width of the strip, as a fraction of field width. */
export const BAND_BASE = 0.1;
/** Width the strip reaches as a timed match runs out. */
export const BAND_MAX = 0.3;
/** Fraction of the playable width one goal of lead costs the leader. */
export const SHIFT_PER_POINT = 0.025;
/** Cap on that shift — five goals of lead and it stops moving. */
export const MAX_SHIFT = 0.12;
/** `rules.lineBias` 0..5 → multiplier on {@link SHIFT_PER_POINT}. 0 = the strip stays centred. */
export const LINE_BIAS = [0, 0.4, 0.7, 1, 1.4, 1.8];

/**
 * The playfield colour a fresh install starts on — the first entry of `venues.ts`.
 *
 * The hex lives here and not there because `settings.ts` needs it, and `venues.ts` needs `t2` to
 * name its entries, which pulls in `i18n`, which reads `settings`. One string on this side of the
 * line is all it takes to keep that import circle open.
 */
export const DEFAULT_FIELD_COLOR = '#0b1026';

/** **tuning** — the level each rule starts at; what a fresh install plays with. */
export const DEFAULT_RULE_LEVELS = {
	ballSpeed: 3,
	paddleSpeed: 2,
	paddleLen: 2,
	ballAccel: 0,
	lineBias: 3,
} as const;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Read a tuning table by level, tolerating an out-of-range (or missing) level. */
export const byLevel = (table: readonly number[], level: number, fallback: number, min = 1): number =>
	table[clamp(Math.round(Number.isFinite(level) ? level : fallback), min, table.length - 1)] as number;

/**
 * Length of a vector, without `Math.hypot`.
 *
 * `hypot` is not specified to a particular result by ECMAScript — two engines may return
 * different last bits, which is exactly the kind of difference a rollback netcode turns into a
 * desync. `Math.sqrt` *is* specified (IEEE-754 correctly rounded), so this is the deterministic
 * spelling of the same idea.
 */
export const len2d = (x: number, y: number): number => Math.sqrt(x * x + y * y);
