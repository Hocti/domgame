// Browsing a room directory: what a listing becomes on screen, and what pressing [Join] does.
//
// The interesting one is the last: joining a directory row is the only place in this game where
// `NetSource.joinRoom()` changes *which server the app is connected to*. It is pinned here because
// nothing in `RoomListScreen` can see that happening, which is the point — and also exactly how it
// would come to be broken by an innocent-looking edit.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { DirSource } from '../src/net/dirSource';
import { DIRECTORY_GAME_ID } from '../src/identity';
import { makeRouter } from '@domgame-netkit/netdir/router';
import { PROTOCOL_VERSION } from '@domgame-netkit/netdir';

/** A directory answering over a stubbed `fetch` — the real router, so the shapes are the real ones. */
function serveDirectory(remote = '203.0.113.7') {
	const route = makeRouter();
	vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
		const reply = await route({ method: init?.method ?? 'GET', url: String(url), body: init?.body ?? '', remote });
		if (!reply) return new Response('netdir', { status: 200 });
		return new Response(reply.body, { status: reply.status, headers: { 'content-type': reply.type } });
	});
	return {
		/** Put a room on the directory, as a host's `RoomListing` would. */
		announce: async (over: Record<string, unknown> = {}) => {
			const res = await fetch(`http://dir.test/api/announce?v=${PROTOCOL_VERSION}`, {
				method: 'POST',
				body: JSON.stringify({
					game: DIRECTORY_GAME_ID,
					name: 'a room',
					hostName: 'peter',
					address: { port: 8787 },
					players: 1,
					maxPlayers: 4,
					data: { mode: 'classic', level: 'neon', region: 'hk' },
					...over,
				}),
			});
			return (await res.json()) as { room: { id: string; url: string } };
		},
	};
}

afterEach(() => vi.unstubAllGlobals());

const noHandoff = async (_url: string, _password?: string): Promise<void> => {};
const make = (handoff: (url: string, password?: string) => Promise<void> = noHandoff) =>
	new DirSource({ base: 'http://dir.test', userName: 'Hocti', handoff });

describe('DirSource', () => {
	it('turns a listing into room rows, carrying the mode and level a browser sorts on', async () => {
		const dir = serveDirectory();
		await dir.announce({ name: 'peter’s room' });

		const rows = await make().listRooms();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			name: 'peter’s room',
			hostName: 'peter',
			mode: 'classic',
			level: 'neon',
			region: 'hk',
		});
		expect(rows[0]!.members).toBe(1);
		expect(rows[0]!.maxMembers).toBe(4);
	});

	it('only ever asks for this game’s rooms', async () => {
		// One directory serves many games. A row from another game is a room running a different
		// build, and joining it would fail in a way no message could usefully explain.
		const dir = serveDirectory();
		await dir.announce({ name: 'ours' });
		await dir.announce({ game: 'somebody.else', name: 'theirs' });

		expect((await make().listRooms()).map((r) => r.name)).toEqual(['ours']);
	});

	it('marks a locked room as needing a password, and an unlocked one as enterable', async () => {
		const dir = serveDirectory();
		await dir.announce({ name: 'open' });
		await dir.announce({ name: 'locked', locked: true, address: { port: 8788 } });

		const src = make();
		const rows = await src.listRooms();
		const open = rows.find((r) => r.name === 'open')!;
		const locked = rows.find((r) => r.name === 'locked')!;

		expect(open.lock).toBe('none');
		expect(src.canJoin(open)).toEqual({ ok: true });
		expect(locked.lock).toBe('pw');
		expect(src.canJoin(locked)).toEqual({ ok: false, reason: 'needPassword' });
	});

	it('refuses a full room and a match already under way', async () => {
		const dir = serveDirectory();
		await dir.announce({ name: 'full', players: 4, maxPlayers: 4 });
		await dir.announce({ name: 'playing', state: 'playing', address: { port: 8788 } });

		const src = make();
		const rows = await src.listRooms();
		expect(src.canJoin(rows.find((r) => r.name === 'full')!)).toEqual({ ok: false, reason: 'full' });
		expect(src.canJoin(rows.find((r) => r.name === 'playing')!)).toEqual({ ok: false, reason: 'playing' });
	});

	it('has no member list, because it has never been in the room', async () => {
		const dir = serveDirectory();
		const { room } = await dir.announce();
		const src = make();
		await src.listRooms();

		const detail = await src.roomDetail(room.id);
		expect(detail.members).toEqual([]);
		expect(detail.room.name).toBe('a room');
	});

	it('cannot open a room, and says so rather than pretending', async () => {
		// `caps.createRoom` is what locks [Create room] on the room list; the method backs it up,
		// because a cap a screen forgets to read must not silently do something wrong.
		const src = make();
		expect(src.caps().createRoom).toBe(false);
		expect(src.caps().listRooms).toBe(true);
		await expect(
			src.createRoom({
				name: 'x',
				maxMembers: 4,
				visibility: 'public',
				password: '',
				mode: 'classic',
				level: 'neon',
				region: 'hk',
			})
		).rejects.toThrow();
	});

	it('joining hands the host’s address, and the password, to whoever does the connecting', async () => {
		const dir = serveDirectory('198.51.100.4');
		const { room } = await dir.announce({ locked: true });
		const seen: { url: string; password?: string }[] = [];
		const src = make(async (url: string, password?: string) => void seen.push({ url, password }));
		await src.listRooms();

		await src.joinRoom(room.id, 'hunter2');
		// The address the *directory* resolved, not anything the client guessed: the host announced
		// a port and the directory filled in where the announcement came from.
		expect(seen).toEqual([{ url: 'ws://198.51.100.4:8787', password: 'hunter2' }]);
	});

	it('reports a room that has fallen off the listing rather than connecting to nothing', async () => {
		const src = make();
		await expect(src.joinRoom('never-existed')).rejects.toThrow(/no longer listed/);
	});

	it('surfaces a directory that cannot be reached as an error the room list can show', async () => {
		vi.stubGlobal('fetch', async () => {
			throw new TypeError('network down');
		});
		await expect(make().listRooms()).rejects.toThrow(/could not reach/);
	});
});
