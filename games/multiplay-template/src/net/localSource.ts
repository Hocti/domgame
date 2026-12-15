// A `NetSource` with nothing on the other end — single player, and the same screens.
//
// The point is not to fake a network. It is that "who else is in this match, what have they
// picked, are they ready, which venue won" is the *same question* offline and online, so it
// should have one answer and one set of screens reading it. `NetSource` already is that
// question; single player is simply its degenerate instance — one member, who is trivially the
// host, with a delivery time of zero.
//
// **Zero, exactly.** Every write here lands before the call returns, and `currentRoom()` shows it
// on the very next read — not next frame, not next microtask. That is the one deliberate
// difference from `LobbySource`, and it is what makes this the honest baseline: a screen that
// misbehaves here is broken on its own terms, with no latency, no reordering and no packet loss
// to blame it on. If it cannot work offline it certainly cannot work online.
//
// The flip side is a trap worth naming: code that only ever runs against this source can come to
// depend on the echo being instant (writing room data and reading it back in the same statement).
// `LobbySource` will not do that, which is why the shared screens are written to react to the
// `'room'`/`'members'` events either way rather than to read back what they just wrote.
//
// Not implemented on purpose: `listRooms`/`roomDetail`/`joinRoom` throw. There is no directory to
// browse when the only room is the one this object *is* — and `caps().listRooms` is false, which
// is the flag every screen is already required to branch on (§5 of the plan, "lock, don't hide").
//
// **One member, however many people.** Four controllers on one sofa used to be four *members* of
// this room — a shape no remote transport can produce, and the reason couch play and online play
// had two implementations of the same screen. They are now four **seats** belonging to this
// machine's one member, exactly as they would be on any other machine in an online room (see
// `net/seats.ts`). Everything a screen used to need `addSeat`/`setDataFor` for is `setSelfData`
// now, which is the one method every source already has.
import { t2 } from '../i18n';
import {
	NetError,
	type CreateOpts,
	type JoinCheck,
	type MemberRow,
	type NetEvent,
	type NetListener,
	type NetSource,
	type RoomRow,
	type SelfInfo,
	type SourceCaps,
} from './viewModel';

const SELF_ID = 'local-self';

export class LocalSource implements NetSource {
	private readonly _self: SelfInfo;
	private _room: RoomRow | null = null;
	/** Everyone on this machine. `[0]` is the player who opened the room; the rest joined. */
	private _members: MemberRow[] = [];
	private readonly _listeners = new Map<NetEvent, Set<NetListener>>();

	constructor(userName: string) {
		this._self = { id: SELF_ID, name: userName || t2('Player 1') };
	}

	self(): SelfInfo {
		return this._self;
	}

	caps(): SourceCaps {
		// `topology: 'local'` is what tells the shared screens they may start a real match when the
		// venue is confirmed: there is no second machine whose inputs would have to be replicated
		// first, which is the only thing standing between the online path and doing the same.
		// `createRoom: true` even with no server anywhere: opening a room here is what single
		// player *is*, and the screens that read this flag are asking "may I offer it", not
		// "is there a socket".
		return {
			listRooms: false,
			createRoom: true,
			invite: false,
			roomCodes: false,
			kick: false,
			transferHost: false,
			topology: 'local',
		};
	}

	//room=====================================================================

	async listRooms(): Promise<RoomRow[]> {
		throw new NetError(t2('There is no server to browse.'), 'unsupported');
	}

	async roomDetail(): Promise<{ room: RoomRow; members: MemberRow[] }> {
		throw new NetError(t2('There is no server to browse.'), 'unsupported');
	}

	canJoin(): JoinCheck {
		return { ok: false, reason: 'gone' };
	}

	async joinRoom(): Promise<void> {
		throw new NetError(t2('There is no server to browse.'), 'unsupported');
	}

	/** The whole of "going online" for a local match: one room, one member, already inside it. */
	async createRoom(opts: CreateOpts): Promise<string> {
		const id = 'local-room';
		this._room = {
			id,
			name: opts.name,
			hostName: this._self.name,
			mode: opts.mode,
			level: opts.level,
			members: 1,
			maxMembers: opts.maxMembers,
			region: 'local',
			lock: 'none',
			state: 'lobby',
			joinable: false,
			private: false,
			createdAt: Date.now(),
			data: {},
		};
		this._members = [
			{
				id: SELF_ID,
				name: this._self.name,
				// Host, because someone has to be: every host-only decision in the shared screens
				// (the CPU roster, the countdown, the venue) belongs to whoever opened the room.
				// "Single player has no host" is true of the *player's* experience, and that is
				// exactly what it should stay — nothing on screen says the word.
				isHost: true,
				ready: false,
				pingMs: undefined,
				// Not 'connected' as a white lie: there is genuinely nothing between this player
				// and the match, which is what the waiting room's link column would report if it
				// were ever shown one of these (it is not — a local room skips it).
				link: 'connected',
				isSelf: true,
				data: {},
			},
		];
		this.emit('room');
		this.emit('members');
		return id;
	}

	async leaveRoom(): Promise<void> {
		this._room = null;
		this._members = [];
		this.emit('members');
		this.emit('room');
	}

	/** Nobody else is in a local room, so leaving it *is* closing it. */
	async closeRoom(): Promise<void> {
		await this.leaveRoom();
	}

	async kick(): Promise<void> {
		// There is nobody else in a local room — see `caps().kick`, always false here.
		throw new NetError(t2('There is no one else to kick.'), 'unsupported');
	}

	async transferHost(): Promise<void> {
		// You are the only machine here — see `caps().transferHost`, always false.
		throw new NetError(t2('There is no one else to hand the room to.'), 'unsupported');
	}

	async invite(): Promise<string | null> {
		throw new NetError(t2('There is no server to invite through.'), 'unsupported');
	}

	currentRoom(): { room: RoomRow; members: MemberRow[] } | null {
		return this._room && this._members.length > 0
			? { room: { ...this._room, members: this._members.length }, members: this._members }
			: null;
	}

	//state====================================================================

	async setReady(v: boolean): Promise<void> {
		this._members = this._members.map((m) => ({ ...m, ready: v }));
		this.emit('members');
	}

	async setSelfData(patch: Record<string, string | null>): Promise<void> {
		this._members = this._members.map((m) => ({ ...m, data: applyPatch(m.data, patch) }));
		this.emit('members');
	}

	async setRoomData(patch: Record<string, string | null>): Promise<void> {
		if (!this._room) return;
		this._room = { ...this._room, data: applyPatch(this._room.data, patch) };
		this.emit('room');
	}

	async begin(): Promise<void> {
		if (!this._room) return;
		this._room = { ...this._room, state: 'playing', joinable: false };
		this.emit('room');
	}

	/** Here for the interface, and harmless: a local room has no host to lose. */
	async reopen(): Promise<void> {
		if (!this._room) return;
		this._room = { ...this._room, state: 'lobby' };
		this.emit('room');
	}

	/** Nobody to send to: every seat in this match is at this keyboard. See {@link MatchLink}. */
	link(): null {
		return null;
	}

	//events===================================================================

	on(ev: NetEvent, cb: NetListener): () => void {
		let set = this._listeners.get(ev);
		if (!set) {
			set = new Set();
			this._listeners.set(ev, set);
		}
		set.add(cb);
		return () => set!.delete(cb);
	}

	private emit(ev: NetEvent): void {
		for (const cb of [...(this._listeners.get(ev) ?? [])]) cb();
	}

	dispose(): void {
		this._listeners.clear();
		this._room = null;
		this._members = [];
	}
}

/** `null` deletes the key — the same convention `INetLobby` and every other source uses. */
function applyPatch(
	data: Readonly<Record<string, string>>,
	patch: Record<string, string | null>
): Record<string, string> {
	const next = { ...data };
	for (const [k, v] of Object.entries(patch)) {
		if (v === null) delete next[k];
		else next[k] = v;
	}
	return next;
}
