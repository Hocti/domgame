// Steam's invite callback names an exact lobby. It therefore belongs to the transport boundary,
// not the room-list UI: accepting an invite must never make a player browse a stale list first.
//
// Two arrivals, one path. Steam delivers an accepted invite in whichever way fits what the player
// was doing:
//
//   * **game already running** — `GameLobbyJoinRequested_t`, the native callback `steam_api/node`
//     registers, pushed here as a `joinRequested` event;
//   * **game not running** — Steam launches it with `+connect_lobby <id>`, which the same module
//     reads out of argv at init and holds until the one `takeJoinRequest()` below.
//
// Both land in {@link accept}, so there is exactly one join, one navigation and one failure
// message however the player got here.
import { AlertPanel, html } from 'domgameui';
import { ControlWrap, ControllerId } from 'controlwrap';
import { steamNetBridge } from 'steam_api';
import { t } from '../i18n';
import { nav } from '../app';
import { joinSteamInvite } from './transport';
import { logLabel } from '../identity';

let off: (() => void) | undefined;
let joining = false;
/** An invite that arrived while another was still being joined — see {@link accept}. */
let queued: string | undefined;

/** Start once after the game's router exists. A no-op outside the real Steam shell. */
export function initSteamInviteJoin(): void {
	const bridge = steamNetBridge();
	if (!bridge || off) return;
	off = bridge.onEvent((event) => {
		if (event.type === 'joinRequested') void accept(event.roomId);
	});
	// Steam can start the game with +connect_lobby before Electron has created a renderer. The
	// node bridge retains that id until this one read, so cold launch and a running game share
	// the exact same direct-join path.
	void bridge.takeJoinRequest().then((roomId) => {
		if (roomId) void accept(roomId);
	});
}

/**
 * A cold-launched invite skips the title screen, and the title screen is where a seat gets its
 * device: its first press is what sets `mainControllerIndex`. Without this, the invitee lands in
 * character select with a seat whose `pad` is -1 — a column no controller on the machine drives.
 *
 * The keyboard is the right default for the same reason it is F5's (`devFlow.ts`): accepting an
 * invite in the Steam overlay is not a press this game saw, so there is no device to infer, and a
 * player who then picks up a pad is seated by its own confirm like any other late arrival.
 */
function claimControllerIfUnclaimed(): void {
	const cw = ControlWrap.getInstance();
	if ((cw.mainControllerIndex ?? -1) < 0) cw.mainControllerIndex = ControllerId.KEYBOARD_1;
}

/**
 * Join the named lobby and land on the screen that room is actually on.
 *
 * A second invite arriving mid-join is **remembered, not dropped**: it is the more recent of the
 * two answers, so once this join settles it is replayed. Dropping it left the player in the lobby
 * they had already changed their mind about, with nothing on screen to say the second invite had
 * been ignored.
 */
async function accept(roomId: string): Promise<void> {
	if (joining) {
		queued = roomId;
		return;
	}
	joining = true;
	try {
		claimControllerIfUnclaimed();
		const src = await joinSteamInvite(roomId);
		// Character select is the only declared admission UI. Any other active phase, including
		// a running match and venue select, leaves the invitee in WaitingRoomScreen until it is.
		if (src.currentRoom()?.room.data.phase === 'charselect') nav.toOnlineCharSelect();
		else nav.toWaitingRoom();
	} catch (err) {
		console.error(`[${logLabel('Steam')}] could not accept lobby invite:`, err);
		void AlertPanel.alert(html`${t('Could not join the invited Steam room.')}`);
	} finally {
		joining = false;
		const next = queued;
		queued = undefined;
		if (next && next !== roomId) void accept(next);
	}
}
