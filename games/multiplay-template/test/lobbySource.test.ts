// @vitest-environment node
//
// This file touches no DOM — it is real sockets and a real child process — and happy-dom's
// `fetch`/`WebSocket` enforce a browser-style same-origin policy that the (CORS-header-less) dev
// server fails, so this overrides the workspace's shared happy-dom environment back to plain
// node, same reasoning as libs/netkit/netlobby/vite.config.ts uses for its own socket tests.
//
// LobbySource against a REAL dev server (libs/netkit/netlobby/server/main.ts) — spawned as an actual
// child process and driven over an actual WebSocket, the same server and wire protocol two real
// browser tabs use for "Simulated Steam" (see ConnectPanel/README-en.md). Two independent
// LobbySource instances stand in for two tabs: everything one sees of the other crosses the real
// socket — nothing here is shared in-process the way FakeNetSource's tests are.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { NETLOBBY_DIR } from './netlobbyDir';
import { LoopbackHub, WsLobby } from '@domgame-netkit/netlobby';
import { LobbySource } from '../src/net/lobbySource';

// No in-process server here (unlike libs/netkit/netlobby's own ws.test.ts) means no OS-assigned port to
// read back — server/main.ts prints the --port it was *given*, not whatever the OS would have
// picked for 0. A pid-derived port keeps parallel vitest workers from colliding without needing
// one.
const PORT = 18000 + (process.pid % 4000);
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

async function serverIsUp(): Promise<boolean> {
	try {
		const res = await fetch(`${HTTP}/api/state`);
		return res.ok;
	} catch {
		return false;
	}
}

beforeAll(async () => {
	child = spawn(process.execPath, ['server/main.ts', '--port', String(PORT), '--host', '127.0.0.1'], {
		cwd: NETLOBBY_DIR,
		stdio: 'ignore',
	});
	await waitFor(serverIsUp);
}, 15000);

afterAll(() => {
	child?.kill();
});

/** One "browser tab": a real socket connection through LobbySource, exactly what ConnectPanel builds. */
async function tab(name: string, identityToken?: string): Promise<LobbySource> {
	const lobby = new WsLobby(WS, { name, identityToken });
	await lobby.init();
	return new LobbySource(lobby);
}

describe('LobbySource, over a real dev server', () => {
	it('one tab sees the room, members and ready flags the other tab produces', async () => {
		const alice = await tab('Alice');
		const bob = await tab('Bob');
		try {
			expect(alice.self()?.name).toBe('Alice');
			expect(alice.caps().topology).toBe('relay');

			const id = await alice.createRoom({
				name: "Alice's room",
				maxMembers: 4,
				visibility: 'public',
				password: '',
				mode: 'classic',
				level: 'neon',
				region: 'hk',
			});

			const seenByBob = (await bob.listRooms()).find((r) => r.id === id);
			expect(seenByBob).toBeTruthy();
			expect(seenByBob!.hostName).toBe('Alice');
			expect(seenByBob!.mode).toBe('classic');
			expect(seenByBob!.lock).toBe('none');

			await bob.joinRoom(id);
			await waitFor(() => (alice.currentRoom()?.members.length ?? 0) === 2);
			expect(alice.currentRoom()!.members.some((m) => m.name === 'Bob')).toBe(true);

			await bob.setReady(true);
			await waitFor(() => alice.currentRoom()!.members.find((m) => m.name === 'Bob')?.ready === true);

			await bob.leaveRoom();
			await waitFor(() => (alice.currentRoom()?.members.length ?? 0) === 1);
		} finally {
			alice.dispose();
			bob.dispose();
		}
	}, 10000);

	it('leaves the password to the server: never in room data, and refused there', async () => {
		const host = await tab('Host');
		const guest = await tab('Guest');
		// A "modified client": the bare lobby underneath, with no LobbySource check in front of it.
		const sneak = new WsLobby(WS, { name: 'Sneak' });
		await sneak.init();
		try {
			const id = await host.createRoom({
				name: 'Locked room',
				maxMembers: 4,
				visibility: 'public',
				password: 'hunter2',
				mode: 'classic',
				level: 'neon',
				region: 'hk',
			});
			const listed = (await guest.listRooms()).find((r) => r.id === id);
			expect(listed!.lock).toBe('pw');
			expect(guest.canJoin(listed!)).toEqual({ ok: false, reason: 'needPassword' });
			// What used to be here, readable by anyone who could list the room.
			expect(JSON.stringify(listed!.data)).not.toContain('hunter2');

			await expect(sneak.joinRoom(id)).rejects.toMatchObject({ code: 'wrong_password' });
			await expect(guest.joinRoom(id, 'wrong')).rejects.toMatchObject({ code: 'wrongPassword' });
			await guest.joinRoom(id, 'hunter2');
			await waitFor(() => (host.currentRoom()?.members.length ?? 0) === 2);
		} finally {
			host.dispose();
			guest.dispose();
			sneak.dispose();
		}
	}, 10000);

	it('a kicked player who reconnects is refused by the server', async () => {
		// Every connection gets a fresh peer id, so a ban list of ids in room data named a peer that
		// no longer existed and the reconnect walked straight back in. The identity token is what
		// carries over — the same one `transport.ts` keeps in settings.
		const host = await tab('Banning host', 'host-identity-token-0001');
		let guest = await tab('Banned guest', 'guest-identity-token-0001');
		try {
			const id = await host.createRoom({
				name: 'No griefers',
				maxMembers: 4,
				visibility: 'public',
				password: '',
				mode: 'classic',
				level: 'neon',
				region: 'hk',
			});
			await guest.joinRoom(id);
			await waitFor(() => (host.currentRoom()?.members.length ?? 0) === 2);
			const guestId = guest.self()!.id;
			await host.kick(guestId);
			await waitFor(() => (host.currentRoom()?.members.length ?? 0) === 1);
			// The fallback list stays empty: the server holds this ban, not room data.
			expect(host.currentRoom()!.room.data.banned).toBeUndefined();

			guest.dispose();
			guest = await tab('Banned guest', 'guest-identity-token-0001');
			expect(guest.self()!.id).not.toBe(guestId);
			await expect(guest.joinRoom(id)).rejects.toMatchObject({ code: 'banned' });
			expect(host.currentRoom()!.members).toHaveLength(1);
		} finally {
			host.dispose();
			guest.dispose();
		}
	}, 10000);

	it('keeps an enabled room joinable during a match, for the next character select', async () => {
		const host = await tab('Late host');
		const late = await tab('Late guest');
		try {
			const id = await host.createRoom({
				name: 'Between games',
				maxMembers: 4,
				visibility: 'public',
				password: '',
				mode: 'classic',
				level: 'neon',
				region: 'hk',
				allowMidgameJoin: true,
			});
			await host.setRoomData({ phase: 'starting' });
			await host.begin();
			const listed = (await late.listRooms()).find((r) => r.id === id)!;
			expect(listed.joinable).toBe(true);
			expect(late.canJoin(listed)).toEqual({ ok: true });
			await late.joinRoom(id);
			await waitFor(() => (host.currentRoom()?.members.length ?? 0) === 2);
			await host.setRoomData({ phase: 'charselect' });
			await waitFor(() => late.currentRoom()?.room.data.phase === 'charselect');
		} finally {
			host.dispose();
			late.dispose();
		}
	}, 10000);

	it('migrates the host and keeps hostName current in the room list once the old host leaves', async () => {
		const host = await tab('HostM');
		const guest = await tab('GuestM');
		try {
			const id = await host.createRoom({
				name: 'Migrating',
				maxMembers: 4,
				visibility: 'public',
				password: '',
				mode: 'classic',
				level: 'neon',
				region: 'hk',
			});
			await guest.joinRoom(id);
			await waitFor(() => (host.currentRoom()?.members.length ?? 0) === 2);

			await host.leaveRoom();
			await waitFor(() => guest.currentRoom()?.members.find((m) => m.name === 'GuestM')?.isHost === true);

			// The snapshot naming the new host and the event that makes it rewrite `hostName` are two
			// messages, so the list is asked until the write has landed, not once.
			await waitFor(async () => (await guest.listRooms()).find((r) => r.id === id)?.hostName === 'GuestM');
		} finally {
			host.dispose();
			guest.dispose();
		}
	}, 10000);
});

/**
 * The same `LobbySource`, over a transport that can hold neither a password nor a ban — what a
 * Steam lobby is. Nothing above it may notice the difference except through `caps`, so these are
 * the same promises as above, kept by the client instead.
 */
describe('LobbySource, where the transport holds no password or ban', () => {
	async function world(): Promise<{ hub: LoopbackHub; make: (name: string) => Promise<LobbySource> }> {
		const hub = new LoopbackHub({ seed: 'no-guards', passwords: false, bans: false });
		return {
			hub,
			make: async (name) => {
				const lobby = hub.createPeer({ name });
				await lobby.init();
				return new LobbySource(lobby);
			},
		};
	}

	it('keeps the password in room data and checks it in the joining client', async () => {
		const { hub, make } = await world();
		const host = await make('Host');
		const guest = await make('Guest');
		try {
			const id = await host.createRoom({
				name: 'Locked',
				maxMembers: 4,
				visibility: 'public',
				password: 'hunter2',
				mode: 'classic',
				level: 'neon',
				region: 'hk',
			});
			const listed = (await guest.listRooms()).find((r) => r.id === id)!;
			expect(listed.lock).toBe('pw');
			await expect(guest.joinRoom(id, 'wrong')).rejects.toMatchObject({ code: 'wrongPassword' });
			await guest.joinRoom(id, 'hunter2');
			expect(guest.currentRoom()?.room.id).toBe(id);
		} finally {
			hub.dispose();
		}
	});

	it('keeps the ban list in room data and re-kicks on sight', async () => {
		const { hub, make } = await world();
		const host = await make('Host');
		const guest = await make('Guest');
		try {
			const id = await host.createRoom({
				name: 'Bans',
				maxMembers: 4,
				visibility: 'public',
				password: '',
				mode: 'classic',
				level: 'neon',
				region: 'hk',
			});
			await guest.joinRoom(id);
			await waitFor(() => (host.currentRoom()?.members.length ?? 0) === 2);
			const guestId = guest.self()!.id;
			await host.kick(guestId);
			await waitFor(() => (host.currentRoom()?.members.length ?? 0) === 1);
			expect(host.currentRoom()!.room.data.banned).toBe(guestId);

			// The transport lets them back in; the host's client removes them again — on a link with
			// no latency, before the joiner's own first write lands, hence the swallowed rejection.
			await guest.joinRoom(id).catch(() => {});
			await waitFor(() => guest.currentRoom() === null && host.currentRoom()!.members.length === 1);
		} finally {
			hub.dispose();
		}
	});
});
