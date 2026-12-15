// Formalizes the manual "step to the frame in question (F2), mark it (F3), reload it (F4), step
// again (F2) and compare" workflow (`docs/online-testing.md`) as an assertion: does loading a
// known-good state back over a diverged engine actually make the two agree again, and *keep*
// agreeing as play continues — not just for the one frame that was reloaded.
//
// Built on `matchSync.test.ts`'s exact harness (two real `PongGame`+`MatchSession` pairs over a
// linked room, compared by `hashState`). The one thing that test deliberately never does is let
// the two disagree; this one forces a disagreement — the cheapest reliable way to reproduce "a
// netcode bug did this" is to mutate one engine's live state directly — and then walks the save/
// load/re-step loop through the session's own `publishLoad`/`onSync`, the same calls
// `GameScreen.saveDevState`/`loadDevState` make for F3/F4, not a shortcut around the protocol.
import { describe, it, expect } from 'vitest';
import { hashState } from 'utils/state';
import { MatchSession, seatOwners, type MatchLink } from '@domgame-netkit/netplay';
import { PongGame } from '../src/game/PongGame';
import type { MatchConfig, PongInput, PongState } from '../src/game/types';
import { pongMatchGame } from '../src/game/matchGame';

/** Same as `matchSync.test.ts`'s own `room()` — synchronous delivery over linked `MatchLink`s. */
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

const config: MatchConfig = {
	seed: 'divergence-repro',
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

/** A deterministic, deliberately busy input pattern — dashes, brakes and both axes. */
function pattern(who: number, frame: number): PongInput {
	const n = frame + who * 37;
	return { ax: ((n * 7) % 9) - 4, ay: ((n * 3) % 9) - 4, dash: n % 23 === 0, brake: n % 31 === 0 };
}
const IDLE: PongInput = { ax: 0, ay: 0, dash: false, brake: false };

describe('the F3/F4 save-load loop actually converges a diverged match', () => {
	it("reloading the host's frame over a diverged guest makes the two agree again, and keeps agreeing", () => {
		const links = room(['A', 'B']);
		const owners = seatOwners(['A', 'B'], 0);
		const gameA = new PongGame(config, 3);
		const gameB = new PongGame(config, 3);
		const sessionA = new MatchSession({
			game: pongMatchGame,
			link: links.A!,
			isHost: true,
			hostId: 'A',
			peerIds: ['A', 'B'],
			owners,
			config,
		});
		const sessionB = new MatchSession({
			game: pongMatchGame,
			link: links.B!,
			isHost: false,
			hostId: 'A',
			peerIds: ['A', 'B'],
			owners,
			config,
		});
		sessionA.declareReady();
		sessionB.declareReady();
		// The guest's half of `MatchRunner.wire`: a hard jump is a restore, whether it came from
		// a pause resync or (here) an F4 load — one code path either way.
		sessionB.onSync((_frame, state) => gameB.restore(state as PongState));

		const step = (m: 0 | 1) => {
			const g = m === 0 ? gameA : gameB;
			const s = m === 0 ? sessionA : sessionB;
			const frame = g.fullState!.tick;
			const local = owners.map((o, i) => (o === (m === 0 ? 'A' : 'B') ? pattern(i, frame) : IDLE));
			s.sendLocalInput(frame, local);
			s.flush();
			if (!s.have(frame)) return;
			g.processFrame(s.inputsFor(frame));
		};
		const runBoth = (n: number) => {
			for (let i = 0; i < n; i++) {
				step(0);
				step(1);
			}
		};

		runBoth(60);
		expect(hashState(gameA.fullState)).toBe(hashState(gameB.fullState)); // still in sync so far

		// The divergence: standing in for whatever a real netcode bug would do to one machine's
		// state. Nothing here goes through the protocol — the point is the *repair*, not the cause.
		(gameB.fullState as PongState).ball.x += 0.5;
		expect(hashState(gameA.fullState)).not.toBe(hashState(gameB.fullState));

		runBoth(10); // and it stays diverged — nothing self-heals without the reload
		expect(hashState(gameA.fullState)).not.toBe(hashState(gameB.fullState));

		// F3 (mark A's live frame) + F4 (load it, broadcast to B) — `sessionA.publishLoad` is
		// exactly what `GameScreen.loadDevState` calls; the host applies its own state directly
		// (it already has it, see that method's own comment) rather than through `onSync`.
		const goodFrame = gameA.fullState!;
		sessionA.publishLoad(goodFrame.tick, goodFrame);
		expect(hashState(gameA.fullState)).toBe(hashState(gameB.fullState)); // B applied the sync at once

		// F2, repeatedly: the two don't just match at the reloaded frame, they keep matching as
		// play resumes from it — the property the manual workflow is actually checking for.
		runBoth(60);
		expect(hashState(gameA.fullState)).toBe(hashState(gameB.fullState));
		expect(gameA.fullState!.tick).toBeGreaterThan(goodFrame.tick + 50);
	});
});
