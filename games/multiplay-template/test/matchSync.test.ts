// Two real engines, one match: does the netcode actually keep two `PongGame`s on the same state?
//
// `PongGame.test.ts` proves the simulation is deterministic given identical inputs, and
// `matchSession.test.ts` proves the protocol hands both machines the same input rows. Neither
// proves the thing a player notices, which is the two of them *together* — the loop `GameScreen`
// runs, with each machine sampling only its own seats and reading everyone else's off the wire.
//
// So this is that loop, twice, over a linked pair of `MatchLink`s, compared by `hashState` every
// frame. A desync fails on the frame it happened rather than at the end, because "they diverged
// somewhere in six hundred frames" is not a debuggable statement.
import { describe, it, expect } from 'vitest';
import { hashState } from 'utils/state';
import { MatchSession, seatOwners, type MatchLink } from '@domgame-netkit/netplay';
import { PongGame } from '../src/game/PongGame';
import type { MatchConfig, PongInput } from '../src/game/types';
import { pongMatchGame } from '../src/game/matchGame';

function room(ids: string[]): Record<string, MatchLink> {
	const boxes = new Map<string, ((from: string, ch: number, data: Uint8Array) => void)[]>();
	const links: Record<string, MatchLink> = {};
	for (const id of ids) {
		boxes.set(id, []);
		links[id] = {
			selfId: id,
			unreliableOk: true,
			maxUnreliableBytes: 1200,
			send: (to, ch, data) => {
				for (const t of to === 'all' ? ids.filter((x) => x !== id) : [to]) {
					for (const cb of boxes.get(t) ?? []) cb(id, ch, data.slice());
				}
			},
			onMessage: (cb) => {
				boxes.get(id)!.push(cb);
				return () => {};
			},
		};
	}
	return links;
}

/** Two humans, one on each machine, and (optionally) a CPU that no packet ever describes. */
function config(cpu: boolean): MatchConfig {
	const players: MatchConfig['players'] = [
		{ controllerIndex: 0, color: '#f00', team: 'left', charId: 0, cpu: false, paddleLenLevel: 2 },
		{ controllerIndex: -1, color: '#0f0', team: 'right', charId: 1, cpu: false, paddleLenLevel: 2 },
	];
	// A CPU seat's input is never sent — the simulation drives it from state off the shared seed,
	// which is exactly the property that makes it a desync risk worth covering here.
	if (cpu) players.push({ controllerIndex: -1, color: '#00f', team: 'left', charId: 2, cpu: true, cpuLevel: 3 });
	return {
		seed: 'shared-seed',
		targetScore: 99, // long enough that nothing ends early and stops the comparison
		timeLimitSec: 0,
		fieldColor: '#101010',
		ballSpeed: 3,
		paddleSpeed: 3,
		paddleLen: 3,
		ballAccel: 3,
		lineBias: 3,
		players,
	} as MatchConfig;
}

/** A deterministic, deliberately busy input pattern — dashes, brakes and both axes. */
function pattern(who: number, frame: number): PongInput {
	const n = frame + who * 37;
	return {
		ax: ((n * 7) % 9) - 4,
		ay: ((n * 3) % 9) - 4,
		dash: n % 23 === 0,
		brake: n % 31 === 0,
	};
}

describe('two engines, one match', () => {
	/**
	 * Run both machines for `frames` frames of the *game screen's* loop, in the same order it
	 * runs them: sample, send, flush, and simulate every frame whose inputs have all arrived.
	 *
	 * `stagger` is what a real pair does and a synchronous test would otherwise never do: machine
	 * B is given its turn only every other pass, so the two spend the match at different frames
	 * with different amounts of input in flight. Sameness that only holds in lockstep-with-the-
	 * test-harness is not sameness.
	 */
	function play(cpu: boolean, frames: number, stagger: boolean): { hashes: [number, number][]; games: PongGame[] } {
		const links = room(['A', 'B']);
		const owners = seatOwners(['A', 'B'], cpu ? 1 : 0);
		const cfg = config(cpu);
		const games = [new PongGame(cfg, 3), new PongGame(cfg, 3)];
		const sessions = (['A', 'B'] as const).map(
			(id) =>
				new MatchSession({
					game: pongMatchGame,
					link: links[id]!,
					isHost: id === 'A',
					hostId: 'A',
					peerIds: ['A', 'B'],
					owners,
					config: cfg,
				})
		);
		for (const s of sessions) s.declareReady();

		const hashes: [number, number][] = [];
		for (let pass = 0; pass < frames * 2; pass++) {
			for (let m = 0; m < 2; m++) {
				if (stagger && m === 1 && pass % 2 === 1) continue;
				const g = games[m]!;
				const s = sessions[m]!;
				const frame = g.fullState!.tick;
				// Only this machine's own seat is really sampled; every other entry of the array is
				// a paddle it does not drive, exactly as `adaptInputs` produces it.
				const local = owners.map((o, i) => (o === (m === 0 ? 'A' : 'B') ? pattern(i, frame) : IDLE));
				s.sendLocalInput(frame, local);
				s.flush();
				if (!s.have(frame)) continue;
				g.processFrame(s.inputsFor(frame));
			}
			const a = games[0]!.fullState!;
			const b = games[1]!.fullState!;
			if (a.tick === b.tick) hashes.push([hashState(a), hashState(b)]);
		}
		return { hashes, games };
	}

	const IDLE: PongInput = { ax: 0, ay: 0, dash: false, brake: false };

	it('holds two humans on the same state, frame for frame', () => {
		const { hashes, games } = play(false, 300, false);
		expect(hashes.length).toBeGreaterThan(200);
		// The first mismatch, not the last: a desync is a *moment*, and the frame it happened on
		// is the only part of it that helps.
		const bad = hashes.findIndex(([a, b]) => a !== b);
		expect(bad).toBe(-1);
		expect(games[0]!.fullState!.tick).toBeGreaterThan(200);
	});

	it('holds them together when one machine runs behind the other', () => {
		const { hashes } = play(false, 300, true);
		expect(hashes.findIndex(([a, b]) => a !== b)).toBe(-1);
	});

	it('holds with a CPU seat, whose input is never sent at all', () => {
		const { hashes } = play(true, 300, false);
		expect(hashes.findIndex(([a, b]) => a !== b)).toBe(-1);
	});
});
