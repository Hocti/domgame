// Entering a room, password and all — in one place, because there are now three ways in.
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
//
// A password is asked for, never stored — not in settings, not in a field that remembers itself.
// It is typed once per join and forgotten, which is the same rule `CreateRoomPanel` states for
// the other end of it.
import { AlertPanel, html } from 'domgameui';
import { t, t2 } from '../i18n';
import { TextPrompt } from '../components/TextPrompt';
import { explainFailure } from './manualConnect';
import type { JoinBlock, NetSource, RoomRow } from '../net/viewModel';

/** Why the local pre-check says this room cannot be entered — one line, already an answer. */
export const BLOCK_TEXT: Record<JoinBlock, string> = {
	full: t2('This room is full.'),
	playing: t2('This match has already started.'),
	needPassword: t2('This room needs a password.'),
	needFriend: t2('Only the host’s friends can join this room.'),
	wrongPassword: t2('That password was not accepted.'),
	gone: t2('This room no longer exists.'),
};

/**
 * Join `room`, asking for a password if it wants one. Resolves true only when we are actually in.
 *
 * Every refusal is shown here rather than thrown, because every caller would otherwise write the
 * same `catch` — and a cancelled password prompt is not a refusal at all, it is the player
 * changing their mind, so it returns false with nothing on screen.
 *
 * **A wrong password re-asks rather than dropping the player back to the list.** Getting it wrong
 * is the expected outcome of typing a password, and a flow that punished it by making them find
 * the room again would be one nobody uses twice. Three tries, then it gives up — enough that a
 * typo costs nothing, few enough that this is not a way to guess one.
 */
export async function joinRoom(src: NetSource, room: RoomRow): Promise<boolean> {
	const check = src.canJoin(room);
	if (!check.ok && check.reason !== 'needPassword') {
		// A password is a door we can offer to open; everything else is simply a no.
		//
		// `void`, not `await`, throughout this function: the alert resolves when the *player*
		// dismisses it, and the caller's only remaining job is to not navigate. Waiting for the
		// press would hold the room list's [Join] handler open for as long as the dialog is up,
		// for no gain — the same convention every other refusal in these screens follows.
		void AlertPanel.alert(html`${t(BLOCK_TEXT[check.reason])}`);
		return false;
	}

	let password: string | undefined;
	for (let attempt = 0; attempt < 3; attempt++) {
		if (!check.ok) {
			const typed = await TextPrompt.ask({
				heading:
					attempt === 0
						? t('Password for “{{room}}”', { room: room.name })
						: t('That password was not accepted. Try again:'),
				placeholder: t('Password'),
				maxLength: 32,
			});
			if (!typed) return false; // cancelled — not a failure, and not something to report
			password = typed;
		}
		try {
			await src.joinRoom(room.id, password);
			return true;
		} catch (err) {
			const code = (err as { code?: string }).code;
			// Only a rejected password is worth another go. Anything else — the room filled up
			// while we were typing, the host vanished — is a different room now, and re-prompting
			// for a password would be asking the player to solve the wrong problem.
			if (check.ok || code !== 'wrongPassword') {
				explainFailure(err);
				return false;
			}
		}
	}
	void AlertPanel.alert(html`${t(BLOCK_TEXT.wrongPassword)}`);
	return false;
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
