// Browsing a room directory as if it were a lobby server — which, for the length of one screen,
// it is.
//
// `RoomListScreen` asks a `NetSource` for rows, shows a detail pane and presses [Join]. A
// directory can answer the first of those and not the rest: it holds a name, an address and a
// count, and it has never spoken to the room it is describing. So this adapter is honest about
// what it cannot do (`caps.createRoom` false, no member list, no ping) and does something unusual
// with the one thing it can:
//
// **`joinRoom()` changes which server the app is connected to.** The directory hands back an
// address; joining means opening a connection to *that* machine's own lobby server and entering
// the single room it is hosting. By the time `joinRoom()` resolves, `netSource()` is a
// `LobbySource` talking to the host and this object is disposed — which is why the room list
// screen needs no idea any of this happened, and why the handoff is injected rather than reaching
// into `transport.ts` from here (that would be a cycle, and a second place that owns `live`).
import { listRooms, type DirRoom } from '@domgame-netkit/netdir';
import { t } from '../i18n';
import { SERVER_LISTING } from './roomDirectory';
import { DIRECTORY_GAME_ID } from '../identity';
import {
	NetError,
	type CreateOpts,
	type JoinCheck,
	type MatchLink,
	type MemberRow,
	type NetEvent,
	type NetSource,
	type RoomLock,
	type RoomRow,
	type SelfInfo,
	type SourceCaps,
} from './viewModel';

/** How a directory row becomes a room list row. The fields a directory does not have are the
 *  fields a directory genuinely cannot know — see the file header. */
function toRow(room: DirRoom): RoomRow {
	const lock: RoomLock = room.locked ? 'pw' : 'none';
	return {
		id: room.id,
		name: room.name,
		hostName: room.hostName,
		mode: room.data.mode ?? '',
		level: room.data.level ?? '',
		members: room.players,
		maxMembers: room.maxPlayers,
		region: room.data.region ?? '',
		lock,
		state: room.state,
		// A listed room is joinable as far as the directory knows; the host has the final say, and
		// that is the one that counts. Same division as every other source.
		joinable: room.players < room.maxPlayers,
		createdAt: room.since,
		// `hostUrl` is this source's own room-data convention and the only key it invents. Nothing
		// outside this file reads it, and nothing outside this file should.
		data: { ...room.data, hostUrl: room.url },
	};
}

/**
 * What a directory hands to a screen. Everything a lobby does — creating, kicking, ready flags,
 * the match link — belongs to the server this leads you *to*, not to this.
 */
export class DirSource implements NetSource {
	/** Where the directory is, already normalised (`http://host:port`). */
	readonly base: string;

	private readonly userName: string;
	private readonly handoff: (hostUrl: string, password: string | undefined, browse: boolean) => Promise<void>;
	private readonly listeners = new Map<NetEvent, Set<() => void>>();
	/** The last listing, by id — `joinRoom` needs the address, and the screen only gives it an id. */
	private rooms = new Map<string, DirRoom>();
	private abort: AbortController | null = null;
	private disposed = false;

	constructor(opts: {
		base: string;
		userName: string;
		handoff: (hostUrl: string, password: string | undefined, browse: boolean) => Promise<void>;
	}) {
		this.base = opts.base;
		this.userName = opts.userName;
		this.handoff = opts.handoff;
	}

	/**
	 * There is no identity here — nobody has been introduced to anything yet. The name is carried
	 * so the room list's "signed in as" line is not blank on the one screen this source serves,
	 * and so it can be handed to the host when a join actually happens.
	 */
	self(): SelfInfo | null {
		return { id: '', name: this.userName };
	}

	caps(): SourceCaps {
		return {
			listRooms: true,
			// The single honest answer, and the reason `SourceCaps` grew this flag: a directory has
			// nowhere to put a room. Opening one means hosting one, which is a different screen.
			createRoom: false,
			invite: false,
			kick: false,
			transferHost: false,
			topology: 'relay',
		};
	}

	async listRooms(): Promise<RoomRow[]> {
		// One request in flight at a time: the screen re-fetches every five seconds, and a slow
		// directory would otherwise stack them up and let an old answer land after a new one.
		this.abort?.abort();
		const ac = new AbortController();
		this.abort = ac;
		try {
			const res = await listRooms(this.base, { game: DIRECTORY_GAME_ID, signal: ac.signal });
			this.rooms = new Map(res.rooms.map((r) => [r.id, r]));
			return res.rooms.map(toRow);
		} catch (err) {
			if (ac.signal.aborted) return [];
			throw new NetError(err instanceof Error ? err.message : String(err), 'error');
		} finally {
			if (this.abort === ac) this.abort = null;
		}
	}

	/**
	 * Everything the directory knows, and no members.
	 *
	 * A directory has never been in the room, so it cannot list who is in it — and asking the host
	 * for that before joining would mean opening a connection to a stranger's machine every time a
	 * cursor lands on a row. The detail pane copes: it shows an empty roster rather than a wrong one.
	 */
	async roomDetail(id: string): Promise<{ room: RoomRow; members: MemberRow[] }> {
		const room = this.rooms.get(id);
		if (!room) throw new NetError(t('This room is no longer listed.'), 'room_gone');
		return { room: toRow(room), members: [] };
	}

	canJoin(room: RoomRow): JoinCheck {
		if (room.state === 'playing' && room.data.allowMidgameJoin !== 'true') return { ok: false, reason: 'playing' };
		if (room.members >= room.maxMembers) return { ok: false, reason: 'full' };
		if (room.lock === 'pw') return { ok: false, reason: 'needPassword' };
		return { ok: true };
	}

	/**
	 * Leave the directory behind and connect to the host.
	 *
	 * The listing may be up to a TTL out of date — the host can have quit a minute ago — so the
	 * failure to expect here is "nothing answered at that address", and it reaches the player as
	 * exactly that rather than as a lobby error about a room that was never contacted.
	 */
	async joinRoom(id: string, password?: string): Promise<void> {
		const room = this.rooms.get(id);
		if (!room) throw new NetError(t('This room is no longer listed.'), 'room_gone');
		await this.handoff(room.url, password, room.data.kind === SERVER_LISTING);
	}

	//everything a directory has no answer for=================================
	//
	// Rejected rather than silently ignored: each of these means a screen reached a source it was
	// never meant to reach, and the room list is the only screen this source ever serves.

	async createRoom(_opts: CreateOpts): Promise<string> {
		throw new NetError(
			t('Open a room of your own from the main menu — a directory only lists them.'),
			'unsupported'
		);
	}
	async leaveRoom(): Promise<void> {}
	async closeRoom(): Promise<void> {}
	async kick(): Promise<void> {
		throw new NetError(t('Not available here.'), 'unsupported');
	}
	async transferHost(): Promise<void> {
		throw new NetError(t('Not available here.'), 'unsupported');
	}
	async invite(): Promise<string | null> {
		return null;
	}
	currentRoom(): { room: RoomRow; members: MemberRow[] } | null {
		return null;
	}
	async setReady(): Promise<void> {}
	async begin(): Promise<void> {}
	async reopen(): Promise<void> {}
	async setSelfData(): Promise<void> {}
	async setRoomData(): Promise<void> {}
	link(): MatchLink | null {
		return null;
	}

	on(ev: NetEvent, cb: () => void): () => void {
		let set = this.listeners.get(ev);
		if (!set) this.listeners.set(ev, (set = new Set()));
		set.add(cb);
		return () => set.delete(cb);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.abort?.abort();
		this.abort = null;
		this.listeners.clear();
	}
}
