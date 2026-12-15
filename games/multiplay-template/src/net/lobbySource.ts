// `NetSource` over a real `INetLobby` (`WsLobby` today, talking to `libs/netkit/netlobby`'s dev
// server — any adapter tomorrow). This is what `FakeNetSource` always stood in for; see this
// file's mention in `viewModel.ts`'s header.
//
// `RoomBrief`/`RoomDetail` do not carry the fields a `RoomRow` needs — mode, level, region,
// lock, state, createdAt, hostName. `INetLobby`'s own answer for "where do those live" is room
// *data*: a plain key/value bag the host writes and every browser receives for free (see
// `types.ts`'s file header, rule 3). This file owns the one convention for what goes in that
// bag; nothing else in the game may read `data` directly — everything goes through the mapping
// functions below, same as `viewModel.ts` asks of every screen.
//
// Password rooms come in two kinds, chosen by `caps.passwords` — never by which transport this is:
//
//  - **The transport holds it** (netlobby's own server, loopback). The password goes to
//    `createRoom` and nowhere else: not into room data, not into a row. A joiner sends what was
//    typed and the *server* says yes or `wrong_password`; all anyone sees is `RoomBrief.locked`.
//    A modified client gets nothing by skipping a check, because there is no check here to skip.
//  - **It cannot** (a Steam lobby has no join password). Then it lives in room data — world-
//    readable the moment the room shows up in a `listRooms()` result — and is compared in the
//    joining client before `joinRoom()`, which is what a real Steam game does too. That keeps
//    honest strangers out and nothing else, the line `CreateRoomPanel` shows the player.
//
// A present member maps to `'connected'`, or to `'unstable'` while the transport holds the place of one
// who dropped off the network; there is no "connecting but not yet in the room" state to show.
import {
	P2pLobby,
	PingMeter,
	type INetLobby,
	type LeaveReason,
	type PathReport,
	type MemberInfo,
	type Off,
	type RoomBrief,
	type RoomDetail,
} from '@domgame-netkit/netlobby';
import type { Departure } from 'roompanel';
import { t2 } from '../i18n';
import { logLabel } from '../identity';
import { atPatch } from './roster';
import {
	NetError,
	type CreateOpts,
	type JoinCheck,
	type MatchLink,
	type MemberRow,
	type NetEvent,
	type NetListener,
	type NetSource,
	type RoomLock,
	type RoomRow,
	type SelfInfo,
	type SourceCaps,
} from './viewModel';

function toRow(brief: RoomBrief): RoomRow {
	const d = brief.data;
	// `brief.locked` is the transport's own word and wins; `data.lock` is the room-data convention
	// for a transport that cannot hold a password (see the file header).
	const lock = brief.locked ? 'pw' : ((d.lock as RoomLock | undefined) ?? 'none');
	const state = d.state === 'playing' ? 'playing' : 'lobby';
	return {
		id: brief.id,
		name: brief.name,
		hostName: d.hostName ?? '?',
		mode: d.mode ?? '',
		level: d.level ?? '',
		members: brief.memberCount,
		maxMembers: brief.maxMembers,
		region: d.region ?? '',
		lock,
		state,
		joinable: brief.joinable,
		private: d.private === '1',
		createdAt: Number(d.createdAt) || 0,
		data: d,
	};
}

function toRowFromDetail(detail: RoomDetail): RoomRow {
	return {
		...toRow({
			id: detail.id,
			name: detail.name,
			memberCount: detail.members.length,
			maxMembers: detail.maxMembers,
			joinable: detail.joinable,
			locked: detail.locked,
			data: detail.data,
		}),
		joinable: detail.joinable,
	};
}

function toMember(m: MemberInfo, selfId: string, away?: ReadonlySet<string>, pingMs?: number): MemberRow {
	return {
		id: m.id,
		name: m.name,
		avatarUrl: m.avatarUrl,
		isHost: m.isHost,
		ready: m.data.ready === 'true',
		pingMs,
		link: away?.has(m.id) ? 'unstable' : 'connected',
		isSelf: m.id === selfId,
		data: m.data,
	};
}

function asNetError(err: unknown): NetError {
	if (err instanceof NetError) return err;
	if (err instanceof Error) {
		const code = (err as { code?: string }).code ?? 'error';
		// The two refusals a joiner can act on get the game's own wording and codes, so
		// `screens/joinRoom.ts` re-asks for one and not the other with no idea where they came from.
		if (code === 'wrong_password') return new NetError(t2('Wrong password.'), 'wrongPassword');
		if (code === 'banned')
			return new NetError(t2('You were removed from this room and cannot rejoin it.'), 'banned');
		return new NetError(err.message, code, (err as { path?: PathReport }).path);
	}
	return new NetError(String(err));
}

export class LobbySource implements NetSource {
	private readonly lobby: INetLobby;
	private offs: Off[] = [];
	private readonly pings: PingMeter;
	private readonly listeners = new Map<NetEvent, Set<NetListener>>();
	/** The members out of contact, their place kept. */
	private readonly away = new Set<string>();
	private readonly departures = new Map<string, Departure>();
	/** When this client last sent anything — see the `'error'` wiring below for what it diagnoses. */
	private lastSentAt = Date.now();

	constructor(lobby: INetLobby) {
		this.lobby = lobby;
		this.pings = new PingMeter(lobby);
		this.offs.push(lobby.on('roomDataChanged', () => this.emit('room')));
		this.offs.push(
			lobby.on('memberJoin', () => {
				this.enforceBans(); // a kicked player pressing Join again — see the bans block below
				this.emit('members');
			})
		);
		this.offs.push(
			lobby.on('memberLeave', ({ id, reason }) => {
				this.away.delete(id);
				this.departures.set(id, reason === 'timeout' || reason === 'kicked' ? reason : 'left');
				this.emit('members');
			})
		);
		this.offs.push(
			lobby.on('peerState', ({ id, state }) => {
				if (state === 'unstable') this.away.add(id);
				else this.away.delete(id);
				this.emit('members');
			})
		);
		this.offs.push(lobby.on('memberDataChanged', () => this.emit('members')));
		this.offs.push(
			lobby.on('roomClosed', ({ reason }) => {
				this.away.clear();
				this.departures.clear();
				this.emit('closed', reason);
			})
		);
		this.offs.push(
			lobby.on('hostChanged', ({ id }) => {
				// Only the new host may write room data — and only the new host's own machine knows
				// to. Without this, `data.hostName` (written once, at creation) goes stale the moment
				// `caps.hostAutoMigrate` actually fires, which the dev server supports for real.
				const self = this.lobby.self;
				if (self && id === self.id) void this.lobby.setRoomData({ hostName: self.name }).catch(() => {});
				// The new host inherits the ban list with the room, which is the whole reason it
				// lives in room data — including the case where the *banned* player is the one
				// the room migrated to, having rejoined while nobody was enforcing it.
				this.enforceBans();
				this.emit('members');
			})
		);
		// A fatal `error` (see `types.ts`'s `NetErrorInfo`) means the transport itself is gone —
		// e.g. `WsLobby`'s socket closed unexpectedly. Non-fatal errors (a too-large packet, a
		// single rejected request) are for whoever made that one call to handle, not a
		// room-wide event every screen would otherwise have to filter out.
		this.offs.push(
			lobby.on('error', (e) => {
				// Logged, always, and with the two numbers that actually identify the cause: a fatal
				// error reaches the player as one sentence ("Lost connection to the server") that is
				// true of every possible cause and diagnostic of none. `sinceLastSent` is the one
				// that catches a server-side idle reaper — if it is close to the server's window and
				// nothing was wrong with the network, the connection was dropped for being quiet.
				const quiet = Math.round((Date.now() - this.lastSentAt) / 1000);
				const line = `[${logLabel('Net')}] ${e.fatal ? 'FATAL' : 'error'} ${e.code}: ${e.message} (last sent ${quiet}s ago)`;
				if (e.fatal) console.error(line);
				else console.warn(line);
				if (e.fatal) this.emit('disconnected');
			})
		);
	}

	self(): SelfInfo | null {
		const s = this.lobby.self;
		return s ? { id: s.id, name: s.name } : null;
	}

	caps(): SourceCaps {
		const c = this.lobby.caps;
		return {
			listRooms: c.listRooms,
			// Any lobby server can be asked for a room; only a directory (`dirSource.ts`) cannot.
			createRoom: true,
			invite: c.invite,
			roomCodes: c.listRooms && this.lobby instanceof P2pLobby,
			kick: c.kick,
			transferHost: c.transferHost,
			topology: c.topology,
		};
	}

	async listRooms(): Promise<RoomRow[]> {
		this.sent();
		try {
			return (await this.lobby.listRooms()).map(toRow);
		} catch (err) {
			throw asNetError(err);
		}
	}

	async roomDetail(id: string): Promise<{ room: RoomRow; members: MemberRow[] }> {
		this.sent();
		try {
			const d = await this.lobby.getRoomDetail(id);
			const selfId = this.lobby.self?.id ?? '';
			return { room: toRowFromDetail(d), members: d.members.map((m) => toMember(m, selfId)) };
		} catch (err) {
			throw asNetError(err);
		}
	}

	canJoin(room: RoomRow): JoinCheck {
		if (room.members >= room.maxMembers) return { ok: false, reason: 'full' };
		if (room.lock === 'friend' || room.lock === 'pw+friend') return { ok: false, reason: 'needFriend' };
		if (room.lock === 'pw') return { ok: false, reason: 'needPassword' };
		return { ok: true };
	}

	async createRoom(opts: CreateOpts): Promise<string> {
		this.sent();
		const self = this.lobby.self;
		if (!self) throw new NetError('Not connected.', 'not_ready');
		const held = this.lobby.caps.passwords;
		const data: Record<string, string> = {
			hostName: self.name,
			mode: opts.mode,
			level: opts.level,
			region: opts.region,
			state: 'lobby',
			createdAt: String(Date.now()),
		};
		if (opts.visibility === 'private') data.private = '1';
		// Where the transport holds the password, room data carries neither it nor a `lock` key
		// that could disagree with `RoomBrief.locked`. Only the fallback writes either.
		if (!held) {
			data.lock = opts.password ? 'pw' : 'none';
			if (opts.password) data.pw = opts.password;
		}
		try {
			const detail = await this.lobby.createRoom({
				name: opts.name,
				maxMembers: opts.maxMembers,
				visibility: opts.visibility,
				data,
				password: held && opts.password ? opts.password : undefined,
			});
			return detail.id;
		} catch (err) {
			throw asNetError(err);
		}
	}

	async joinRoom(id: string, password?: string): Promise<void> {
		this.sent();
		const held = this.lobby.caps.passwords;
		try {
			// Where the transport holds the password there is nothing here to compare against, and a
			// private room answers nobody's question about it.
			if (!held) this.checkLock(await this.lobby.getRoomDetail(id), password);
			await this.lobby.joinRoom(id, held && password ? { password } : undefined);
		} catch (err) {
			throw asNetError(err);
		}
		await this.lobby.setSelfData({ ready: 'false', ...atPatch('room') });
	}

	private checkLock(detail: RoomDetail, password?: string): void {
		const lock = (detail.data.lock as RoomLock | undefined) ?? 'none';
		if (lock === 'friend' || lock === 'pw+friend')
			throw new NetError('Only the host’s friends can join this room.', 'needFriend');
		if (lock === 'pw' && password !== detail.data.pw) throw new NetError(t2('Wrong password.'), 'wrongPassword');
	}

	async leaveRoom(): Promise<void> {
		this.sent();
		try {
			await this.lobby.leaveRoom();
		} catch (err) {
			throw asNetError(err);
		}
	}

	/**
	 * Remove everyone else, then leave — see {@link NetSource.closeRoom}.
	 *
	 * Deliberately **not** through {@link kick}: that writes a ban list into room data, which is a
	 * round trip per member and describes a room that is about to stop existing. This goes straight
	 * at the lobby, and each removal is the same `roomClosed` a kicked player already handles.
	 *
	 * One `catch` per member rather than one for the batch: a member who has already gone must not
	 * stop the ones who have not. Whatever happens, the leave runs.
	 */
	async closeRoom(): Promise<void> {
		this.sent();
		const self = this.lobby.self;
		if (this.isHostMachine() && self && this.lobby.caps.kick) {
			for (const member of this.lobby.room?.members ?? []) {
				if (member.id === self.id) continue;
				await this.lobby.kick(member.id, 'hostClosed').catch(() => {});
			}
		}
		await this.leaveRoom();
	}

	async kick(id: string, reason?: string): Promise<void> {
		this.sent();
		try {
			// Where the transport holds bans, it is told so and that is the whole of it: the server
			// refuses the player's next join before anyone in the room sees it, under an identity
			// that survives their reconnecting — which a peer id in room data never did.
			if (this.lobby.caps.bans) return await this.lobby.kick(id, reason, { ban: true });
			// Written *before* the kick, not after: the removal is what frees the seat, and a
			// player who reconnects into that seat between the two calls must already be banned
			// by the time they arrive.
			await this.setBanned([...this.bannedIds(), id]);
			await this.lobby.kick(id, reason);
		} catch (err) {
			throw asNetError(err);
		}
	}

	async transferHost(id: string): Promise<void> {
		this.sent();
		try {
			await this.lobby.transferHost(id);
		} catch (err) {
			throw asNetError(err);
		}
	}

	//bans============================================================================
	//
	// The fallback for a transport that can kick but not ban (`caps.kick` without `caps.bans`) —
	// sound where the id is a person, as a steamId is. Steam itself has neither today (Steamworks
	// has no kick, so the button is not offered there); loopback's Steam-shaped world is what
	// runs this in tests. Where the transport holds bans (`kick` above), none of this runs and the
	// list stays empty.
	//
	// Enforced where the authority already is — the host re-kicks a banned id the moment it
	// reappears — and stored where authority *moves* — room data, which every member already
	// receives, so a room that migrates mid-eviction does not forget who it evicted.
	//
	// The window this leaves is one round trip wide: a banned player can be in the room for as
	// long as it takes their join to reach the host and the host's kick to reach them. With
	// `caps.bans` the server refuses the join itself, so there is no window to speak of.

	/** The room's ban list, as room data carries it. Empty outside a room. */
	private bannedIds(): Set<string> {
		const raw = this.lobby.room?.data.banned ?? '';
		return new Set(raw ? raw.split(',').filter(Boolean) : []);
	}

	private async setBanned(ids: Iterable<string>): Promise<void> {
		if (!this.isHostMachine()) return;
		await this.lobby.setRoomData({ banned: [...new Set(ids)].join(',') });
	}

	private isHostMachine(): boolean {
		const self = this.lobby.self;
		return !!self && this.lobby.room?.hostId === self.id;
	}

	/** Called on every membership change. A no-op for everyone who is not the host. */
	private enforceBans(): void {
		if (!this.isHostMachine() || !this.lobby.caps.kick || this.lobby.caps.bans) return;
		const banned = this.bannedIds();
		if (banned.size === 0) return;
		for (const m of this.lobby.room?.members ?? []) {
			if (m.id !== this.lobby.self?.id && banned.has(m.id)) {
				void this.lobby.kick(m.id, 'banned').catch(() => {});
			}
		}
	}

	async invite(): Promise<string | null> {
		this.sent();
		try {
			return await this.lobby.invite();
		} catch (err) {
			throw asNetError(err);
		}
	}

	currentRoom(): { room: RoomRow; members: MemberRow[] } | null {
		const r = this.lobby.room;
		if (!r) return null;
		const selfId = this.lobby.self?.id ?? '';
		return {
			room: toRowFromDetail(r),
			members: r.members.map((m) => toMember(m, selfId, this.away, this.pings.of(m.id))),
		};
	}

	async setReady(v: boolean): Promise<void> {
		this.sent();
		await this.lobby.setSelfData({ ready: v ? 'true' : 'false' });
	}

	async setSelfData(patch: Record<string, string | null>): Promise<void> {
		this.sent();
		try {
			await this.lobby.setSelfData(patch);
		} catch (err) {
			throw asNetError(err);
		}
	}

	async setRoomData(patch: Record<string, string | null>): Promise<void> {
		this.sent();
		try {
			await this.lobby.setRoomData(patch);
		} catch (err) {
			throw asNetError(err);
		}
	}

	/**
	 * Host only: mark the room `playing`. It stays joinable — whoever comes now waits for the next
	 * match (`net/roster.ts`). The match's own start barrier is `MatchSession`'s, not this.
	 */
	async begin(): Promise<void> {
		this.sent();
		try {
			await this.lobby.setRoomData({ state: 'playing' });
		} catch (err) {
			throw asNetError(err);
		}
	}

	/** Host only — the undo of {@link begin}. The selection keys go with it: a room that is a
	 *  lobby again must not carry half a match's worth of phase, countdown and CPU roster. */
	async reopen(): Promise<void> {
		this.sent();
		try {
			await this.lobby.setRoomData({
				state: 'lobby',
				phase: null,
				countdownStart: null,
				hoverIdx: null,
				cpus: null,
				machines: null,
			});
		} catch (err) {
			throw asNetError(err);
		}
	}

	/**
	 * The one place the game is handed real bytes — see {@link MatchLink}.
	 *
	 * `unreliable` is `false` on the dev server (and on any plain WebSocket), so an "unreliable"
	 * input packet goes out reliably there; the caps are passed up rather than hidden because the
	 * netcode above shrinks its redundancy window when TCP is already retransmitting.
	 */
	link(): MatchLink | null {
		const self = this.lobby.self;
		if (!self) return null;
		const caps = this.lobby.caps;
		return {
			selfId: self.id,
			unreliableOk: caps.unreliable,
			maxUnreliableBytes: caps.maxUnreliableBytes,
			topology: caps.topology,
			send: (to, ch, data, reliable) => this.lobby.send(to, ch, data, reliable ? 'reliable' : 'unreliable'),
			onMessage: (cb) => this.lobby.on('message', (m) => cb(m.from, m.ch, m.data)),
		};
	}

	/**
	 * Feature-detected rather than typed on `INetLobby`: the adapters whose traffic goes straight
	 * between players can say how it arrives, and Steam genuinely cannot. `'none'` where a fast lane
	 * exists means that it was tried and is not there — the traffic is relayed.
	 */
	peerLink(id: string): 'direct' | 'relay' | 'connecting' | 'unknown' {
		const lobby = this.lobby as { links?: () => { id: string; link: string }[]; rtcEnabled?: boolean };
		switch (lobby.links?.().find((l) => l.id === id)?.link) {
			case 'rtc':
				return 'direct';
			case 'connecting':
				return 'connecting';
			default:
				return lobby.rtcEnabled ? 'relay' : 'unknown';
		}
	}

	async viaTurn(id: string): Promise<boolean> {
		if (!(this.lobby instanceof P2pLobby)) return false;
		return (await this.lobby.pathTo(id).catch(() => null))?.relayed === true;
	}

	departure(id: string): Departure | undefined {
		return this.departures.get(id);
	}

	on(ev: NetEvent, cb: NetListener): () => void {
		let set = this.listeners.get(ev);
		if (!set) {
			set = new Set();
			this.listeners.set(ev, set);
		}
		set.add(cb);
		return () => set!.delete(cb);
	}

	private sent(): void {
		this.lastSentAt = Date.now();
	}

	private emit(ev: NetEvent, why?: LeaveReason): void {
		for (const cb of this.listeners.get(ev) ?? []) cb(why);
	}

	dispose(): void {
		for (const off of this.offs) off();
		this.offs = [];
		this.pings.dispose();
		this.listeners.clear();
		this.lobby.dispose();
	}
}
