// Putting a self-hosted room on a public noticeboard, and taking it off again.
//
// A player who hosts their own game has an address and a problem: how does anyone else learn it?
// There are exactly two answers, and the host picks one on the host panel:
//
//  1. **Tell them yourself.** Read the address out, paste it into a chat. Nothing leaves this
//     machine, and only the people you told can find the room. This is the default.
//  2. **List it on a room directory** (`libs/netkit/netdir`) — a tiny HTTP service that holds nothing but
//     "these rooms exist, at these addresses". Anyone pointed at that directory sees the room and
//     can join it.
//
// The directory never carries a packet of the match: it hands out an address, the player connects
// to the host's own server, and it is out of the story. That is the whole reason a player can be
// asked to run one, or to trust somebody else's.
import { RoomListing, directoryBaseUrl, type RoomAnnounce } from '@domgame-netkit/netdir';
import type { NetSource } from './viewModel';
import { DIRECTORY_GAME_ID, logLabel } from '../identity';

/** The one live listing, or null. Module-level for the same reason `netSource()` is: "is my room
 *  listed" is a property of the app, not of whichever screen happens to be showing. */
/** `data.kind` on a listing that names a whole server (`transport.ts` `HostingMode` `server`)
 *  rather than one room: joining it opens that server's room list. */
export const SERVER_LISTING = 'server';

let live: RoomListing | null = null;
let lastError: Error | null = null;
/** Unsubscribes the listing from the room it describes — see {@link AnnounceOpts.room}. */
let unwatch: (() => void)[] = [];

/** Null when this machine is not advertising a room anywhere. */
export function listedRoom(): { url: string; directory: string } | null {
	return live?.room ? { url: live.room.url, directory: live.room.id } : null;
}

/**
 * Whether the most recent heartbeat failed, so a screen can show "not listed right now".
 *
 * Deliberately not an error the game reacts to. A directory that blinks must not take a running
 * match down with it — everyone already in the room is unaffected, and the listing comes back on
 * the next beat. See `RoomListing.refresh`.
 */
export function listingError(): Error | null {
	return lastError;
}

export type AnnounceOpts = {
	/** What the player typed — `rooms.example.com:9000` or a full URL. */
	directory: string;
	/** The port this machine's own lobby server is listening on. */
	port: number;
	roomName: string;
	hostName: string;
	maxPlayers: number;
	locked: boolean;
	/** Mode, level, region — handed back verbatim in the listing, so a browser can show them. */
	data: Record<string, string>;
	/**
	 * The room the listing describes, when it describes one. The listing then follows it: head
	 * count, name, lock and whether it is playing are pushed the moment they change, because a row
	 * that still says "1/4, in the lobby" for a full room mid-match sends players to a refusal.
	 */
	room?: NetSource;
};

/**
 * Start advertising this machine's room, and keep it advertised.
 *
 * Throws if the directory cannot be reached or refuses: the player pressed a button that said
 * "list my room", so being unable to is something they have to be told there and then. Everything
 * after the first announce is silent — see {@link listingError}.
 *
 * **No host is sent with the address**, only the port. The directory fills in where the
 * announcement came from, which is the one address a machine behind a home router cannot discover
 * for itself and the directory can see for certain.
 */
export async function announceRoom(opts: AnnounceOpts): Promise<void> {
	const base = directoryBaseUrl(opts.directory);
	if (!base) throw new Error('That does not look like a directory address.');
	await stopAnnouncing();

	const announce: RoomAnnounce = {
		game: DIRECTORY_GAME_ID,
		name: opts.roomName,
		hostName: opts.hostName,
		address: { port: opts.port },
		players: 1,
		maxPlayers: opts.maxPlayers,
		locked: opts.locked,
		state: 'lobby',
		data: opts.data,
	};
	const listing = new RoomListing(base, announce, {
		onError: (err) => {
			lastError = err;
			console.warn(`[${logLabel('Dir')}] the room directory did not answer —`, err.message);
		},
	});
	// Held as `live` *before* the first announce resolves, so a `stopAnnouncing` (leaving, going
	// back) that lands while it is in flight still reaches it rather than leaving it listed.
	live = listing;
	try {
		await listing.start();
	} catch (err) {
		if (live === listing) live = null;
		throw err;
	}
	lastError = null;
	const room = opts.room;
	// Not if a `stopAnnouncing` landed while the first announce was in flight.
	if (!room || live !== listing) return;
	const follow = (): void => void refreshListing(room);
	unwatch = [room.on('members', follow), room.on('room', follow)];
	follow();
}

/** Push what the room looks like now. A no-op once nothing is listed or the room is gone. */
async function refreshListing(src: NetSource): Promise<void> {
	const room = src.currentRoom();
	if (!live || !room) return;
	await live.update({
		name: room.room.name,
		players: room.members.length,
		maxPlayers: room.room.maxMembers,
		locked: room.room.lock !== 'none',
		state: room.room.state,
	});
}

/**
 * Take the room off the list. Best-effort — the directory's TTL removes it within a minute either
 * way, so this is a courtesy rather than something to make a player wait for or see an error from.
 */
export async function stopAnnouncing(): Promise<void> {
	const listing = live;
	live = null;
	lastError = null;
	for (const off of unwatch.splice(0)) off();
	await listing?.stop();
}
