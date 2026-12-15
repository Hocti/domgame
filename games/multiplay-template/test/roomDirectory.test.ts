// @vitest-environment node
//
// A listed room keeps its row honest. The directory is the real router behind a stubbed `fetch`,
// and the room is a real one — two `LobbySource`s on an in-process `netlobby` hub — so what is
// asserted is what a player browsing the directory would actually be shown.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoopbackHub } from '@domgame-netkit/netlobby';
import { listRooms } from '@domgame-netkit/netdir';
import { makeRouter } from '@domgame-netkit/netdir/router';
import { DIRECTORY_GAME_ID } from '../src/identity';
import { LobbySource } from '../src/net/lobbySource';
import { announceRoom, stopAnnouncing } from '../src/net/roomDirectory';

const BASE = 'http://dir.test';

function serveDirectory() {
	const route = makeRouter();
	vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
		const reply = await route({
			method: init?.method ?? 'GET',
			url: String(url),
			body: init?.body ?? '',
			remote: '203.0.113.7',
		});
		if (!reply) return new Response('netdir', { status: 200 });
		return new Response(reply.body, { status: reply.status, headers: { 'content-type': reply.type } });
	});
}

async function waitFor(done: () => Promise<boolean>, timeoutMs = 3000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await done()) return;
		await new Promise((r) => setTimeout(r, 10));
	}
	throw new Error('timed out waiting');
}

const row = async () => (await listRooms(BASE, { game: DIRECTORY_GAME_ID })).rooms[0];

afterEach(async () => {
	await stopAnnouncing();
	vi.unstubAllGlobals();
});

describe('a listed room', () => {
	it('follows the room: head count as players come and go, and playing once the match starts', async () => {
		serveDirectory();
		const hub = new LoopbackHub();
		const peer = async (name: string): Promise<LobbySource> => {
			const lobby = hub.createPeer({ name });
			await lobby.init();
			return new LobbySource(lobby);
		};
		const host = await peer('Host');
		const guest = await peer('Guest');
		const id = await host.createRoom({
			name: 'Room',
			maxMembers: 4,
			visibility: 'public',
			password: '',
			mode: 'classic',
			level: 'neon',
			region: 'hk',
		});
		await announceRoom({
			directory: BASE,
			port: 8787,
			roomName: 'Room',
			hostName: 'Host',
			maxPlayers: 4,
			locked: false,
			data: { mode: 'classic', level: 'neon', region: 'hk' },
			room: host,
		});
		expect(await row()).toMatchObject({ players: 1, state: 'lobby' });

		await guest.joinRoom(id);
		await waitFor(async () => (await row())?.players === 2);

		await host.begin();
		await waitFor(async () => (await row())?.state === 'playing');

		await guest.leaveRoom();
		await waitFor(async () => (await row())?.players === 1);

		// Taken off the list, it stops following: a later change announces nothing back.
		await stopAnnouncing();
		expect(await row()).toBeUndefined();
		await host.reopen();
		await new Promise((r) => setTimeout(r, 50));
		expect(await row()).toBeUndefined();
		hub.dispose();
	});
});
