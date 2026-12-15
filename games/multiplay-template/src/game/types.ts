// Pure Pong types. This whole `src/game/` folder is the replaceable "game" — a fork
// swaps it (and the game screens) for its own logic while keeping the template infra.
//
// There are two vocabularies here and they are deliberately not the same one:
//
//   * `MatchConfig` / `MatchRules` / `PlayerSetup` — what the **UI** decided. Levels (1..5),
//     colours, `controllerIndex`, `Team` as a word. Screens build these.
//   * `PongConst` / `PongState` / `PongInput` — what the **simulation** runs on. Field units,
//     resolved numbers, teams and phases as small integers, and nothing that differs between
//     two machines playing the same match. `matchSetup`/`PongGame` translate one into the other.
//
// The wall between them is what makes rollback possible: a snapshot is `PongState`, and two
// machines can compare theirs bit for bit without ever agreeing on which gamepad is plugged in.


// Team Pong: two sides (left / right), 1–3 paddles each, 1–4 players total. A player's
// paddle defends their team's edge; multiple paddles on one side move independently.
export type Team = 'left' | 'right';

/** The simulation's team: `0` = left, `1` = right. Index into `PongState.scores`. */
export type TeamIdx = 0 | 1;

export const teamIdx = (t: Team): TeamIdx => (t === 'left' ? 0 : 1);
export const teamName = (i: TeamIdx): Team => (i === 0 ? 'left' : 'right');

//the UI's vocabulary=========================================================

export type PlayerSetup = {
	controllerIndex: number;
	color: string;
	team: Team;
	cpu?: boolean; // driven by the built-in AI instead of a controller
	/** Accent stroke around this paddle only — cosmetic, defaults to none. */
	edgeColor?: string;
	/**
	 * Which of the eight characters this seat picked — the same number as the palette index, so
	 * "the colour you chose" and "who you are" are one decision. Undefined falls back to matching
	 * {@link PlayerSetup.color} against the roster, then to the baseline character.
	 */
	charId?: number;
	/**
	 * Per-paddle override of MatchRules.paddleLen; undefined = use the match-wide level. This is
	 * a handicap dial: paddle length is the one axis characters do *not* differ on, which is
	 * exactly what makes it the right place to even out a mismatched game.
	 */
	paddleLenLevel?: number;
	/** Per-seat CPU difficulty override; undefined = MatchConfig.cpuLevel / the global setting. Ignored for a human seat. */
	cpuLevel?: number;
};

/**
 * Everything the rules screen decides, independent of who is playing. The tuning fields are
 * *levels*, not physical values — `PongGame` owns the tables that turn a level into field
 * units, so the UI never has to know what "640 px/s" means.
 */
export type MatchRules = {
	targetScore: number;
	timeLimitSec: number; // 0 = unlimited
	fieldColor: string;
	ballSpeed: number; // 1..5 — serve speed
	paddleSpeed: number; // 1..5 — how fast a paddle travels
	paddleLen: number; // 1..5 — paddle length
	ballAccel: number; // 0..5 — speed gained per paddle hit; 0 = none
	/** 0..5 — how far the score pushes the neutral strip off centre. 0 = it never moves. */
	lineBias: number;
};

export type MatchConfig = MatchRules & {
	players: PlayerSetup[]; // 1..4, at least one per team
	/**
	 * Seeds every random decision in the match — serve angles and the CPU's judgement. Any
	 * string works; the same one always plays out the same way, which is what a replay (or, one
	 * day, both sides of a netplay match) needs. Omitted = a fresh seed per match.
	 */
	seed?: string;
	/** CPU skill 1..5 for every AI paddle in this match; from Settings (see store/settings.ts). */
	cpuLevel?: number;
};

export type MatchResult = { config: MatchConfig; scores: Record<Team, number>; winner: Team | 'draw' };

//the simulation's vocabulary=================================================

/**
 * One seat's fixed facts. Everything a paddle needs that cannot change mid-match, resolved from
 * the rule levels once when the match starts, so the per-frame loop never reads a lookup table.
 *
 * `controllerIndex` is deliberately **not** here. "Which pad drives this seat" is a fact about
 * one living room, not about the match: two machines playing the same game hold different
 * values, so putting it in the constants would make their const hashes disagree forever.
 */
export type SeatConst = {
	team: TeamIdx;
	cpu: boolean;
	/** Index into `CHARACTERS` — for the stat panel and the in-field tag, never for the physics. */
	charId: number;
	cpuLevel: number; // only meaningful when `cpu`
	len: number; // paddle length, field units
	speedX: number; // field units / sec, sideways
	speedY: number; // field units / sec
	dashSpeed: number; // field units / sec while dashing
	dashDist: number; // how far one dash travels, field units
	recoverFrames: number; // frozen for this long once the dash ends
	/**
	 * How hard this seat's *accelerations* hit — a dash strike and a boost-window press. It
	 * deliberately does not touch an ordinary return: a character does not get to hit a plain
	 * ball harder, only to put more into the moments they spend something to create. 1 = standard.
	 */
	power: number;
	color: string; // presentation, but kept here so the renderer needs no second table
	edgeColor?: string;
	label: string; // 'P1' / 'CPU' — the in-field tag's text
};

/** The whole match as numbers. Sent once; never changes; identical on every machine. */
export type PongConst = {
	seed: string;
	field: { w: number; h: number };
	rules: MatchRules;
	// resolved from the rule levels at kick-off
	serveSpeed: number;
	ballAccel: number;
	ballR: number;
	paddleThick: number;
	/** The neutral centre strip's geometry, resolved from the rules once — see `updateLine`. */
	line: { biasPerPoint: number; maxShift: number; bandBase: number; bandMax: number };
	seats: SeatConst[]; // index = seat index = input index
};

/** `serve | rally | goal | ended` as integers — small in JSON, stable in a hash. */
export const Phase = { serve: 0, rally: 1, goal: 2, ended: 3 } as const;
export type PhaseId = (typeof Phase)[keyof typeof Phase];

/**
 * Something that happened during one frame, for the presentation layer to react to.
 *
 * Events live **in the state**, not on the game object, for two reasons. A frame can produce
 * several of them at once (a hit, a dash and a goal), which a single `lastEvent` field cannot
 * hold. And being in the state puts them in the hash: if two machines disagree about whether
 * the ball touched a paddle, that is a desync alarm rather than a quiet divergence.
 *
 * `k` is a number rather than a string so the whole array stays cheap to clone and hash.
 */
export const Ev = { hit: 0, wall: 1, score: 2, boost: 3, dash: 4, dashWall: 5 } as const;

export type FrameEvent =
	| { k: typeof Ev.hit; seat: number; x: number; y: number; power: number }
	| { k: typeof Ev.wall; x: number; y: number }
	| { k: typeof Ev.score; team: TeamIdx }
	| { k: typeof Ev.boost; seat: number; up: boolean }
	| { k: typeof Ev.dash; seat: number }
	| { k: typeof Ev.dashWall; seat: number };

export type PaddleState = {
	/** Centre of the paddle, field units. (The old model stored a normalized position on an edge.) */
	x: number;
	y: number;
	/** Last frame's centre — a moving paddle steers and speeds up the ball. */
	px: number;
	py: number;
	/** Dash in progress: a fixed direction and how many frames are left of it. */
	dash: { dx: number; dy: number; frames: number } | null;
	/** > 0 = recovering from a dash: input ignored, no new dash, still hittable. */
	freeze: number;
	/**
	 * Impact freeze — the fighting-game "hitstop". Counts down a frame at a time and, while it
	 * lasts, this paddle does nothing at all: no movement, no dash progress, no recovery ticking.
	 * The renderer shakes it instead. See `constants.ts` for how long a hit is worth.
	 */
	hitstop: number;
};

/**
 * One paddle-hit explosion, index-stable: slot `i` always belongs to paddle `i`, so a new hit on
 * that paddle simply overwrites its own slot rather than searching for a free one.
 *
 * Deliberately thin. `totalFrames` (lifespan) and the render layer's particle scatter are pure
 * functions of these fields computed at draw time (see `render.ts`), so they never need to be
 * stored or quantized — the same style as `hitstopFor()` deriving hitstop from speed rather than
 * counting it down in the state. `dx`/`dy` (not a stored angle) because the simulation may not
 * call `Math.atan2` — see `tables.ts`'s header — so the direction is kept as the ball's own
 * post-hit velocity components, already computed, already deterministic.
 */
export type ExplosionSlot = { active: boolean; startFrame: number; x: number; y: number; dx: number; dy: number; size: number };

export type BallState = {
	x: number;
	y: number;
	vx: number;
	vy: number;
	/** Impact freeze — see {@link PaddleState.hitstop}. The ball stops dead where it was struck. */
	hitstop: number;
};

/**
 * A CPU seat's memory between frames.
 *
 * It has to be *in the state*: a CPU seat sends no input over the network (both machines run the
 * same brain off the same seed), so if its memory lived outside the snapshot, a rollback would
 * rewind the world and leave the AI's plans behind — and the two machines would drift apart with
 * nothing in the hash to notice it.
 *
 * What is *not* here is a generator. A brain's random numbers are derived from the match seed, the
 * seat and the frame number (`game/random.ts`), so there is no stream to carry and no stream to
 * get out of step.
 */
export type CpuMemory = {
	/** Where it is heading, normalized down the field (0..1). */
	target: number;
	/** Fixed for one approach: how far off it read the landing spot. */
	aimError: number;
	/** Tick it may first act on a new read, and tick of the next re-read. */
	actAt: number;
	nextRead: number;
	/** Sign of `ball.vx` last tick — a flip starts a new approach. */
	lastDir: number;
	/** Schmitt trigger: parked and ignoring small errors. */
	parked: boolean;
	/** Decided once per boost window so the answer cannot flicker frame to frame. */
	boostAt: number;
	windowOpen: boolean;
	/** Drawn once per approach: whether this CPU intends to dash for this ball. */
	dashRoll: boolean;
	/** A serve starts a new approach even if the ball leaves the same way it came. */
	lastPhase: PhaseId;
};

/** Everything that changes. One of these per frame is a complete, replayable snapshot. */
export type PongState = {
	/**
	 * **The frame number, and the match's only clock.** 0 at kickoff, +1 in exactly one place
	 * (`PongGame`'s `step`), and frozen while the match is paused — a paused match simulates
	 * nothing, so there is no frame to count. It is not a diagnostic: every random draw in the
	 * match is derived from it (`game/random.ts`), and it is the number peers name to each other
	 * when they synchronise (`MatchSession`), so two machines disagreeing about it is not a
	 * cosmetic difference — it is two different matches.
	 */
	tick: number;
	phase: PhaseId;
	timeLeftSec: number;
	/** Counts down the pause after a goal; was a private field on the old match object. */
	goalTimer: number;
	scores: [number, number];
	lastGoal: -1 | TeamIdx; // -1 = nobody has scored yet
	winner: -1 | TeamIdx | 2; // -1 = still playing, 2 = draw
	ball: BallState;
	paddles: PaddleState[];
	/** The neutral strip no paddle may enter: centre `x`, half-width `half`. */
	line: { x: number; half: number };
	/** The post-hit window in which the hitter may boost or brake the ball. */
	boost: { seat: number; frames: number } | null;
	/** Index = seat; `null` for a human seat, so the array stays dense and index-stable. */
	cpu: (CpuMemory | null)[];
	/** Index = seat — see {@link ExplosionSlot}. Fixed-size, like `paddles`, so the quantize/hash
	 *  shape never changes; a rollback correction is just `restore()` putting different bytes in
	 *  the same slots, exactly like it already does for ball position. */
	explosions: ExplosionSlot[];
	/** Cleared at the top of every frame — see {@link FrameEvent}. */
	events: FrameEvent[];
};

/**
 * One seat's input for one frame.
 *
 * The axes are **integers −4..4**, not floats. Two machines never read the same value off an
 * analogue stick, but they must agree on the input exactly, because the input is the thing that
 * gets sent. Quantising in `inputAdapter` (locally, before the simulation sees it) is what makes
 * that agreement possible; nine steps is already finer than a thumb can hold, and a d-pad only
 * ever produces −4 / 0 / 4. It also packs into 10 bits for the wire.
 */
export type PongInput = { ax: number; ay: number; dash: boolean; brake: boolean };

export const IDLE_INPUT: PongInput = { ax: 0, ay: 0, dash: false, brake: false };
