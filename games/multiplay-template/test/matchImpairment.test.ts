// @vitest-environment node
//
// Real network impairment against a real running match: `matchSession.test.ts` and
// `matchSync.test.ts` use zero-latency synchronous links (deliberately — see their own headers),
// and `onlineCharSelectFlow.test.ts`'s real-server test never touches the dev server's own
// impairment API. This file combines both: `onlineCharSelectFlow.test.ts`'s real-two-connections
// harness, driving two real `PongGame`+`MatchSession` pairs (`matchSync.test.ts`'s harness) over
// it, while `libs/netkit/netlobby/server/main.ts`'s `/api/preset|link|peer` control surface — the same
// one the browser control page drives — reshapes the link mid-match.
//
// Real time, real sockets: this file is inherently slower than the rest of the suite (an
// awful-preset run and the freeze test each take several real seconds). That is the cost of it
// being real rather than simulated, not a bug to fix.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { NETLOBBY_DIR } from './netlobbyDir';
import { WsLobby } from '@domgame-netkit/netlobby';
import { LobbySource } from '../src/net/lobbySource';
import { MatchSession, PEER_TIMEOUT_MS, RollbackDriver, seatOwners } from '@domgame-netkit/netplay';
import { PongGame } from '../src/game/PongGame';
import { hashState } from 'utils/state';
import type { MatchConfig, PongInput } from '../src/game/types';
import { pongMatchGame, type PongMatchSession, type PongRollbackDriver } from '../src/game/matchGame';

const PORT = 20000 + (process.pid % 4000);
const HTTP = `http://127.0.0.1:${PORT}`;
const WS = `ws://127.0.0.1:${PORT}`;

let child: ChildProcess;

async function waitFor(done: () => boolean | Promise<boolean>, timeoutMs = 8000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await done()) return;
		await new Promise((r) => setTimeout(r, 20));
	}
	throw new Error('timed out waiting');
}

beforeAll(async () => {
	child = spawn(process.execPath, ['server/main.ts', '--port', String(PORT), '--host', '127.0.0.1'], {
		cwd: NETLOBBY_DIR,
		stdio: 'ignore',
	});
	await waitFor(async () => {
		try {
			return (await fetch(`${HTTP}/api/state`)).ok;
		} catch {
			return false;
		}
	});
}, 15000);

afterAll(() => {
	child?.kill();
});

/** Back to a clean link between tests — `setBase`/`setLink(...,null)` undo whatever the previous
 *  test dialled in, the same way a developer would reset the control page between repros. */
afterEach(async () => {
	await fetch(`${HTTP}/api/preset`, { method: 'POST', body: JSON.stringify({ name: 'perfect' }) });
});

async function tab(name: string): Promise<LobbySource> {
	const lobby = new WsLobby(WS, { name });
	await lobby.init();
	return new LobbySource(lobby);
}

const config: MatchConfig = {
	seed: 'impairment-repro',
	targetScore: 99,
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

function pattern(who: number, frame: number): PongInput {
	const n = frame + who * 37;
	return { ax: ((n * 7) % 9) - 4, ay: ((n * 3) % 9) - 4, dash: n % 23 === 0, brake: n % 31 === 0 };
}
const IDLE: PongInput = { ax: 0, ay: 0, dash: false, brake: false };

/** Two real peers, connected, in a room, with a running `MatchSession` each — the setup every
 *  test in this file starts from. Mirrors `onlineCharSelectFlow.test.ts`'s own start-handshake
 *  test almost exactly; the only difference is a real `PongGame` on each end instead of bare
 *  input assertions, so a hash comparison is possible. */
async function connectedMatch() {
	const host = await tab('Host');
	const guest = await tab('Guest');
	const id = await host.createRoom({
		name: 'Room',
		maxMembers: 4,
		visibility: 'public',
		password: '',
		mode: 'classic',
		level: 'neon',
		region: 'hk',
	});
	await guest.joinRoom(id);
	await waitFor(() => (host.currentRoom()?.members.length ?? 0) === 2);

	const hostId = host.self()!.id;
	const guestId = guest.self()!.id;
	const peerIds = [hostId, guestId];
	const owners = seatOwners(peerIds, 0);
	const hostSes = new MatchSession({
		game: pongMatchGame,
		link: host.link()!,
		isHost: true,
		hostId,
		peerIds,
		owners,
		config,
	});
	const guestSes = new MatchSession({
		game: pongMatchGame,
		link: guest.link()!,
		isHost: false,
		hostId,
		peerIds,
		owners,
		config,
	});
	const hostGame = new PongGame(config, 3);
	const guestGame = new PongGame(config, 3);
	hostSes.declareReady();
	await waitFor(() => guestSes.config !== null);
	guestSes.declareReady();
	await waitFor(() => hostSes.stage === 'running' && guestSes.stage === 'running');

	return { host, guest, hostId, guestId, owners, hostSes, guestSes, hostGame, guestGame };
}

/**
 * Drives both machines' real per-frame loop — sample, send, flush, process whatever has arrived —
 * at a real cadence (fast enough not to itself become the bottleneck, slow enough to yield the
 * event loop for real socket delivery), until both reach exactly `untilTick` or `timeoutMs` runs
 * out.
 *
 * **Exactly**, not just "at least": a peer is capped at `untilTick` once it gets there rather than
 * running on, so a faster machine (idle links, or simply luckier timing) waits for the slower one
 * instead of the caller comparing two states from different moments and calling the mismatch a
 * desync. `matchSync.test.ts` sidesteps this the same way, by only ever comparing hashes when
 * `a.tick === b.tick`.
 */
async function driveFrames(
	m: {
		hostSes: PongMatchSession;
		guestSes: PongMatchSession;
		hostGame: PongGame;
		guestGame: PongGame;
		owners: (string | null)[];
		hostId: string;
		guestId: string;
	},
	untilTick: number,
	timeoutMs: number
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	const peers = [
		{ ses: m.hostSes, game: m.hostGame, id: m.hostId },
		{ ses: m.guestSes, game: m.guestGame, id: m.guestId },
	];
	while (peers.some((p) => p.game.fullState!.tick < untilTick)) {
		if (Date.now() > deadline) throw new Error(`timed out before both machines reached frame ${untilTick}`);
		for (const p of peers) {
			if (p.game.fullState!.tick >= untilTick) continue; // capped — see the doc comment above
			// Exactly one `sendLocalInput` per frame value, matching `matchSync.test.ts`'s own loop
			// (and the real one, `GameScreen.captureAllInput`'s per-simulated-frame call): `put()`
			// only records the frame passed in, so draining several already-ready frames per pass
			// without a send in between would silently skip putting — and therefore sending — this
			// machine's own input for the skipped frames, which is a hole the *other* machine's
			// `have()` can never fill in. One send, at most one advance, every pass.
			const frame = p.game.fullState!.tick;
			const local = m.owners.map((o, i) => (o === p.id ? pattern(i, frame) : IDLE));
			p.ses.sendLocalInput(frame, local);
			p.ses.flush();
			if (p.ses.have(frame)) p.game.processFrame(p.ses.inputsFor(frame));
		}
		await new Promise((r) => setTimeout(r, 5));
	}
}

/** The same real socket harness, but through the live rollback driver rather than lockstep's
 * `have()/inputsFor()` gate. Completion is judged at the confirmed frontier: the latest rendered
 * states may legitimately still differ by a few speculative frames. */
async function driveRollbackFrames(
	m: {
		hostSes: PongMatchSession;
		guestSes: PongMatchSession;
		hostGame: PongGame;
		guestGame: PongGame;
		owners: (string | null)[];
		hostId: string;
		guestId: string;
	},
	untilConfirmedTick: number,
	timeoutMs: number
): Promise<{ host: PongRollbackDriver; guest: PongRollbackDriver }> {
	for (const s of [m.hostSes, m.guestSes]) {
		(s as unknown as { _rollbackFrames: number; pending: unknown })._rollbackFrames = 4;
		(s as unknown as { _rollbackFrames: number; pending: unknown }).pending = null;
	}
	const host = new RollbackDriver(m.hostSes, m.hostGame, m.owners.length, () => false);
	const guest = new RollbackDriver(m.guestSes, m.guestGame, m.owners.length, () => false);
	const peers = [
		{ driver: host, ses: m.hostSes, game: m.hostGame, id: m.hostId },
		{ driver: guest, ses: m.guestSes, game: m.guestGame, id: m.guestId },
	];
	const deadline = Date.now() + timeoutMs;
	while (
		peers.some((p) => p.driver.confirmedFrame < untilConfirmedTick) ||
		peers[0]!.driver.confirmedFrame !== peers[1]!.driver.confirmedFrame
	) {
		if (Date.now() > deadline) throw new Error(`timed out before rollback confirmed frame ${untilConfirmedTick}`);
		for (const p of peers) {
			const frame = p.game.fullState!.tick;
			const local = m.owners.map((owner, seat) => (owner === p.id ? pattern(seat, frame) : IDLE));
			p.driver.advance(local);
			p.ses.flush();
		}
		await new Promise((r) => setTimeout(r, 5));
	}
	return { host, guest };
}

describe('a real running match under real network impairment', () => {
	it('keeps its confirmed rollback frontier converged under the bad relay preset', async () => {
		const m = await connectedMatch();
		try {
			await fetch(`${HTTP}/api/preset`, { method: 'POST', body: JSON.stringify({ name: 'bad' }) });
			const drivers = await driveRollbackFrames(m, 40, 20000);
			const sameConfirmedFrame = drivers.host.confirmedFrame;
			expect(sameConfirmedFrame).toBeGreaterThanOrEqual(40);
			expect(drivers.guest.confirmedFrame).toBe(sameConfirmedFrame);
			const hostConfirmed = drivers.host.confirmedState();
			const guestConfirmed = drivers.guest.confirmedState();
			expect(hostConfirmed?.tick).toBe(sameConfirmedFrame);
			expect(guestConfirmed?.tick).toBe(sameConfirmedFrame);
			expect(hashState(hostConfirmed)).toBe(hashState(guestConfirmed));
		} finally {
			m.host.dispose();
			m.guest.dispose();
		}
	}, 25000);

	it('stays in sync under the bad preset — slower, not wrong', async () => {
		const m = await connectedMatch();
		try {
			await fetch(`${HTTP}/api/preset`, { method: 'POST', body: JSON.stringify({ name: 'bad' }) });
			await driveFrames(m, 40, 20000);
			expect(hashState(m.hostGame.fullState)).toBe(hashState(m.guestGame.fullState));
		} finally {
			m.host.dispose();
			m.guest.dispose();
		}
	}, 25000);

	it('stays in sync under an asymmetric link — one direction impaired, the other clean', async () => {
		const m = await connectedMatch();
		try {
			// Directed, per `hub.ts`'s `setLink(from, to, impair)`: only the guest's *upstream*
			// (guest → host) is bad; the host's replies arrive clean. This is the case the plan's
			// own acceptance criteria call out as "where the interesting failures are" — the two
			// directions of one pair behaving nothing alike.
			await fetch(`${HTTP}/api/link`, {
				method: 'POST',
				body: JSON.stringify({
					from: m.guestId,
					to: m.hostId,
					impair: { latencyMs: 200, jitterMs: 50, lossPct: 0, reorderPct: 0, dupPct: 0 },
				}),
			});
			await driveFrames(m, 30, 20000);
			expect(hashState(m.hostGame.fullState)).toBe(hashState(m.guestGame.fullState));
		} finally {
			await fetch(`${HTTP}/api/link`, {
				method: 'POST',
				body: JSON.stringify({ from: m.guestId, to: m.hostId, impair: null }),
			});
			m.host.dispose();
			m.guest.dispose();
		}
	}, 25000);

	it(
		'a frozen peer is declared gone within the liveness timeout, and the match carries on',
		async () => {
			const m = await connectedMatch();
			try {
				await driveFrames(m, 10, 10000); // establish a normal baseline first
				let lostId: string | undefined;
				let wasHost = false;
				m.hostSes.onPeerLost((id, host) => {
					lostId = id;
					wasHost = host;
				});

				await fetch(`${HTTP}/api/peer`, {
					method: 'POST',
					body: JSON.stringify({ id: m.guestId, action: 'freeze' }),
				});

				// `checkLiveness` needs `tick()` calls to notice the silence — `driveFrames`'s own loop
				// doesn't call it (that's `GameScreen`'s job), so poll it directly, the way the pulse's
				// own fallback `setInterval` does for a throttled background tab.
				await waitFor(() => {
					m.hostSes.tick();
					return lostId !== undefined;
				}, PEER_TIMEOUT_MS + 8000);

				expect(lostId).toBe(m.guestId);
				expect(wasHost).toBe(false);
				// The host's own frames keep advancing once it stops waiting for the frozen guest —
				// this is `dropPeer`'s whole point, exercised over a real socket instead of a mock.
				const before = m.hostGame.fullState!.tick;
				const deadline = Date.now() + 5000;
				while (m.hostGame.fullState!.tick <= before && Date.now() < deadline) {
					const frame = m.hostGame.fullState!.tick;
					m.hostSes.sendLocalInput(
						frame,
						m.owners.map((o, i) => (o === m.hostId ? pattern(i, frame) : IDLE))
					);
					m.hostSes.flush();
					if (m.hostSes.have(frame)) m.hostGame.processFrame(m.hostSes.inputsFor(frame));
					await new Promise((r) => setTimeout(r, 5));
				}
				expect(m.hostGame.fullState!.tick).toBeGreaterThan(before);
			} finally {
				await fetch(`${HTTP}/api/peer`, {
					method: 'POST',
					body: JSON.stringify({ id: m.guestId, action: 'unfreeze' }),
				});
				m.host.dispose();
				m.guest.dispose();
			}
		},
		PEER_TIMEOUT_MS + 20000
	);
});
