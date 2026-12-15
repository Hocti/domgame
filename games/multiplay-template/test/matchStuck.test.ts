// @vitest-environment node
//
// The two ways a match used to stop for good, and the one repair that gets it going again.
//
// **1. A repair only one machine took.** The host answered a guest's "I am out of step" privately,
// with the newest checkpoint it happened to be holding — a frame in the host's own past, which the
// host does *not* move onto. The guest jumps backwards alone; once it lands further back than the
// input packets still repeat, neither machine can ever satisfy the other's `have()` again and both
// sit waiting for the other for the rest of the match. The repair is now match-wide, which is what
// these tests pin: the wire says `resync`, and the host lands on the frame it published.
//
// **2. Nothing noticing.** Waiting for a peer's input is not an error state to anybody, so a match
// that had stopped stayed stopped until a player pressed pause and resume by hand. `noteStalled` is
// the watchdog, and the forced resync is what that hand was doing.
import { describe, it, expect, vi } from 'vitest';
import { MatchSession, RESYNC_COOLDOWN_MS, seatOwners, type MatchLink } from '@domgame-netkit/netplay';
import { STALL_STUCK_MS } from '../src/net/netDiag';
import { matchObserver } from '../src/net/matchObserver';
import { PongGame } from '../src/game/PongGame';
import type { SessionClock } from '@domgame-netkit/framesync';
import type { MatchConfig, PongInput, PongState } from '../src/game/types';
import { pongMatchGame } from '../src/game/matchGame';

const CH_INPUT = 0;
const CH_CONTROL = 1;
const CH_BULK = 2;

/**
 * A room whose packets take `latency` pumps to arrive, and a record of what crossed it.
 *
 * Delivery is driven by {@link pump} rather than by a timer: what is under test is an exchange
 * measured in frames, and a wall-clock delay would make the test both slow and flaky about the one
 * number that matters.
 */
function room(ids: string[], latency = 0) {
	const boxes = new Map<string, ((from: string, ch: number, data: Uint8Array) => void)[]>();
	const sent: { from: string; ch: number; text: string }[] = [];
	let now = 0;
	const queue: { at: number; to: string; from: string; ch: number; data: Uint8Array }[] = [];
	const links: Record<string, MatchLink> = {};
	for (const id of ids) {
		boxes.set(id, []);
		links[id] = {
			selfId: id,
			unreliableOk: true,
			maxUnreliableBytes: 1200,
			send: (to, ch, data) => {
				// Input is binary and there is one every frame; the two reliable lanes are JSON and are
				// the only ones any assertion here reads.
				if (ch !== CH_INPUT) sent.push({ from: id, ch, text: new TextDecoder().decode(data) });
				for (const target of to === 'all' ? ids.filter((x) => x !== id) : [to]) {
					queue.push({ at: now + latency, to: target, from: id, ch, data: data.slice() });
				}
			},
			onMessage: (cb) => {
				boxes.get(id)!.push(cb);
				return () => {};
			},
		};
	}
	const pump = (): void => {
		now++;
		for (let i = 0; i < queue.length;) {
			const packet = queue[i]!;
			if (packet.at > now) {
				i++;
				continue;
			}
			queue.splice(i, 1);
			for (const cb of boxes.get(packet.to) ?? []) cb(packet.from, packet.ch, packet.data);
		}
	};
	return { links, pump, sent };
}

/** Wall clock under the test's control — the watchdog is a duration, so it has to be one. */
function fakeClock(): SessionClock & { advance(ms: number): void } {
	let at = 0;
	return {
		wallNow: () => at,
		monotonicNow: () => at,
		repeat: () => () => {},
		advance(ms) {
			at += ms;
		},
	};
}

const config: MatchConfig = {
	seed: 'stuck-match',
	targetScore: 99, // never ends early and stops the run
	timeLimitSec: 0,
	fieldColor: '#101010',
	ballSpeed: 3,
	paddleSpeed: 3,
	paddleLen: 3,
	ballAccel: 3,
	lineBias: 3,
	players: [
		{ controllerIndex: 0, color: '#f00', team: 'left', charId: 0, cpu: false, paddleLenLevel: 2 },
		{ controllerIndex: -1, color: '#0f0', team: 'right', charId: 1, cpu: false, paddleLenLevel: 2 },
	],
} as MatchConfig;

const IDLE: PongInput = { ax: 0, ay: 0, dash: false, brake: false };
/** Deterministic and deliberately busy — both axes, dashes and brakes. */
function pattern(who: number, frame: number): PongInput {
	const n = frame + who * 37;
	return { ax: ((n * 7) % 9) - 4, ay: ((n * 3) % 9) - 4, dash: n % 23 === 0, brake: n % 31 === 0 };
}

/** Two machines, each with its own engine and session, wired to `links`. */
function match(links: Record<string, MatchLink>, clock?: SessionClock) {
	const owners = seatOwners(['A', 'B'], 0);
	const games = { A: new PongGame(config, 3), B: new PongGame(config, 3) };
	const sessions = {
		A: new MatchSession({
			game: pongMatchGame,
			link: links.A!,
			isHost: true,
			hostId: 'A',
			peerIds: ['A', 'B'],
			owners,
			config,
			clock,
			// The template's dev observer: the STUCK/RESYNC lines asserted below are `netDiag`'s.
			observer: matchObserver,
		}),
		B: new MatchSession({
			game: pongMatchGame,
			link: links.B!,
			isHost: false,
			hostId: 'A',
			peerIds: ['A', 'B'],
			owners,
			config,
			clock,
			observer: matchObserver,
		}),
	};
	/** `MatchRunner.confirmedStates`: the retained window a late checkpoint is compared against. */
	const kept: Record<'A' | 'B', Map<number, PongState>> = { A: new Map(), B: new Map() };
	for (const id of ['A', 'B'] as const) {
		const session = sessions[id];
		const game = games[id];
		session.snapshot(() => ({ frame: game.fullState!.tick, state: game.fullState! }));
		session.onSync((_frame, state) => game.restore(state as PongState));
		// `MatchRunner.wire`'s half, minus the rendering: no rollback engine is armed here, so
		// every recovery is a hard jump and the boolean says so.
		session.configureRecovery({
			stateAt: (frame) => (game.fullState?.tick === frame ? game.fullState : kept[id].get(frame)),
			recover: (checkpoint) => {
				game.restore(checkpoint.state as PongState);
				kept[id].clear();
				return false;
			},
		});
		// Step 2 of the handshake, as `GameScreen.firstUpdated` runs it: a guest acks only once the
		// host's `init` has landed and its game is built. The host has no config to wait for.
		if (id === 'A') session.declareReady();
		else session.onConfig(() => session.declareReady());
	}
	/** One machine's rendered frame: sample, send, and simulate if the frame is complete. */
	const step = (id: 'A' | 'B'): boolean => {
		const session = sessions[id];
		// `GameScreen` holds frame 0 until the host says go (`this.live`), and so must this — a frame
		// run before the barrier opens is a frame nobody sampled for, and that hole is permanent.
		if (session.stage !== 'running') return false;
		const game = games[id];
		const frame = game.fullState!.tick;
		const local = owners.map((owner, seat) => (owner === id ? pattern(seat, frame) : IDLE));
		session.sendLocalInput(frame, local);
		session.flush();
		session.tick();
		if (!session.have(frame)) {
			session.noteStalled(frame);
			return false;
		}
		const state = game.processFrame(session.inputsFor(frame));
		kept[id].set(state.tick, state);
		session.noteProgress();
		return true;
	};
	return { owners, games, sessions, step, kept };
}

/**
 * `ms` pass in which `alive` runs no frame but still answers: the fault the watchdog is for. A
 * machine that says nothing at all is an outage, which a resync cannot repair.
 */
function passTime(clock: { advance(ms: number): void }, alive: { tick(): void }, pump: () => void, ms: number) {
	for (let left = ms; left > 0; left -= 200) {
		clock.advance(Math.min(left, 200));
		alive.tick();
		pump();
	}
}

/** The reasons on every non-routine checkpoint the wire carried, in order. */
function reasons(sent: { ch: number; text: string }[]): string[] {
	return sent
		.filter((packet) => packet.ch === CH_BULK)
		.map((packet) => /"reason":"(\w+)"/.exec(packet.text)?.[1] ?? '?')
		.filter((reason) => reason !== 'periodic');
}

describe('a match that has stopped moving gets itself going again', () => {
	it('a repair one machine asked for moves every machine, and lands them on one state', () => {
		const { links, pump, sent } = room(['A', 'B']);
		const { games, sessions, step, kept } = match(links);
		const runBoth = (n: number) => {
			for (let i = 0; i < n; i++) {
				step('A');
				step('B');
				pump();
			}
		};
		try {
			runBoth(220); // past the host's first periodic checkpoint
			expect(games.A.fullState!.tick).toBeGreaterThan(150);

			// Whatever a real netcode bug would have done to one machine. A score rather than a
			// position, because a goal resets positions and a divergence that heals itself is not one.
			const diverged = games.B.fullState as PongState;
			diverged.scores[0] += 1;
			// Through `restore`, not by poking the object `fullState` hands back: that is a view the
			// next `processFrame` overwrites, so a mutation left in it heals itself one frame later —
			// which is a fine property of the engine and a useless divergence for this test.
			games.B.restore(diverged);
			kept.B.clear();
			expect(games.B.fullState!.scores).not.toEqual(games.A.fullState!.scores);

			const hostFrameBefore = games.A.fullState!.tick;
			runBoth(400); // the disagreement is found, asked about, and repaired

			// The whole of the fix: the answer to "repair me" is a match-wide resync, never the old
			// private `recovery` that moved the asker and left the host where it was.
			expect(reasons(sent)).toContain('resync');
			expect(reasons(sent)).not.toContain('recovery');
			// One match again, and still moving on both machines.
			expect(games.B.fullState!.scores).toEqual(games.A.fullState!.scores);
			expect(games.A.fullState!.tick).toBeGreaterThan(hostFrameBefore);
			expect(games.B.fullState!.tick).toBe(games.A.fullState!.tick);
		} finally {
			sessions.A.dispose();
			sessions.B.dispose();
		}
	});

	it('the host breaks a stall nobody else would have noticed, and says what it saw first', () => {
		const clock = fakeClock();
		const { links, pump, sent } = room(['A', 'B']);
		const { games, sessions, step } = match(links, clock);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const said = () => warn.mock.calls.map((call) => String(call[0]));
		/**
		 * Run A until it can go no further, then hold the clock past the watchdog's window and give
		 * it one more frame — the one that can trip.
		 *
		 * A loop rather than a fixed number of steps because a repair *grants* frames: a resync
		 * re-founds the buffer with a delay's worth of agreed-idle rows, so the machine really does
		 * advance a few frames before it is stuck on the next one.
		 */
		const runToStuck = () => {
			for (let i = 0; i < 40 && step('A'); i++);
			step('A'); // the frame the stall is recorded on
			passTime(clock, sessions.B, pump, STALL_STUCK_MS + 1);
			step('A');
		};
		try {
			for (let i = 0; i < 20; i++) {
				step('A');
				step('B');
				pump();
			}
			// B stops simulating and sends no more input, but is still there — the one failure the
			// input channel cannot tell apart from a peer that is merely waiting. A runs out the
			// input it had already buffered (the delay) and then stops.
			for (let i = 0; i < 20 && step('A'); i++);
			expect(step('A')).toBe(false); // stopped, with nothing in the protocol saying so
			expect(reasons(sent)).toEqual([]); // …and nothing has been done about it yet

			passTime(clock, sessions.B, pump, STALL_STUCK_MS + 1);
			step('A');

			expect(reasons(sent)).toEqual(['resync']);
			const dump = said().find((line) => line.includes('STUCK'));
			expect(dump).toBeDefined();
			// A dump that does not name the seat that is missing, the machine that owes it and how far
			// behind that machine is says nothing a `console.log('stalled')` would not have.
			expect(dump).toContain('seat 1 (B');
			expect(dump).toContain('heads:');
			expect(dump).toMatch(/inputs \d+:/);
			expect(dump).toMatch(/state \d+ \(hash/);
			expect(said().some((line) => line.includes('RESYNC'))).toBe(true);

			// …and not once a frame after that: a hard jump that keeps happening costs more than the
			// stall it repairs.
			warn.mockClear();
			runToStuck();
			expect(said().some((line) => line.includes('RESYNC'))).toBe(false);

			// Once the cooldown is up it may try again — a repair that did not work has to be visible
			// as a repeating line rather than as one line and then silence.
			passTime(clock, sessions.B, pump, RESYNC_COOLDOWN_MS);
			runToStuck();
			expect(said().some((line) => line.includes('RESYNC'))).toBe(true);
		} finally {
			warn.mockRestore();
			sessions.A.dispose();
			sessions.B.dispose();
		}
	});

	it('a stuck guest asks the host rather than re-founding its own timeline', () => {
		const clock = fakeClock();
		const { links, pump, sent } = room(['A', 'B']);
		const { games, sessions, step } = match(links, clock);
		try {
			for (let i = 0; i < 20; i++) {
				step('A');
				step('B');
				pump();
			}
			for (let i = 0; i < 8; i++) step('B');
			const stuckAt = games.B.fullState!.tick;
			step('B');
			expect(games.B.fullState!.tick).toBe(stuckAt);

			passTime(clock, sessions.A, pump, STALL_STUCK_MS + 1);
			step('B');

			expect(
				sent.some(
					(packet) => packet.from === 'B' && packet.ch === CH_CONTROL && packet.text.includes('"t":"z"')
				)
			).toBe(true);
			// And it did *not* move itself: a guest alone in the past is the fault, not the repair.
			expect(games.B.fullState!.tick).toBe(stuckAt);
			expect(sent.filter((packet) => packet.from === 'B' && packet.ch === CH_BULK)).toHaveLength(0);
		} finally {
			sessions.A.dispose();
			sessions.B.dispose();
		}
	});
});
