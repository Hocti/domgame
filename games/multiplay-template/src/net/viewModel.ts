// The shape the lobby screens are allowed to know about — and the *only* one.
//
// No screen under src/screens/ may touch `INetLobby` (or, today, the fake data) directly.
// Everything goes through `NetSource`, so swapping the fake provider for the real one is one
// `new` in src/net/transport.ts rather than an edit to five screens. That indirection is the
// whole reason the fake layer is worth building: it is the seam, not a stub to be thrown away.
//
// Rows are deliberately *flat and already-decoded*: strings that are ready to display (or a
// translation key), numbers that are numbers, no `Record<string,string>` metadata in sight.
// Decoding room data into this shape is `LobbySource`'s job (M3) and lives in one file.
import type { MatchLink } from '@domgame-netkit/netplay';
import type { LeaveReason, PathReport } from '@domgame-netkit/netlobby';
import type { Departure } from 'roompanel';

/** Which locked doors a room has. `'none'` is the common case and sorts first. */
export type RoomLock = 'none' | 'pw' | 'friend' | 'pw+friend';

/** One row of the room list. `RoomBrief` is all the transport gives us — no member list. */
export type RoomRow = {
	id: string;
	name: string;
	hostName: string;
	/** Untranslated keys, so sorting is on the key and display goes through `t()`. */
	mode: string;
	level: string;
	members: number;
	maxMembers: number;
	region: string;
	lock: RoomLock;
	state: 'lobby' | 'playing';
	joinable: boolean;
	/** Not in anybody's room list: entered only by its code. */
	private: boolean;
	/** Epoch ms. Only used for "created N minutes ago". */
	createdAt: number;
	/**
	 * The room's raw replicated key/value bag, read-only passthrough. `RoomRow`'s other fields
	 * are the handful common enough to decode from M0 on; everything past character select
	 * (match rules, the CPU roster, the synced countdown clock, the chosen venue) is game-specific
	 * and numerous enough that baking each into a typed field here would tie this generic net
	 * layer to one game's shape. Screens that need those read this directly — see
	 * `OnlineCharSelectScreen.ts` / `StageSelectScreen.ts` for the convention (one room-data key
	 * per concern, host-authoritative, written only through {@link NetSource.setRoomData}).
	 */
	data: Readonly<Record<string, string>>;
};

/** One member of a room, as the waiting room and the detail pane show them. */
export type MemberRow = {
	id: string;
	name: string;
	avatarUrl?: string;
	isHost: boolean;
	ready: boolean;
	pingMs?: number;
	/** `unstable`: out of contact, with its place in the room kept while it tries to come back. */
	link: 'connecting' | 'connected' | 'unstable';
	isSelf: boolean;
	/** Raw passthrough of this member's own data — see {@link RoomRow.data}. A member may only
	 *  write their own (via {@link NetSource.setSelfData}), never another's. */
	data: Readonly<Record<string, string>>;
};

/** What the create-room panel produces. */
export type CreateOpts = {
	name: string;
	maxMembers: number;
	visibility: 'public' | 'friends' | 'private';
	password: string; // '' = no password
	mode: string;
	level: string;
	region: string;
};

/** Why a join was refused, in a form the UI can both act on and explain. */
export type JoinBlock = 'full' | 'needPassword' | 'needFriend' | 'wrongPassword' | 'gone';

/** The reason a room cannot be entered right now, or null when it can. */
export type JoinCheck = { ok: true } | { ok: false; reason: JoinBlock };

export type SelfInfo = { id: string; name: string };

/** What a transport can do. Screens hide or lock UI from this rather than from its identity. */
export type SourceCaps = {
	/** false → the room list is impossible; the screen offers "join by code" instead. */
	listRooms: boolean;
	/**
	 * false → this connection can show rooms but cannot open one, so [Create room] is locked.
	 *
	 * True of every lobby server and false of a **room directory** (`net/dirSource.ts`), which
	 * holds addresses of rooms hosted elsewhere and has nowhere to put a new one. Separate from
	 * {@link listRooms} because they are genuinely independent: Steam can do both, a directory can
	 * only browse, and a transport with no directory at all can only create.
	 */
	createRoom: boolean;
	invite: boolean;
	/**
	 * A room's id is a code: unguessable, and all a friend needs to come in. So a room may be
	 * private, and is shared as a code or a link (`screens/roomLink.ts`).
	 */
	roomCodes: boolean;
	kick: boolean;
	/** The host can hand the room to a named member. Steam and the dev server both can; the
	 *  fixtures cannot, and the room panel draws no crown where this is false. */
	transferHost: boolean;
	/**
	 * `'relay'` makes every ping a via-server number, which the UI must mark as such.
	 *
	 * `'local'` is single player: nobody else is in this match, so there is no one to replicate
	 * inputs to and the shared screens may start the match themselves the moment the venue is
	 * confirmed. It is also the flag for "there is no server here" — leaving a local room returns
	 * to the main menu, not to a room list that cannot exist. See `localSource.ts`.
	 */
	topology: 'mesh' | 'relay' | 'local';
};

/**
 * The match's own seam onto the transport: bytes, to and from named peers. Defined by
 * `@hocti/netplay` (the match layer speaks it) and re-exported here because every `NetSource`
 * hands one out — see {@link NetSource.link}.
 *
 * Deliberately *not* folded into `NetSource`'s method list. Everything else there is lobby state —
 * replicated key/value bags that arrive as events and are read whenever a screen renders. This is
 * the opposite: 60 packets a second, fire-and-forget, and no screen may touch it. Keeping it
 * behind one accessor is what stops "the lobby seam" from quietly becoming "the network".
 *
 * `null` from {@link NetSource.link} means there is nothing on the other end (single player, the
 * couch, the fixture source) — the match runs unsynchronised because there is nobody to
 * synchronise with, which is the one case where that is not a lie.
 */
export type { MatchLink } from '@domgame-netkit/netplay';

/**
 * Events a screen can subscribe to. `off` is the returned function — always call it.
 *
 * `'closed'` and `'disconnected'` are both "something went wrong while I was in a room", but at
 * different severities, and a screen must react to them differently: `'closed'` (the room itself
 * closed — kicked, host closed it) leaves the *connection to the server* alive, so there is
 * somewhere useful to fall back to — the room list. `'disconnected'` means the transport itself
 * died (see `LobbySource`'s wiring of `INetLobby`'s own fatal `'error'`); nothing here still
 * works, so there is nothing left to land on but the main menu. See `screens/netLifecycle.ts`,
 * which every in-room screen wires both of these through identically.
 */
export type NetEvent = 'rooms' | 'members' | 'room' | 'closed' | 'disconnected';

/** `why` comes with `'closed'`. `kicked`: the room goes on, and the host removed this machine from it. */
export type NetListener = (why?: LeaveReason) => void;

/**
 * Everything the lobby screens need from the network, and nothing else.
 *
 * Every method that can fail rejects with a `NetError`; screens show `err.message` and stay
 * where they are. Nothing here throws synchronously.
 */
export interface NetSource {
	self(): SelfInfo | null;
	caps(): SourceCaps;

	listRooms(): Promise<RoomRow[]>;
	roomDetail(id: string): Promise<{ room: RoomRow; members: MemberRow[] }>;
	/** Local pre-check for the detail pane's [Join] button — the host still has the final say. */
	canJoin(room: RoomRow): JoinCheck;

	createRoom(opts: CreateOpts): Promise<string>;
	joinRoom(id: string, password?: string): Promise<void>;
	leaveRoom(): Promise<void>;
	/**
	 * Host only: end the room for everybody, rather than handing it on.
	 *
	 * **This exists because leaving is not closing.** Every transport worth supporting migrates a
	 * room to its oldest remaining member when the host disappears (`caps.hostAutoMigrate`, matching
	 * a Steam lobby), which is right for a host that *crashed* and wrong for a host that chose to
	 * go: the room lives on under somebody who never asked to run it. Closing is the other answer,
	 * and the host is asked which they meant — see `screens/leaveRoom.ts`.
	 *
	 * Everyone else sees it exactly as they see any other involuntary exit (`'closed'`), so no
	 * screen needs a case for it. Falls back to a plain leave where the transport cannot remove
	 * anybody, which is honest: the room migrates, and that is what the player is told.
	 */
	closeRoom(): Promise<void>;
	/**
	 * Host only — rejects otherwise. Fires `'members'` for everyone once it round-trips; the
	 * kicked member sees the room disappear from under them the same way any other departure
	 * does. Only offered where {@link SourceCaps.kick} is true.
	 *
	 * **A kick lasts as long as the room does.** A player who is merely removed can press Join
	 * again a second later, which is not a kick, it is an inconvenience. Where the transport holds
	 * bans (`netlobby`'s `caps.bans` — its own server) the kick says so and the server refuses the
	 * player's later joins under an identity that survives reconnecting. Where it cannot (Steam),
	 * the banned ids are kept in room data (so they survive the host migrating) and re-kicked on
	 * sight; see `LobbySource.enforceBans`. Either way the caller does nothing different.
	 */
	kick(id: string, reason?: string): Promise<void>;
	/**
	 * Host only — hand the room over and stop being host, at once and for everyone.
	 *
	 * The one control on the room panel with no undo, which is why the panel confirms it: the
	 * new host is the only person who can hand it back, and they may not want to.
	 */
	transferHost(id: string): Promise<void>;
	/** Opens the transport's native invite surface, or returns its shareable room code. */
	invite(): Promise<string | null>;

	/** The room we are in, or null. Both the room and its members, as the waiting room wants them. */
	currentRoom(): { room: RoomRow; members: MemberRow[] } | null;
	setReady(v: boolean): Promise<void>;
	/** Host only: mark the room as playing. It stays joinable — see `net/roster.ts`. */
	begin(): Promise<void>;
	/**
	 * Host only: the exact undo of {@link begin} — everybody is back in the waiting room.
	 *
	 * The host ended the match from its pause menu; or it vanished half way through character
	 * select and the room migrated to someone who never chose to run it (`screens/netLifecycle.ts`).
	 */
	reopen(): Promise<void>;

	/** Anyone, for their own member data only. A `null` value deletes that key. Fires `'members'`
	 *  for everyone in the room, including the caller, once the change round-trips. */
	setSelfData(patch: Record<string, string | null>): Promise<void>;
	/** Host only — rejects otherwise. A `null` value deletes that key. Fires `'room'` for
	 *  everyone, including the caller, once the change round-trips. */
	setRoomData(patch: Record<string, string | null>): Promise<void>;

	/** The byte channel a running match sends input over, or null when nobody else is playing. */
	link(): MatchLink | null;

	/**
	 * Diagnostics only: how this peer's fast traffic is physically reaching them right now.
	 *
	 * Optional, and every screen that reads it must cope with `'unknown'`, because most transports
	 * genuinely cannot answer — Steam does not expose it, and a plain relay has nothing to tell.
	 * It exists for the F8 overlay, where "your opponent is being relayed" is the difference
	 * between a player thinking the game is bad and knowing their network is.
	 *
	 * Deliberately not part of `caps` or of any decision the game makes: nothing may *behave*
	 * differently based on this. The moment it does, the whole point of one interface over four
	 * transports is gone.
	 */
	peerLink?(id: string): 'direct' | 'relay' | 'connecting' | 'unknown';

	/** Whether what this peer and this machine say to each other goes through a TURN server. */
	viaTurn?(id: string): Promise<boolean>;
	/** Why this peer, who has just gone, went. */
	departure?(id: string): Departure | undefined;

	on(ev: NetEvent, cb: NetListener): () => void;
	dispose(): void;
}

/** A failure with a message already fit to put in front of a player. */
export class NetError extends Error {
	constructor(
		message: string,
		readonly code: string = 'error',
		/** With `peer_unreachable`: what each machine had to offer. */
		readonly path?: PathReport
	) {
		super(message);
		this.name = 'NetError';
	}
}
