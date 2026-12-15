// Entering a room, password and all — in one place, because there are now four ways in.
//
// The room list has always had this: press [Join], and if the room is locked, ask for the
// password first. Two more paths need exactly the same behaviour and must not grow their own
// copies of it:
//
//  - **Joining by address.** A host's own server carries a single room, so there is no list to
//    press a row on; the game walks straight into the only room there is — and that room can be
//    locked, which is the case that had nowhere to prompt from before.
//  - **Joining from a directory.** The listing says whether a room is locked; the host holds the
//    password and is the one that checks it.
//  - **Joining by room code or link** (`roomLink.ts`). Only the code is known, so the first answer is
//    what says that there is a password.
//
// A password is asked for, never stored — not in settings, not in a field that remembers itself.
// It is typed once per join and forgotten, which is the same rule `CreateRoomPanel` states for
// the other end of it.
import { AlertPanel, html } from 'domgameui';
import { t, t2 } from '../i18n';
import { TextPrompt } from '../components/TextPrompt';
import { explainFailure } from './manualConnect';
import { NetError, type JoinBlock, type NetSource, type RoomRow } from '../net/viewModel';

/** Why the local pre-check says this room cannot be entered — one line, already an answer. */
export const BLOCK_TEXT: Record<JoinBlock, string> = {
	full: t2('This room is full.'),
	needPassword: t2('This room needs a password.'),
	needFriend: t2('Only the host’s friends can join this room.'),
	wrongPassword: t2('That password was not accepted.'),
	gone: t2('This room no longer exists.'),
};

/** Typing it wrong costs nothing this often; more than that is a way to guess one. */
const TRIES = 3;

/**
 * Into the room with this id, asking for its password when it has one: `locked` says so in advance.
 * A wrong one is asked for again. Rejects with `cancelled` when the player gives up.
 */
export async function enterRoom(
	src: NetSource,
	id: string,
	{ name = '', locked = false }: { name?: string; locked?: boolean } = {}
): Promise<void> {
	let heading = name ? t('Password for “{{room}}”', { room: name }) : t('This room has a password:');
	let ask = locked;
	for (let typed = 0; ;) {
		let password: string | undefined;
		if (ask) {
			typed++;
			const answer = await TextPrompt.ask({
				heading,
				placeholder: t('Password'),
				maxLength: 32,
				confirm: t('Join'),
			});
			if (!answer) throw new NetError('no password given', 'cancelled');
			password = answer;
		}
		try {
			await src.joinRoom(id, password);
			return;
		} catch (err) {
			if ((err as { code?: string }).code !== 'wrongPassword') throw err;
			if (typed >= TRIES) throw new NetError(t(BLOCK_TEXT.wrongPassword), 'wrongPassword');
			if (ask) heading = t('That password was not accepted. Try again:');
			ask = true;
		}
	}
}

/**
 * Join `room` from a list. Resolves true only when we are actually in.
 *
 * Every refusal is shown here rather than thrown, because every caller would otherwise write the
 * same `catch` — and a cancelled password prompt is not a refusal at all, it is the player
 * changing their mind, so it returns false with nothing on screen.
 */
export async function joinRoom(src: NetSource, room: RoomRow): Promise<boolean> {
	const check = src.canJoin(room);
	if (!check.ok && check.reason !== 'needPassword') {
		// A password is a door we can offer to open; everything else is simply a no.
		//
		// `void`, not `await`: the alert resolves when the *player*
		// dismisses it, and the caller's only remaining job is to not navigate. Waiting for the
		// press would hold the room list's [Join] handler open for as long as the dialog is up,
		// for no gain — the same convention every other refusal in these screens follows.
		void AlertPanel.alert(html`${t(BLOCK_TEXT[check.reason])}`);
		return false;
	}

	try {
		await enterRoom(src, room.id, { name: room.name, locked: !check.ok });
		return true;
	} catch (err) {
		explainFailure(err);
		return false;
	}
}

/**
 * The room a single-room server is carrying, or null when it is carrying none or several.
 *
 * "Several" is an ordinary relay and gets the room list; "none" is a server that is up but has
 * nothing on it, which is also the room list's job to say. Only the exact case of *one* room
 * means "this machine is hosting a match and you are meant to be in it".
 */
export function onlyRoom(rooms: RoomRow[]): RoomRow | null {
	return rooms.length === 1 ? rooms[0]! : null;
}
