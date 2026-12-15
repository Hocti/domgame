// The two shortcuts that exist because testing online play means doing the same eight menu presses
// on two machines, several times a minute, after every code change.
//
//   **F5**, on the title screen — connect to the dev server, and *be in a room*: join the newest
//   one that will take us, or open one if there is none. Two tabs of the same build, F5 in each,
//   and they are in the same room; reload after a change and F5 again puts them back.
//
//   **F6**, in a room — take every remaining decision (seat, character, teams, venue) and start
//   the match. It is not a script of key presses: each step is the same replicated write the
//   screen's own control makes, so what it exercises is the real flow and not a second one.
//
// Both are dev-only ({@link isDevMode}) and both are *whole-flow* shortcuts on purpose — the parts
// of the flow they skip are exactly the parts that are not what you are testing when you are
// testing a match. Together with F1–F4 in the match (`screens/GameScreen.ts`) they are the loop
// this file exists for: F5 to get online, F6 to get into a game, F4 to load the frame in question
// and F2 to run one frame of it.
//
// **Nothing here is a second implementation of a screen.** Every action goes through `NetSource`
// and `net/seats.ts` exactly as the screen's own button does; if a rule changes in the screen, the
// worst this can do is stop working, not quietly test something that no longer exists.
import { ControlWrap, ControllerId } from 'controlwrap';
import { nav } from './app';
import { isDevMode } from './devMode';
import { PALETTE } from './game/palette';
import { VENUES } from './game/venues';
import { guessRegion } from './net/catalog';
import { parseCpus, rulesToRoom, type CpuSeat } from './net/matchSetup';
import { toggleRoomPanel } from './net/roomPanel';
import { atPatch, inMatch, rosterPatch } from './net/roster';
import { MAX_SEATS, encodeSeats, mySeats, roomSeats } from './net/seats';
import { connect, DEFAULT_SERVER, netSource } from './net/transport';
import type { MemberRow, NetSource, RoomRow } from './net/viewModel';
import { settings } from './store/settings';
import type { Team } from './game/types';

/** How often the F6 autopilot looks at the room again. Slow enough that a write can land. */
const AUTO_TICK_MS = 200;

/** True while an F5 connect or an autopilot write is in flight — one at a time, always. */
let busy = false;
let autoTimer = 0;

/**
 * Register F5/F6. Call once from `mountGame`; a no-op outside a dev build.
 *
 * Capture phase, for the same reason the F9 panel uses it: controlwrap's keyboard listener sits on
 * `window` and stops F-keys, so a bubble-phase listener here could be starved. `preventDefault` is
 * called **only when the shortcut actually does something** — F5 anywhere else is still the
 * browser's reload, which is not a key worth taking away from a developer.
 */
export function initDevFlow(): void {
	if (!isDevMode()) return;
	window.addEventListener(
		'keydown',
		(e) => {
			if (e.repeat) return;
			if (e.key === 'F5' && document.querySelector('app-title')) {
				e.preventDefault();
				void quickOnline();
			} else if (e.key === 'F6' && netSource()?.currentRoom() && !document.querySelector('app-game')) {
				e.preventDefault();
				toggleAutoStart();
			} else if (e.key === 'F8' && netSource()?.currentRoom()) {
				// The room panel's own key is `info` (Back / CapsLock) and it is not a dev feature
				// any more — this is muscle memory from when the panel was an F8 overlay, kept
				// because a developer with two windows open reaches for it without thinking.
				e.preventDefault();
				toggleRoomPanel();
			}
		},
		true
	);
}

//F5 — into a room==============================================================

/**
 * Connect, then join or open. "The newest room that will take us" is `canJoin`'s answer, not a
 * guess: it is the same check the room list's [Join] button is locked on, so a room that is full,
 * playing, or password-locked is skipped exactly as it would be by hand.
 */
async function quickOnline(): Promise<void> {
	if (busy) return;
	busy = true;
	try {
		const online = settings.get().online;
		const userName = online.userName || `Dev-${Math.floor(1000 + Math.random() * 9000)}`;
		// A seat needs a controller, and F5 is not a controller press — so claim the keyboard the
		// way the title screen's own first press would, or every later screen has a seat with no
		// device driving it.
		const cw = ControlWrap.getInstance();
		if ((cw.mainControllerIndex ?? -1) < 0) cw.mainControllerIndex = ControllerId.KEYBOARD_1;

		const src = await connect('mocksteam', { userName, serverUrl: online.serverUrl || DEFAULT_SERVER });
		const rooms = await src.listRooms();
		const open = rooms.filter((r) => src.canJoin(r).ok).sort((a, b) => b.createdAt - a.createdAt);
		if (open[0]) await src.joinRoom(open[0].id);
		else
			await src.createRoom({
				name: `${userName}'s dev room`,
				maxMembers: MAX_SEATS,
				visibility: 'public',
				password: '',
				mode: online.lastMode || 'classic',
				level: online.lastLevel || 'neon',
				region: guessRegion(),
			});
		nav.toWaitingRoom();
	} catch (err) {
		// Loud, and nothing else: the dev server not being up is the usual reason, and an alert in
		// front of the title screen would be one more thing to dismiss on every reload.
		console.warn('[dev] F5 could not get online:', err);
	} finally {
		busy = false;
	}
}

//F6 — into a match=============================================================

/** Press it again to stop — an autopilot you cannot turn off is worse than none. */
function toggleAutoStart(): void {
	if (autoTimer) {
		stopAuto();
		console.log('[dev] F6 autopilot off');
		return;
	}
	autoTimer = window.setInterval(autoTick, AUTO_TICK_MS);
	autoTick();
}

function stopAuto(): void {
	if (autoTimer) clearInterval(autoTimer);
	autoTimer = 0;
}

/**
 * One step of the flow per tick, recomputed from replicated state every time.
 *
 * A state machine over `phase` rather than a sequence of awaits, for the same reason the screens
 * are: what happens next is decided by what the room now says, and half the steps are waiting for
 * *another machine* to do something (a guest to ready up, the host to move the phase). A script
 * would have to model that; reading the room does not.
 */
function autoTick(): void {
	const src = netSource();
	const room = src?.currentRoom();
	if (!src || !room) return stopAuto();
	if (document.querySelector('app-game')) return stopAuto(); // the match exists; nothing left to do
	if (busy) return;
	const me = room.members.find((m) => m.isSelf);
	if (!me) return;

	const phase = room.room.data.phase;
	if (phase === undefined) return autoWaitingRoom(src, room.members, me);
	if (phase === 'charselect') return autoCharSelect(src, room.room, room.members, me);
	if (phase === 'stageselect') {
		// Any venue will do — this shortcut exists to skip the choosing, not to make one.
		if (me.isHost)
			write(src.setRoomData({ fieldColor: VENUES[0]!.color, phase: 'starting', ...rosterPatch(room.members) }));
		return;
	}
	if (phase === 'starting') stopAuto();
}

/** Ready up; the host then writes the last rules used and locks the room, as [Start game] does. */
function autoWaitingRoom(src: NetSource, members: MemberRow[], me: MemberRow): void {
	if (!me.ready) return write(src.setReady(true));
	if (!me.isHost) return; // a guest's part is done — the host starts it
	if (!members.every((m) => m.ready)) return; // still waiting for somebody
	write(
		src
			.setRoomData({ ...rulesToRoom(settings.get().lastRules), phase: 'charselect' })
			.then(() => src.begin())
	);
}

/**
 * Take a character for every seat on this machine, then (host) make the roster playable and move
 * the phase on without waiting out the countdown.
 *
 * The countdown is skipped rather than watched because it is three seconds of a thing that has
 * already been decided — and skipping it goes through the same `phase` write the countdown itself
 * would make, so every peer follows in exactly the way it always does.
 */
function autoCharSelect(src: NetSource, room: RoomRow, members: MemberRow[], me: MemberRow): void {
	const seats = roomSeats(inMatch(members), (m) => (m.isSelf ? mySeats.peek() : undefined));
	const cpus = parseCpus(room);
	const taken = new Set<number>();
	for (const s of seats) if (s.memberId !== me.id && s.color !== undefined) taken.add(s.color);
	for (const c of cpus) taken.add(c.colorIdx);
	const left = seats.filter((s) => s.team === 'left').length;
	const mine = mySeats.get().length
		? mySeats.get()
		: [
				{
					pad: nav.localControllerIndex(),
					team: (left * 2 <= seats.length ? 'left' : 'right') as Team,
					len: 2,
					ready: false,
				},
			];

	let changed = false;
	const next = mine.map((s) => {
		let out = s;
		if (out.color === undefined) {
			const color = freeColor(taken);
			taken.add(color);
			out = { ...out, color, hover: undefined };
			changed = true;
		}
		if (!out.ready) {
			out = { ...out, ready: true };
			changed = true;
		}
		return out;
	});
	if (changed) {
		// Through `mySeats` and `setSelfData`, which is the only way this machine's seats may be
		// written at all — see `net/seats.ts`. The screen renders from the same local copy.
		mySeats.set(next);
		return write(src.setSelfData({ ...atPatch('match'), seats: encodeSeats(next) }));
	}
	if (!me.isHost) return;

	// Both sides need somebody on them or the match cannot start. A CPU is the host's write, and
	// it is the same one the [+CPU] column makes.
	const count = (team: Team): number =>
		seats.filter((s) => s.team === team).length + cpus.filter((c) => c.team === team).length;
	const empty: Team | null = count('left') === 0 ? 'left' : count('right') === 0 ? 'right' : null;
	if (empty) {
		if (seats.length + cpus.length >= MAX_SEATS) return; // nowhere to put one — leave it alone
		const id = Math.max(0, ...cpus.map((c) => c.id)) + 1;
		const cpu: CpuSeat = {
			id,
			team: empty,
			colorIdx: freeColor(taken),
			cpuLevel: settings.get().gameplay.cpuLevel,
		};
		return write(src.setRoomData({ cpus: JSON.stringify([...cpus, cpu]) }));
	}
	if (!seats.every((s) => s.ready && s.color !== undefined)) return; // somebody is still choosing
	write(src.setRoomData({ phase: 'stageselect', countdownStart: null }));
}

const freeColor = (taken: ReadonlySet<number>): number => {
	for (let i = 0; i < PALETTE.length; i++) if (!taken.has(i)) return i;
	return 0;
};

/**
 * One write in flight at a time.
 *
 * The same rule — and the same reason — as `OnlineCharSelectScreen.writeRoom`: a write is not
 * visible in `currentRoom()` until the server echoes it, and this ticks five times a second, so
 * without the gate every step would be taken again and again until its own answer came back.
 */
function write(p: Promise<unknown>): void {
	busy = true;
	void p
		.catch((err) => console.warn('[dev] F6 step failed:', err))
		.finally(() => {
			busy = false;
		});
}
