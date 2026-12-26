// Everyone has agreed on a venue — or the host has just called for a rematch from the result
// screen — and the room says `phase: 'starting'`. Both callers react to that write the same way,
// which is why this is one function and not one copied into each screen: `StageSelectScreen` (the
// first match) and `ResultScreen` (every one after it) must build the exact same session off the
// exact same rule, or a guest that reads the room slightly differently than the host is a desync
// waiting to happen.
//
// Local needs nothing else: nobody's inputs have to arrive, so the config assembled from room and
// member data is the whole truth, and the room itself can be dropped — it existed to carry the
// choices and the match has them now.
//
// Online keeps the room (it is the wire) and hands the game screen a `MatchSession` instead of a
// finished config. The config a guest ends up with is the **host's**, not this one: what is built
// here is only the local half — which of these seats this machine's controllers drive — and the
// session merges the two when `init` lands. The host's own copy is stamped with the seed the whole
// match derives from, which is the single most important byte in the handshake: two peers that
// each rolled their own would diverge on the first serve.
import { randomSeed } from 'utils/rng';
import { t } from '../i18n';
import { nav } from '../app';
import { disconnect, isLocalSource, netSource } from '../net/transport';
import { matchMembers } from '../net/roster';
import { roomTuning, roomWait } from '../net/roomTuning';
import { matchConfigFrom, parseCpus } from '../net/matchSetup';
import { INTERRUPTED_MS, MatchSession, seatOwners } from '@domgame-netkit/netplay';
import { matchObserver } from '../net/matchObserver';
import { pongMatchGame } from '../game/matchGame';
import { roomSeats } from '../net/seats';
import { setRoomVoiceSeats } from '../net/roomPanel';
import type { MemberRow, RoomRow } from '../net/viewModel';

export function startMatchFromRoom(r: { room: RoomRow; members: readonly MemberRow[] }): void {
	if (isLocalSource()) {
		const config = matchConfigFrom(r.room, r.members, nav.localControllerIndex());
		disconnect();
		nav.toGame(config);
		return;
	}
	const members = matchMembers(r);
	if (!members.some((m) => m.isSelf)) {
		nav.toWaitingRoom(); // it arrived as the match was starting, and is in the next one
		return;
	}
	const config = matchConfigFrom(r.room, members, nav.localControllerIndex());
	const src = netSource();
	const link = src?.link();
	const host = members.find((m) => m.isHost);
	if (!link || !host) {
		// A transport with no wire cannot run an online match, and pretending otherwise would be N
		// unsynchronised simulations. Nothing reaches here in a real build; a fixture source does.
		alert(t('This connection cannot run a match.'));
		return;
	}
	const isHost = host.isSelf;
	if (isHost) config.seed = randomSeed();
	const tuning = roomTuning(r.room);
	const seats = roomSeats(members);
	const session = new MatchSession({
		game: pongMatchGame,
		link,
		isHost,
		hostId: host.id,
		peerIds: members.map((m) => m.id),
		owners: seatOwners(
			seats.map((s) => s.memberId),
			parseCpus(r.room).length
		),
		config,
		initialTuning: tuning,
		autoTuning: { delay: tuning.autoDelay, rollback: tuning.autoRollback },
		peerTimeoutMs: INTERRUPTED_MS + roomWait(r.room) * 1000,
		observer: matchObserver,
	});
	setRoomVoiceSeats(seats);
	nav.toGame(config, session);
}
