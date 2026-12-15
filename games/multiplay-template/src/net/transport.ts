// The ways to get online, and the one live connection at a time.
//
// §5 of the plan: *lock, don't hide*. An unfinished transport stays in the list, greyed, still
// reachable by the cursor, with a `lockhelp` saying why — a player who can select it and read
// "the public relay is not finished yet" has learnt something; a player shown three options
// where the docs mention four thinks their build is broken.
//
// The exception is Steam, which is `available: false` *outside* the Steam shell. That is not
// coyness about an unfinished feature: offering "connect through Steam" in a browser tab is
// offering something that cannot exist there, and no lockhelp makes that less confusing.
//
// Inside the Steam shell "lock, don't hide" applies again, and it has to. Hiding the row whenever
// the client was not answering is exactly how a *Steam build* came to offer "Simulated Steam" and
// no Steam at all, with nothing on screen to say why. There the row always stays: locked, and
// carrying the main process's own init error, which is the only thing that answers "why not here".
//
//the four shapes a connection can have=========================================
//
// Every id below is one of four things, and the list is short because those are the only four
// arrangements that exist:
//
//  1. **Somebody else's lobby server holds the rooms** — Steam, the dev server, a public relay.
//     You connect, you browse, you join or create. `steam`, `mocksteam`, `join`, `ws`.
//  2. **You are the server** (`host`). The room is on this machine; there is nothing to browse
//     because there is exactly one room, and the address is the thing you have to give out.
//  3. **You are connecting straight to somebody who is** (`join`, given a friend's address).
//     Same code as 1 — a host's server is an ordinary `netlobby` server — except that a
//     single-room server has nothing to list, so the game walks straight into the room.
//  4. **A directory tells you where other people's rooms are** (`directory`). It holds addresses,
//     not rooms; joining one is case 3 with the address looked up instead of typed.
//  5. **A player's own page is the server** (`online`). Case 2 without a socket to listen on: the
//     host's page runs the room, every other player holds a WebRTC channel to it, and a small
//     HTTP service (`libs/netkit/netsignal`) lists the rooms and passes the two descriptions a WebRTC
//     connection needs. The one arrangement a browser build can host.
import { P2pLobby, WsLobby, turnIceServer, type Rendezvous } from '@domgame-netkit/netlobby';
import { SignalClient, signalBaseUrl } from '@domgame-netkit/netsignal';
import { directoryBaseUrl } from '@domgame-netkit/netdir';
import { canHostLobby, detectTarget, hostLobby, hostedLobby, isDevMode, stopHostingLobby } from 'platform_env';
import { steamInfo, steamSnapshot } from 'steam_api';
import { t, t2 } from '../i18n';
import { DirSource } from './dirSource';
import { FakeNetSource } from './fakeSource';
import { LobbySource } from './lobbySource';
import { LocalSource } from './localSource';
import { createSteamLobby } from '@domgame-netkit/netlobby-steam';
import { ONLINE_ROOM_GAME, SIGNAL_SERVER, STEAM_LOBBY_PROTOCOL } from '../identity';
import { mySeats } from './seats';
import { guessRegion } from './catalog';
import { roomWait } from './roomTuning';
import { announceRoom, SERVER_LISTING, stopAnnouncing } from './roomDirectory';
import { settings } from '../store/settings';
import type { CreateOpts, NetSource } from './viewModel';

export type TransportId = 'steam' | 'online' | 'host' | 'join' | 'directory' | 'mocksteam' | 'ws';

/**
 * Where `mocksteam` looks when nobody has typed an address — the dev server on this machine.
 *
 * Here rather than on the connect form because it is a property of the transport, and the form is
 * no longer the only thing that opens one (the dev F5 shortcut does too, `devFlow.ts`).
 */
export const DEFAULT_SERVER = 'ws://localhost:8787';

/** Which panel a transport opens before it can connect. */
export type TransportForm =
	/** Name + `ws://` address, then connect. `screens/ConnectPanel.ts`. */
	| 'connect'
	/** Room settings + who may reach it, then *become* the server. `screens/HostDetailPanel.ts`. */
	| 'host'
	/** A directory's `host:port`, then browse it. `screens/DirectoryPanel.ts`. */
	| 'directory';

export type TransportEntry = {
	id: TransportId;
	label: string; // untranslated (t2)
	help: string;
	/** false → the row is not rendered at all. Steam and hosting are the only users. */
	available: boolean;
	/** false → rendered, selectable, not pressable; `lockReason` says why. */
	enabled: boolean;
	lockReason?: string;
	/** Which panel to open first, or undefined to connect straight away. */
	form?: TransportForm;
};

/**
 * Can this build really open a Steam lobby right now? Both halves matter: the Steam shell with
 * Steam not running is as unable to open one as a browser is.
 */
function steamReady(): boolean {
	return steamInfo().available && createSteamLobby({ protocol: STEAM_LOBBY_PROTOCOL }) !== undefined;
}

/**
 * Why the Steam row is locked — the `lockhelp` a player reads when they select it.
 *
 * The startup snapshot carries the main process's own failure (`steam_api/node`'s `initError`):
 * no Steam client, no SDK redistributable, an appid this account cannot see. That is the sentence
 * worth putting on screen, and it is why the row is shown rather than hidden.
 *
 * Translated **here** rather than stored as a `t2` key, because it embeds a message from the SDK
 * and so has no static key for the hint bar to look up. (The bar runs `t()` over its text again;
 * on an already-translated string that is the identity.)
 */
function steamLockReason(): string {
	const why = steamSnapshot()?.error;
	return why
		? t('Steam is not answering — {{why}}', { why })
		: t('Start this build through a signed-in Steam client to use Steam lobbies.');
}

export function transports(): TransportEntry[] {
	const steamLive = steamReady();
	// A `server`-mode server runs with nobody in a room to end it, so this row is where it is
	// stopped. (A `play` one never shows here: it stops when its host leaves the room.)
	const serving = currentHostingMode() === 'server';
	return [
		{
			id: 'steam',
			label: t2('Steam'),
			help: t2('Connect through Steam lobbies and your friends list.'),
			// Shown wherever it could ever work — see this file's header for why the Steam shell
			// keeps the row even when the client is unreachable, and why nothing else does.
			available: steamLive || detectTarget() === 'steam',
			enabled: steamLive,
			lockReason: steamLive ? undefined : steamLockReason(),
		},
		{
			id: 'online',
			label: t2('Online rooms'),
			help: t2(
				'Rooms other players have opened, or open your own. Players connect straight to each other; nothing to install or run.'
			),
			// A Steam build plays through Steam only; its players are on Steam's lobbies, not here.
			available: P2pLobby.supported() && detectTarget() !== 'steam',
			enabled: true,
			form: 'connect',
		},
		{
			id: 'host',
			label: serving ? t2('Stop server') : t2('Host a game'),
			help: serving
				? t2('Your server is running for other players. Stop it — everyone on it is disconnected.')
				: t2(
						'Run the game on this machine and let others connect to you. One room, yours, no server to deploy.'
					),
			// A browser tab has no node runtime and cannot listen on a socket. Hidden rather than
			// locked, for the same reason Steam is hidden outside the Steam shell: it is not a
			// feature this build will one day gain, it is one this *kind* of build cannot have.
			available: canHost(),
			enabled: true,
			form: 'host',
		},
		{
			id: 'join',
			label: t2('Join a game'),
			help: t2(
				'Connect to an address someone gave you, or to a public server. Direct between players where it can be.'
			),
			available: true,
			enabled: true,
			form: 'connect',
		},
		{
			id: 'directory',
			label: t2('Room directory'),
			help: t2('Browse rooms other players have listed on a directory, and join one straight from the list.'),
			available: true,
			enabled: true,
			form: 'directory',
		},
		{
			id: 'mocksteam',
			label: t2('Simulated Steam'),
			help: t2('Connect to a local dev server that imitates Steam rooms and P2P.'),
			available: true,
			enabled: true,
			form: 'connect',
		},
		{
			id: 'ws',
			label: t2('Online (relay only)'),
			help: t2(
				'Developer option: the same connection as Join a game with the direct link switched off, so every packet goes through the server.'
			),
			// **A developer's isolation switch, not a choice a player has.** It is the same server,
			// the same rooms and the same code as `join`; the only difference is that `join` also
			// tries to open a direct peer-to-peer channel and *already falls back to the relay by
			// itself* for any pair that cannot have one. So there is nothing this row can do for a
			// player that Join does not do for them automatically — offering both only asks them to
			// choose between "fast when possible" and "never fast", which is not a question. What it
			// is good for is telling "the direct connection is misbehaving" apart from "the game is
			// misbehaving" on a machine you cannot attach a debugger to, and that is a developer's
			// job. Hence hidden rather than locked: "lock, don't hide" (this file's header) is about
			// features a player will one day get, and this is not one.
			available: isDevMode(),
			enabled: true,
			form: 'connect',
		},
	];
}

/**
 * STUN lets two players behind home routers find each other's public address. Google's is the
 * usual free one and is what a small game ships with.
 *
 * The game ships no TURN server: one carries every match that uses it, and somebody pays for that.
 * On a lobby server the pairs that need one — symmetric NAT, some mobile networks, some corporate
 * firewalls — fall back to the server's relay. In an `online` room there is no server to fall back
 * on, so a player may set a TURN relay of their own (`settings.online.turn`).
 */
const STUN: RTCIceServer = { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] };

function iceServers(): RTCIceServer[] {
	const turn = turnIceServer(settings.get().online.turn);
	return turn ? [STUN, turn] : [STUN];
}

/** This player has set a TURN relay of their own. */
export function hasTurn(): boolean {
	return turnIceServer(settings.get().online.turn) !== null;
}

/**
 * The one live source, or null. A module-level singleton because "am I online" is a property of
 * the app, not of whichever screen happens to be showing — the room list, the waiting room and
 * the match all read the same connection, and none of them owns it.
 */
let live: NetSource | null = null;
/** The lobby under {@link live} when a player's page is the server: the one kind with invites to pass by hand. */
let p2p: P2pLobby | null = null;

export function p2pLobby(): P2pLobby | null {
	return p2p;
}

export function netSource(): NetSource | null {
	return live;
}

/**
 * Open a connection to a lobby server. Every id but `steam` and `directory` reaches a `netlobby`
 * server over `opts.serverUrl` and differs only in whether it may open a direct peer-to-peer
 * channel underneath — see the comment inside. Nothing past this function knows which was picked:
 * `LobbySource` is handed an `INetLobby` and the screens are handed a `NetSource`, and both are
 * the same shape for Steam, for a relay, for a peer-to-peer mesh and for the fixtures.
 */
/**
 * The lobby a {@link connect} is still opening, and a counter that names which `connect` is the
 * current one. Together they are what makes a connection cancellable and a double call safe:
 *
 * - **Cancel** ({@link cancelConnect}, and therefore {@link disconnect}) disposes the half-open
 *   lobby — a pending `init` rejects at once instead of waiting out the handshake deadline — and
 *   bumps the counter, so the abandoned `connect` throws {@link ConnectCancelled} rather than
 *   installing a source the player already walked away from.
 * - **Overlap** — a second `connect` while the first is in flight — is the same thing: `connect`
 *   starts with `disconnect()`, which cancels the first. One live connection, ever.
 */
let opening: { dispose(): void } | null = null;
let connectGen = 0;

/** Thrown by a {@link connect} that was cancelled or overtaken. Not a failure to report. */
export class ConnectCancelled extends Error {
	constructor() {
		super('connection cancelled');
		this.name = 'ConnectCancelled';
	}
}

/** Abandon a {@link connect} still in flight. True if there was one. */
export function cancelConnect(): boolean {
	connectGen++;
	if (!opening) return false;
	const lobby = opening;
	opening = null;
	lobby.dispose();
	return true;
}

/** True while a {@link connect} is opening a lobby. */
export function isConnecting(): boolean {
	return opening !== null;
}

/** Open `lobby`, unless this `connect` is cancelled first — see {@link opening}. */
async function open<L extends { init(): Promise<unknown>; dispose(): void }>(lobby: L): Promise<L> {
	const gen = connectGen;
	opening = lobby;
	try {
		await lobby.init();
	} catch (err) {
		if (opening === lobby) opening = null;
		lobby.dispose();
		throw gen === connectGen ? err : new ConnectCancelled();
	}
	if (opening === lobby) opening = null;
	if (gen !== connectGen) {
		lobby.dispose();
		throw new ConnectCancelled();
	}
	return lobby;
}

/**
 * Who this install is to a lobby server's ban list — `WsLobbyOpts.identityToken`. Without it a
 * kick-with-ban would name the connection, and every reconnect gets a new one, so pressing Join
 * again would walk straight back in. Rolled once and kept in settings, so it also survives a
 * restart. Two windows of one install share it, and so are one person to a ban.
 */
function identityToken(): string {
	let key = settings.get().online.clientKey;
	if (!key) {
		key = crypto.randomUUID();
		settings.set({ online: { clientKey: key } });
	}
	return key;
}

/** Stand on a lobby whose server is a player's page; without a `rendezvous`, one that is listed nowhere. */
async function connectP2p(userName: string, rendezvous?: Rendezvous): Promise<NetSource> {
	const lobby = await open(
		new P2pLobby({
			name: userName,
			identityToken: identityToken(),
			game: ONLINE_ROOM_GAME,
			rendezvous,
			iceServers,
			resumeMs: () => roomWait(live?.currentRoom()?.room) * 1000,
		})
	);
	p2p = lobby;
	live = new LobbySource(lobby);
	return live;
}

/** `online` with no signalling server: rooms are listed nowhere, and players pass invites by hand. */
export async function connectManually(userName: string): Promise<NetSource> {
	disconnect();
	return connectP2p(userName);
}

export async function connect(id: TransportId, opts: { userName: string; serverUrl: string }): Promise<NetSource> {
	disconnect();
	if (id === 'steam') {
		const lobby = createSteamLobby({ protocol: STEAM_LOBBY_PROTOCOL });
		if (!lobby) throw new Error('Steam networking is unavailable.');
		live = new LobbySource(await open(lobby));
		return live;
	}
	if (id === 'mocksteam' || id === 'join' || id === 'host' || id === 'ws') {
		// One adapter, four ids. `mocksteam` is the dev server pretending to be Steam's lossy UDP,
		// so it must *not* get a direct channel — a real one would route straight around the
		// emulation the whole transport exists to provide. `join` and `host` ask for the fast lane
		// and silently relay every peer that cannot have one. `ws` is that with the fast lane
		// refused, which is the same connection minus one variable when something needs isolating.
		const lobby = new WsLobby(opts.serverUrl, {
			name: opts.userName,
			identityToken: identityToken(),
			rtc: id === 'mocksteam' ? undefined : { iceServers: iceServers() },
		});
		live = new LobbySource(await open(lobby));
		return live;
	}
	// A real connect can fail, so this one is async even though it cannot — a screen written
	// against a synchronous connect would need rewriting at M3, which is the whole thing we are
	// buying with the fake layer.
	if (id === 'online') {
		const base = signalBaseUrl(opts.serverUrl);
		if (!base) throw new Error(t('That does not look like a server address.'));
		const rendezvous = new SignalClient(base, ONLINE_ROOM_GAME);
		const gen = connectGen;
		// The lobby itself opens no connection until a room is listed or joined, so ask the server
		// one question now: an address that is wrong should fail on the form that took it.
		const health = await rendezvous.health();
		if (gen !== connectGen) throw new ConnectCancelled();
		if (!health.ok) throw new Error(t('That server is not set up to list rooms.'));
		return connectP2p(opts.userName, rendezvous);
	}
	live = new FakeNetSource(opts.userName);
	return live;
}

/** What the connect form asks for an address, per transport: the two kinds are not alike. */
export type AddressRule = {
	/** Used when the field is left empty. */
	fallback: string;
	/** Which `settings.online` key remembers it. */
	saved: 'serverUrl' | 'signalUrl';
	valid(address: string): boolean;
	/** Untranslated (t2). */
	invalid: string;
	help: string;
};

export function addressRule(id: TransportId): AddressRule {
	if (id === 'online')
		return {
			fallback: SIGNAL_SERVER,
			saved: 'signalUrl',
			valid: (address) => signalBaseUrl(address) !== null,
			invalid: t2('That does not look like a server address.'),
			help: t2('The server that lists rooms. Leave it as it is unless someone gave you another.'),
		};
	return {
		fallback: DEFAULT_SERVER,
		saved: 'serverUrl',
		valid: (address) => /^wss?:\/\/.+/.test(address),
		invalid: t2('The server address must start with ws:// or wss://.'),
		help: t2('Address of the dev server, e.g. ws://localhost:8787.'),
	};
}

//browsing a room directory=====================================================

/**
 * Point the room list at a directory rather than at a lobby server.
 *
 * Nothing is connected by this — a directory is an HTTP service and there is no session to open.
 * The connection happens when a room is joined, and `DirSource` performs that handoff through the
 * callback wired below: by the time its `joinRoom()` resolves, `live` is a `LobbySource` talking
 * to the host, and the directory source has been disposed.
 */
export function browseDirectory(opts: { address: string; userName: string }): NetSource {
	const base = directoryBaseUrl(opts.address);
	if (!base) throw new Error('That does not look like a directory address.');
	disconnect();
	const src: DirSource = new DirSource({
		base,
		userName: opts.userName,
		handoff: async (hostUrl, password, browse) => {
			// Deliberately *not* `connect()` first and join second: `connect` calls `disconnect()`,
			// which would dispose the directory source out from under the screen that is mid-press.
			// Build the new connection completely, then swap — so a host that has since quit leaves
			// the player on the room list with an error, rather than on nothing at all.
			const lobby = new WsLobby(hostUrl, {
				name: opts.userName,
				identityToken: identityToken(),
				rtc: { iceServers: iceServers() },
			});
			try {
				await lobby.init();
			} catch (err) {
				lobby.dispose();
				throw new Error(t('That room’s host is not answering — it may have closed.'), { cause: err });
			}
			const next = new LobbySource(lobby);
			try {
				// False means the host's server is up but carrying no room: the match it listed has
				// ended. Without this check the swap below would "succeed" with the player in no room.
				// A listed *server* is browsed: the player lands on its room list and picks or opens a
				// room there. A listed room is walked into.
				if (!browse && !(await enterOnlyRoom(next, password))) throw new Error(t('That room has closed.'));
			} catch (err) {
				next.dispose();
				throw err;
			}
			// The player may have left the directory while this was connecting. Then the new
			// connection belongs to nobody: installing it would resurrect a session they walked away
			// from (and leak whatever `live` holds now).
			if (live !== src) {
				next.dispose();
				throw new Error(t('Cancelled.'));
			}
			src.dispose();
			live = next;
		},
	});
	live = src;
	return live;
}

/**
 * Walk into the one room a single-room server is carrying.
 *
 * A host's server exists to hold one match (`netlobby`'s `maxRooms: 1`), so there is nothing to
 * browse and a room list would be a screen with one row and a [Join] button on it. This is what
 * `join` does instead — and it is also the path a password prompt has to live on, because until
 * now every password was typed on the room list and there is no room list here.
 *
 * Returns false when the server is carrying no room at all, which is not an error: it is what an
 * ordinary relay looks like, and the caller shows the room list for it.
 */
export async function enterOnlyRoom(src: NetSource, password?: string): Promise<boolean> {
	const rooms = await src.listRooms();
	if (rooms.length !== 1) return false;
	await src.joinRoom(rooms[0]!.id, password);
	return true;
}

//being the server yourself=====================================================
//
// A desktop build carries a node runtime, so it can run the lobby server in its own main process
// and let the other players connect straight to it (`packages/electron_shell/src/lobbyServer.ts`).
// It is the same server binary a hosted relay runs, so nothing here or below changes — the game
// still opens a `ws://` connection, and the only difference is that the address happens to be this
// machine. A browser tab cannot do it, which is why this is a capability check rather than a
// platform check.

/** True where this build can be the server. Electron shells only. */
export function canHost(): boolean {
	return canHostLobby();
}

/** The server this app is currently running, or null. */
export function hostedServerUrl(): string | null {
	return hostedLobby()?.url ?? null;
}

/**
 * The address to give the other players, or null when there is nothing to give.
 *
 * Not the same string as {@link hostedServerUrl}: binding widely produces `ws://0.0.0.0:54123`,
 * which is a correct bind and a useless instruction. This is the machine's own address on the
 * network, and it is null when the server is loopback-only — where the honest answer is "nobody
 * else can reach this", not an address that will fail for them.
 */
export function shareableServerUrl(): string | null {
	return hostedLobby()?.lanUrl ?? null;
}

/**
 * What the person starting a server means to do with it — asked before it starts, because the two
 * answers want opposite lifetimes:
 *
 *  - **`play`**: they are hosting *their* match. The server carries that one room and exists for
 *    it, so it stops when they leave the room or disconnect. Nobody else can keep it alive anyway —
 *    it runs in their process — so the room panel offers no host hand-over in this mode.
 *  - **`server`**: they are lending the machine to other people and may never play themselves.
 *    They join no room; the server is a small relay (any number of rooms, each opened by whoever
 *    arrives first) and stays up until they stop it from the Connect panel or quit the game.
 */
export type HostingMode = 'play' | 'server';

let hostingMode: HostingMode | null = null;

/** How the server this app is running was started, or null when it runs none. */
export function currentHostingMode(): HostingMode | null {
	return hostedLobby() ? hostingMode : null;
}

/**
 * Whether this machine may hand its room's host role to someone else. Not in a `play` hosting:
 * the server runs in this player's process, so the room ends when they go whoever holds the title,
 * and a hand-over would only promise the others a room that is about to vanish.
 */
export function canHandOverHost(src: NetSource): boolean {
	return src.caps().transferHost && currentHostingMode() !== 'play';
}

export type HostGameOpts = {
	userName: string;
	room: CreateOpts;
	/** false binds loopback only — two copies of the game on one desk, and no firewall prompt. */
	lan: boolean;
	/** Where to list the room, or absent to keep it to the people you tell yourself. */
	directory?: string;
};

/**
 * Become the server, open the one room on it, and (if asked) put that room on a directory.
 *
 * The order matters and is the order a failure should be discovered in: bind first, because a
 * refused port is the failure a player can do something about; open the room second; announce
 * last, because a directory that will not answer must not cost the player a room they can already
 * play in. If the announce fails, the room stays and the error is thrown for the panel to show —
 * the player is hosting either way, and the choice of whether to retry the listing is theirs.
 */
export async function hostGame(opts: HostGameOpts): Promise<NetSource> {
	// A server left over from an earlier hosting would be handed back unchanged — still bound to
	// the old interface (a loopback-only server listed on a directory is unreachable) and still
	// carrying its single room, so `createRoom` below would be refused. Start from nothing.
	await stopHosting();
	const status = await hostLobby({ lan: opts.lan, singleRoom: true, maxMembers: opts.room.maxMembers });
	if (!status) throw new Error(t('Could not start a server on this machine.'));

	// `connect` disconnects first, and a disconnect stops a `play` server — so the mode is only
	// claimed once this player's connection to it exists.
	const src = await connect('host', { userName: opts.userName, serverUrl: status.url });
	hostingMode = 'play';
	await src.createRoom(opts.room);

	if (opts.directory) {
		await announceRoom({
			directory: opts.directory,
			port: status.port,
			roomName: opts.room.name,
			hostName: opts.userName,
			maxPlayers: opts.room.maxMembers,
			locked: !!opts.room.password,
			data: { mode: opts.room.mode, level: opts.room.level, region: opts.room.region },
			room: src,
		});
	}
	return src;
}

export type HostServerOpts = {
	/** What a directory lists the server as. */
	serverName: string;
	hostName: string;
	/** The member cap of each room on it. */
	maxMembers: number;
	lan: boolean;
	directory?: string;
};

/**
 * Become a server for other people, and join nothing — {@link HostingMode} `server`.
 *
 * A relay rather than a single room: rooms in netlobby close when their last member leaves, so a
 * server meant to outlive any one match cannot be "one room, kept open". Whoever arrives first
 * opens a room from the ordinary room list, and the next group can open another beside it.
 * Returns the address to give out (null when bound to this machine only).
 */
export async function hostServer(opts: HostServerOpts): Promise<string | null> {
	await stopHosting();
	disconnect(); // a server-only host is in no room, on this server or any other
	const status = await hostLobby({ lan: opts.lan, singleRoom: false, maxMembers: opts.maxMembers });
	if (!status) throw new Error(t('Could not start a server on this machine.'));
	hostingMode = 'server';
	if (opts.directory) {
		await announceRoom({
			directory: opts.directory,
			port: status.port,
			roomName: opts.serverName,
			hostName: opts.hostName,
			maxPlayers: opts.maxMembers,
			locked: false,
			// Tells a browsing player's handoff to open this server's room list rather than walk into
			// whichever room happens to be on it — see `browseDirectory`.
			data: { region: guessRegion(), kind: SERVER_LISTING },
		});
	}
	return status.lanUrl;
}

export async function stopHosting(): Promise<void> {
	hostingMode = null;
	await stopAnnouncing();
	await stopHostingLobby();
}

/**
 * Drop the connection and everything hanging off it.
 *
 * The directory listing goes too, and must: a room advertised at an address nobody is listening on
 * is worse than an unlisted one, because it costs every browsing player a failed connection to
 * find out. The TTL would remove it within a minute anyway — this just does not make anyone wait.
 */
export function disconnect(): void {
	cancelConnect();
	p2p = null;
	live?.dispose();
	live = null;
	// A `play` server exists for this player's own room, so it goes when they do. A `server` one is
	// independent of any connection this app holds, and its listing is the server's, not a room's.
	if (hostingMode === 'play') void stopHosting();
	else if (hostingMode !== 'server') void stopAnnouncing();
	// "My seats" is a fact about a session in a room, and there is no room now. Left behind, the
	// next room would open with the last one's roster already in it (see `net/seats.ts`).
	mySeats.reset();
}

/** Single player, through the same seam. No socket, no server, no transport id — just a
 *  `NetSource` whose whole world is this machine (see `localSource.ts` for why that is the same
 *  question as an online room, not a simulation of one).
 *
 * It goes through `live` like every other source precisely so the selection screens cannot tell
 * the difference: one `netSource()` call in the screen, one implementation swapped underneath. */
export function connectLocal(userName: string): NetSource {
	disconnect();
	live = new LocalSource(userName);
	return live;
}

/** True when the current source runs entirely on this machine — see `SourceCaps.topology`. */
export function isLocalSource(): boolean {
	return live?.caps().topology === 'local';
}

/**
 * Steam invite acceptance is intentionally not routed through the room list. The native callback
 * already names one lobby, so browsing first would merely add a race against that lobby filling.
 */
export async function joinSteamInvite(roomId: string): Promise<NetSource> {
	const src = await connect('steam', { userName: '', serverUrl: '' });
	await src.joinRoom(roomId);
	return src;
}

/**
 * Test-only seam. `mocksteam` now opens a real socket (see `connect`), so a UI-flow test that
 * wants `FakeNetSource`'s deliberately hostile, deterministic fixtures (§ its own file header)
 * can no longer get them by asking for the `mocksteam` transport — that id means a real dev
 * server now, on purpose. Installs a source directly, bypassing any transport.
 */
export function setNetSourceForTest(src: NetSource): void {
	live = src;
}
