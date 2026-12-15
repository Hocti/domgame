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
import { matchConfigFrom, parseCpus } from '../net/matchSetup';
import { MatchSession, seatOwners } from '@domgame-netkit/netplay';
import { matchObserver } from '../net/matchObserver';
import { pongMatchGame } from '../game/matchGame';
import { roomSeats } from '../net/seats';
import type { MemberRow, RoomRow } from '../net/viewModel';

export function startMatchFromRoom(r: { room: RoomRow; members: readonly MemberRow[] }): void {
	const config = matchConfigFrom(r.room, r.members, nav.localControllerIndex());
	if (isLocalSource()) {
		disconnect();
		nav.toGame(config);
		return;
	}
	const src = netSource();
	const link = src?.link();
	const host = r.members.find((m) => m.isHost);
	if (!link || !host) {
		// A transport with no wire cannot run an online match, and pretending otherwise would be N
		// unsynchronised simulations. Nothing reaches here in a real build; a fixture source does.
		alert(t('This connection cannot run a match.'));
		return;
	}
	const isHost = host.isSelf;
	if (isHost) config.seed = randomSeed();
	const session = new MatchSession({
		game: pongMatchGame,
		link,
		isHost,
		hostId: host.id,
		peerIds: r.members.map((m) => m.id),
		owners: seatOwners(
			roomSeats(r.members).map((s) => s.memberId),
			parseCpus(r.room).length
		),
		config,
		observer: matchObserver,
	});
	nav.toGame(config, session);
}
