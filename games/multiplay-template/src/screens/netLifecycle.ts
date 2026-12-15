// The two "something happened to my connection" cases every in-room screen (waiting room,
// character select, venue) needs to react to the same way — see NetEvent's own doc comment in
// viewModel.ts for why they are different severities and land on different screens. Both show an
// alert first: a session that silently drops back to a menu with no explanation looks like the
// game glitched, not like the network did.
import { html, AlertPanel } from 'domgameui';
import { t } from '../i18n';
import { nav } from '../app';
import type { LeaveReason } from '@domgame-netkit/netlobby';
import { disconnect } from '../net/transport';
import type { NetSource } from '../net/viewModel';

function roomOverText(why?: LeaveReason): string {
	if (why === 'kicked') return t('You were removed from the room.');
	if (why === 'timeout') return t('The connection to the host was lost, and you are out of the room.');
	return t('The host closed the room.');
}

/** Wire both into `src`, returning the `Off` handles to push onto the screen's own cleanup list
 *  (`disconnectedCallback`) alongside its `'members'`/`'room'` listeners. */
export function wireNetLifecycle(src: NetSource): (() => void)[] {
	return [
		src.on('closed', (why) => alertOnce(roomOverText(why), () => nav.toRoomList(), AlertRank.room)),
		src.on('disconnected', () =>
			alertOnce(
				t('Lost connection to the server.'),
				() => {
					// The transport is already dead; this just drops the stale handle so the next
					// visit to Online starts a clean connection instead of finding a `netSource()`
					// that answers to nothing.
					disconnect();
					nav.toMenu();
				},
				AlertRank.connection
			)
		),
	];
}

/**
 * The third thing that can happen to a room, and the one nothing used to react to: **the host
 * left while everyone was still choosing.**
 *
 * The transport migrates the room to the oldest remaining member on its own
 * (`caps.hostAutoMigrate`, matching a Steam lobby), so nobody is disconnected and the room does
 * not close — which is exactly why it went unnoticed. But every decision from the waiting room
 * onwards is the *host's*: the phase, the countdown, the CPU roster, the venue. The player who
 * inherits the room inherits a half-made match whose owner is gone, and everyone else sits on a
 * screen that will never advance.
 *
 * So the selection flow is unwound: the new host rolls the room back to the waiting room and
 * reopens it, and every client — the new host included — reacts to the phase clearing exactly as
 * it reacts to every other phase change (see `OnlineCharSelectScreen.checkPhase`). One reactive
 * path, no host special case.
 *
 * A host that *handed the room over* is still here when the change arrives, and its successor was
 * asked for by name: the selection simply goes on under the new one.
 *
 * Returns the `Off` handles, like {@link wireNetLifecycle}.
 */
export function wireHostHandover(src: NetSource): (() => void)[] {
	let hostId = src.currentRoom()?.members.find((m) => m.isHost)?.id;
	let done = false;
	return [
		src.on('members', () => {
			const room = src.currentRoom();
			if (!room || done) return;
			const host = room.members.find((m) => m.isHost);
			const lost = hostId !== undefined && !room.members.some((m) => m.id === hostId);
			hostId = host?.id;
			// Once: `'members'` fires again for every later ready flag and seat edit, and each
			// repeat reports the same new host as the change that actually happened.
			if (!lost) return;
			done = true;
			// Everyone is told; only the new host can act. Two clients writing the same rollback
			// would be harmless, but the server refuses a non-host's `setRoomData` anyway — the
			// point is that this is not "the host does one thing and guests do another", it is one
			// reaction of which one part happens to need a permission.
			if (host?.isSelf) void src.reopen();
			alertOnce(t('The host left — back to the waiting room.'), () => {});
		}),
	];
}

/**
 * How final an event is: something happened in the room, the room is gone, the connection is gone.
 * Each one makes the ones before it moot, and none of them is undone by an earlier one.
 */
export const AlertRank = { notice: 0, room: 1, connection: 2 } as const;
export type AlertRank = (typeof AlertRank)[keyof typeof AlertRank];

type LifecycleAlert = { message: string; then: () => void; rank: AlertRank };

/** The alert on screen, until its `then` has run. */
let showing: LifecycleAlert | null = null;
/** A more final event that arrived meanwhile — shown, and acted on, once that one is answered. */
let queued: LifecycleAlert | null = null;

/**
 * One alert per event, however many screens heard it.
 *
 * "The connection died" is a fact about the app, not about a screen, and every in-room screen
 * subscribes to it — so a single `emit('disconnected')` reaches every listener that is still
 * wired, and each one used to open its own modal on top of the last. `showing` is set
 * *synchronously*, inside the same `emit` loop, which is what makes it hold: every later
 * listener in that loop finds it already set.
 *
 * **A different, more final event is not a repeat.** The host leaving and then the socket dying
 * are two facts, and only the second one says where the player has to go; swallowed with the
 * first alert's repeats, its navigation never ran and the player sat on a dead screen. So it
 * waits its turn — one at a time, the most final one kept — and a less final event arriving
 * after a more final one is dropped, because that one's answer already covers it.
 */
export function alertOnce(message: string, then: () => void, rank: AlertRank = AlertRank.notice): void {
	if (showing) {
		if (rank <= showing.rank) return;
		if (!queued || rank > queued.rank) queued = { message, then, rank };
		return;
	}
	showing = { message, then, rank };
	void AlertPanel.alert(html`${message}`).finally(() => {
		showing = null;
		then();
		const next = queued;
		queued = null;
		if (next) alertOnce(next.message, next.then, next.rank);
	});
}
