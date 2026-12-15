// @vitest-environment node
//
// See lobbySource.test.ts for why this overrides back to plain node — same reasoning, same
// real dev server, same "two tabs" shape. This file is one level up: it exercises the actual
// room-data *conventions* OnlineCharSelectScreen/RulesModal/StageSelectScreen depend on (rules,
// CPU roster, host-authoritative countdown, phase) over two real connections, and — the one
// thing that would silently break the whole "host decides, everyone else reflects" design if it
// didn't hold — that the server really does reject a non-host's setRoomData.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { NETLOBBY_DIR } from './netlobbyDir';
import { WsLobby } from '@domgame-netkit/netlobby';
import { LobbySource } from '../src/net/lobbySource';
import { matchConfigFrom } from '../src/net/matchSetup';
import { INPUT_DELAY, MatchSession, seatOwners } from '@domgame-netkit/netplay';
import { encodeSeats, roomSeats } from '../src/net/seats';
import { IDLE_INPUT, type MatchConfig } from '../src/game/types';
import { pongMatchGame } from '../src/game/matchGame';

const PORT = 19000 + (process.pid % 4000);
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

async function tab(name: string): Promise<LobbySource> {
	const lobby = new WsLobby(WS, { name });
	await lobby.init();
	return new LobbySource(lobby);
}

describe('the online character-select room-data contract, over a real dev server', () => {
	it('rules + phase written by the host land on the guest; CPU roster round-trips', async () => {
		const host = await tab('Host');
		const guest = await tab('Guest');
		try {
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

			// RulesModal.confirm's write, replayed directly.
			await host.setRoomData({ targetScore: '5', paddleSpeed: '3', phase: 'charselect' });
			await host.begin();
			// Waiting on `phase` alone is not enough to assert `state`, and this test used to do
			// exactly that: `phase` comes from the `setRoomData` *above*, while `state: 'playing'`
			// comes from `begin()` — a second write, replicated to the guest by a second notice.
			// `begin()` resolves on the host's own round-trip (see `LobbySource.begin`), not the
			// guest's, so at that point the guest has one of the two writes and not necessarily both.
			await waitFor(() => guest.currentRoom()?.room.state === 'playing');
			expect(guest.currentRoom()!.room.data.phase).toBe('charselect');
			expect(guest.currentRoom()!.room.data.targetScore).toBe('5');

			// The CPU roster — host-only, JSON in one room-data key (OnlineCharSelectScreen's convention).
			const cpus = [{ id: 1, team: 'left', colorIdx: 2, cpuLevel: 3 }];
			await host.setRoomData({ cpus: JSON.stringify(cpus) });
			await waitFor(() => guest.currentRoom()?.room.data.cpus === JSON.stringify(cpus));
		} finally {
			host.dispose();
			guest.dispose();
		}
	});

	it("each peer's own seats land on the other, and neither can write the other's", async () => {
		const host = await tab('Host');
		const guest = await tab('Guest');
		try {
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

			const seatsOf = (src: LobbySource, who: string) =>
				roomSeats(src.currentRoom()!.members.filter((m) => m.name === who));

			await guest.setSelfData({
				seats: encodeSeats([{ pad: 0, team: 'right', len: 4, color: 3, ready: false }]),
			});
			await waitFor(() => seatsOf(host, 'Guest')[0]?.color === 3);
			expect(seatsOf(host, 'Guest')[0]).toMatchObject({ team: 'right', len: 4 });

			await host.setSelfData({ seats: encodeSeats([{ pad: 0, team: 'left', len: 2, color: 0, ready: false }]) });
			await waitFor(() => seatsOf(guest, 'Host')[0]?.color === 0);

			// setSelfData only ever reaches the caller's own row — a malicious/buggy client asking
			// to write a specific peer id isn't even expressible through this call shape, which is
			// the point: there is no `id` parameter to get wrong.
			expect(seatsOf(host, 'Guest')[0]!.color).toBe(3);
		} finally {
			host.dispose();
			guest.dispose();
		}
	});

	/**
	 * The point of `net/seats.ts`, proved over a real connection: **one machine, several players.**
	 *
	 * Three humans in a room with two members is a shape the old member-per-player model could not
	 * express at all, and it is the one every couch-plus-online match has. What each machine has to
	 * end up with is not the same config, either: my seats have controllers and everyone else's are
	 * paddles I do not drive, and the two machines disagree about which is which — correctly.
	 */
	it('one machine can send several players, and each machine drives only its own', async () => {
		const host = await tab('Host');
		const guest = await tab('Guest');
		try {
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

			// Two people at the host's machine, on two different controllers; one at the guest's.
			await host.setSelfData({
				seats: encodeSeats([
					{ pad: 0, team: 'left', len: 2, color: 0, ready: true },
					{ pad: 2, team: 'left', len: 3, color: 4, ready: true },
				]),
			});
			await guest.setSelfData({ seats: encodeSeats([{ pad: 1, team: 'right', len: 2, color: 6, ready: true }]) });

			const seatsSeenBy = (src: LobbySource) => roomSeats(src.currentRoom()!.members);
			await waitFor(() => seatsSeenBy(host).length === 3 && seatsSeenBy(guest).length === 3);

			// Everyone sees the same three players, with the same choices.
			for (const src of [host, guest]) {
				expect(seatsSeenBy(src).map((s) => s.color)).toEqual([0, 4, 6]);
				expect(seatsSeenBy(src).map((s) => s.team)).toEqual(['left', 'left', 'right']);
			}
			// …and each machine calls exactly its own seats local — the guest's `pad: 1` is an index
			// into *its* controllers and must never become one of ours.
			expect(seatsSeenBy(host).map((s) => s.isLocal)).toEqual([true, true, false]);
			expect(seatsSeenBy(guest).map((s) => s.isLocal)).toEqual([false, false, true]);

			const hostCfg = matchConfigFrom(host.currentRoom()!.room, host.currentRoom()!.members, 0);
			expect(hostCfg.players.map((p) => p.controllerIndex)).toEqual([0, 2, -1]);
			const guestCfg = matchConfigFrom(guest.currentRoom()!.room, guest.currentRoom()!.members, 0);
			expect(guestCfg.players.map((p) => p.controllerIndex)).toEqual([-1, -1, 1]);
			// Nobody here is a CPU: three humans is three humans on both machines, and each machine
			// drives its own. The seats it does not drive are filled from the wire — see
			// `MatchSession`; they were marked `cpu` only while nothing arrived over one.
			for (const cfg of [hostCfg, guestCfg])
				expect(cfg.players.map((p) => !!p.cpu)).toEqual([false, false, false]);
		} finally {
			host.dispose();
			guest.dispose();
		}
	});

	/**
	 * The zombie room, and the half the server's reaper cannot fix.
	 *
	 * When the host's tab goes, the transport hands the room to whoever is left rather than closing
	 * it — so nothing is disconnected, nothing is reaped, and the room sits there `state: 'playing'`
	 * and unjoinable with a selection flow whose owner has gone. `reopen()` is what unwinds it.
	 */
	it('a room whose host vanished mid-selection becomes a joinable lobby again', async () => {
		const host = await tab('Host');
		const guest = await tab('Guest');
		try {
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
			await host.setRoomData({ phase: 'charselect', cpus: '[]' });
			await host.begin();
			await waitFor(() => guest.currentRoom()?.room.state === 'playing');

			// The refresh: the socket closes without anyone pressing Leave.
			host.dispose();
			// The transport's own host migration — the guest is now the host, and the room lives on.
			await waitFor(() => guest.currentRoom()?.members.find((m) => m.isSelf)?.isHost === true);
			expect(guest.currentRoom()!.room.state).toBe('playing'); // this is the zombie state

			await guest.reopen();
			await waitFor(() => guest.currentRoom()?.room.state === 'lobby');
			const room = guest.currentRoom()!.room;
			expect(room.joinable).toBe(true);
			// The half-made match went with it: no phase for a screen to sit on, no countdown, no
			// roster left over from an owner who is not here.
			expect(room.data.phase).toBeUndefined();
			expect(room.data.countdownStart).toBeUndefined();
			expect(room.data.cpus).toBeUndefined();
		} finally {
			host.dispose();
			guest.dispose();
		}
	});

	it("the server rejects a non-host's setRoomData — the whole host-authoritative design leans on this", async () => {
		const host = await tab('Host');
		const guest = await tab('Guest');
		try {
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

			await expect(guest.setRoomData({ phase: 'stageselect' })).rejects.toThrow();
			// And the room is provably untouched by the rejected attempt.
			expect(host.currentRoom()!.room.data.phase).toBeUndefined();
		} finally {
			host.dispose();
			guest.dispose();
		}
	});

	it('the host-authoritative countdown convention: countdownStart set then cleared is visible to the guest', async () => {
		const host = await tab('Host');
		const guest = await tab('Guest');
		try {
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

			const started = String(Date.now());
			await host.setRoomData({ countdownStart: started });
			await waitFor(() => guest.currentRoom()?.room.data.countdownStart === started);

			// A `null` patch value deletes the key — this is how OnlineCharSelectScreen.hostTick
			// cancels a countdown when someone un-readies.
			await host.setRoomData({ countdownStart: null });
			await waitFor(() => guest.currentRoom()?.room.data.countdownStart === undefined);
		} finally {
			host.dispose();
			guest.dispose();
		}
	});

	/**
	 * The match itself, over the wire it will actually run on.
	 *
	 * `matchSession.test.ts` proves the protocol against a synchronous in-memory link; this proves
	 * the two things that link cannot: that `LobbySource.link()` really reaches the transport's
	 * message channel, and that `Ch.control` and `Ch.input` stay apart — a match whose input packets
	 * arrived on the control channel would pass every unit test and never start.
	 */
	it('the start handshake completes over a real connection, and input flows after it', async () => {
		const host = await tab('Host');
		const guest = await tab('Guest');
		try {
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
			const cfg = (seed: string, mine: number): MatchConfig =>
				({
					seed,
					targetScore: 5,
					timeLimitSec: 0,
					fieldColor: '#101010',
					ballSpeed: 3,
					paddleSpeed: 3,
					paddleLen: 3,
					ballAccel: 3,
					lineBias: 3,
					players: [0, 1].map((i) => ({
						controllerIndex: i === mine ? 7 : -1,
						color: '#fff',
						team: i === 0 ? 'left' : 'right',
						charId: i,
						cpu: false,
						paddleLenLevel: 2,
					})),
				}) as MatchConfig;

			const mk = (src: LobbySource, isHost: boolean, mine: number) =>
				new MatchSession({
					game: pongMatchGame,
					link: src.link()!,
					isHost,
					hostId,
					peerIds,
					owners,
					config: cfg(isHost ? 'host-seed' : 'guest-seed', mine),
				});
			const hostSes = mk(host, true, 0);
			const guestSes = mk(guest, false, 1);
			try {
				hostSes.declareReady();
				// Step 1 crosses the wire: the guest is playing the host's match from here on.
				await waitFor(() => guestSes.config !== null);
				expect(guestSes.config!.seed).toBe('host-seed');
				expect(guestSes.config!.players[1]!.controllerIndex).toBe(7); // …with its own pad

				// Step 2 and 3: the guest acks, the host counts everyone in and says go.
				guestSes.declareReady();
				await waitFor(() => hostSes.stage === 'running' && guestSes.stage === 'running');

				// And then nothing but input, on its own channel.
				hostSes.sendLocalInput(0, [{ ax: 4, ay: 0, dash: false, brake: false }, IDLE_INPUT]);
				hostSes.flush();
				guestSes.sendLocalInput(0, [IDLE_INPUT, { ax: -3, ay: 2, dash: true, brake: false }]);
				guestSes.flush();
				await waitFor(() => hostSes.have(INPUT_DELAY) && guestSes.have(INPUT_DELAY));
				// The one property a match is: the same frame reads the same on both machines.
				expect(hostSes.inputsFor(INPUT_DELAY)).toEqual(guestSes.inputsFor(INPUT_DELAY));
				expect(hostSes.inputsFor(INPUT_DELAY)[1]).toEqual({ ax: -3, ay: 2, dash: true, brake: false });
			} finally {
				hostSes.dispose();
				guestSes.dispose();
			}
		} finally {
			host.dispose();
			guest.dispose();
		}
	});

	it('venue confirm (fieldColor + phase=starting) is visible to the guest', async () => {
		const host = await tab('Host');
		const guest = await tab('Guest');
		try {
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

			await host.setRoomData({ fieldColor: '#ff8844', phase: 'starting' });
			await waitFor(() => guest.currentRoom()?.room.data.phase === 'starting');
			expect(guest.currentRoom()!.room.data.fieldColor).toBe('#ff8844');
		} finally {
			host.dispose();
			guest.dispose();
		}
	});
});
