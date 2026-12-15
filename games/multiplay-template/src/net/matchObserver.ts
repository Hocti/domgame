// The template's dev tooling, plugged into `@hocti/netplay` from the outside.
//
// The match layer is a library and must never learn that an F9 panel or an anomaly log exists, so
// it reports through an optional `MatchObserver` instead. This file is that observer for this
// template: every hook writes the same `devNet` field (`devMode.ts`, drawn by the F9 panel) or
// makes the same `netDiag` call (`netDiag.ts`, the console anomaly log) that the session used to
// make itself. A fork that drops the dev tooling drops this file and passes no observer.
//
// It also keeps the one piece of global state the library deliberately does not: which match is
// running right now, for the room panel's ping column and tuning sliders (`roomPanel.ts`), which
// need to reach "whatever match is running" without the game screen handing them a reference.
import type { MatchConfigShape, MatchObserver, MatchSession } from '@domgame-netkit/netplay';
import { devNet } from '../devMode';
import { netDiag } from './netDiag';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- whichever game is running
type AnySession = MatchSession<MatchConfigShape, any>;

/** The match currently being played, or null — set when a session with this observer is built. */
let active: AnySession | null = null;

/** The running match's session, or null outside one. The room panel reads only game-agnostic
 *  fields (pings, tuning), so it never needs to know which game this is. */
export function activeMatchSession(): AnySession | null {
	return active;
}

export const matchObserver: MatchObserver = {
	attached(session) {
		devNet.reset();
		// Here so that the dev menu can move the numbers without holding a reference to the session.
		if (session.isHostMachine) devNet.setTuning = (t) => session.setTuning(t);
		active = session;
	},
	disposed(session) {
		if (active === session) active = null;
		devNet.reset();
	},

	packetSent: (packet) => (devNet.sent = packet),
	packetReceived: (packet) => (devNet.recv = packet),

	tuning: (tuning) => (devNet.tuning = tuning),
	peerActivity: (id, at) => (devNet.beats = { ...devNet.beats, [id]: at }),
	peerLost(id, why, gone) {
		devNet.lost = [...gone];
		netDiag.peerLost(id, why);
	},

	frame(frame, advantage, held) {
		devNet.frame = frame;
		devNet.advantage = Math.round(advantage * 10) / 10;
		netDiag.advantage(advantage, held);
	},
	frameHeld: (held) => (devNet.held = held),
	waiting: (waiting) => (devNet.waiting = waiting),
	stepMode: (on) => (devNet.step = { ...devNet.step, on }),

	pulseMismatch(frame, mine, theirs) {
		devNet.hash = { frame, mine, theirs };
		netDiag.desync(frame, mine, theirs);
	},
	checkpointMismatch: (frame, mine, theirs) => netDiag.desync(frame, mine, theirs),
	checkpointRejected: (reason) => console.warn(`[netdiag] checkpoint rejected: ${reason}`),
	historyMismatch(peer, frame, mine, theirs) {
		devNet.hash = { frame, mine, theirs };
		netDiag.historyMismatch(peer, frame, mine, theirs);
	},
	historyRejoined: (peer, frame) => netDiag.rejoined(peer, frame),
	pauseSyncRefused: (frame, result) => console.warn(`[net] pause sync at frame ${frame} not applied: ${result}`),
	recovered: (frame, discarded, replayed) => netDiag.recover(frame, discarded, replayed),
	jumped: (reason, frame) => netDiag.jump(reason, frame),
	resynced: (why, frame) => netDiag.resync(why, frame),
	stuck: (report) => netDiag.stuck(report),

	hitch: (ms) => netDiag.hitch(ms),
	stalling: (frame, waitingOn) => netDiag.stalling(frame, waitingOn),
	progress: () => netDiag.progress(),
	settled: () => netDiag.settle(),
	stepCredit: (on, credit) => (devNet.step = { on, credit }),
};
