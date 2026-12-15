// What "dev mode" is, and the two pieces of state the dev surfaces share.
//
// Everything gated on {@link isDevMode} is developer tooling: the F1–F11 shortcuts (see
// `devFlow.ts`, `GameScreen` and `net/roomPanel.ts`), the netplay readout in the F9 panel, the
// editable state box and local frame-history playback.
// None of it may exist for a player, and none of it may be reachable by one — a packaged build
// answers `false` here and every caller is a no-op.
//
// The two shared pieces are here rather than in the panel because the panel is a *view* of them
// and is usually closed: the match writes {@link devNet} whether or not anybody is looking, and
// the saved state has to survive the reload that is the whole point of saving it.
import type { MatchPacketInfo } from '@domgame-netkit/netplay';
import { storageKey } from './identity';
export { isDevMode } from 'platform_env';

//the state box=================================================================

/** Where F3 writes and F4 reads. One slot: this is a scratch pad, not a save system. */
const STATE_KEY = storageKey('dev:state');

/**
 * The quick-saved frame, as text.
 *
 * **Text, and in localStorage, on purpose.** The point of the box is that it is *editable*: save a
 * frame, change one number by hand in the F9 panel, load it back and step (F2) to see what that
 * one number does. A structured in-memory slot could do neither — and a reload, which is how every
 * code change reaches the game, would throw it away.
 */
export const devState = {
	read(): string {
		try {
			return localStorage.getItem(STATE_KEY) ?? '';
		} catch {
			return ''; // private mode / storage disabled — the shortcuts still work, they just forget
		}
	},
	write(json: string): void {
		try {
			localStorage.setItem(STATE_KEY, json);
		} catch {
			/* nothing to do about it, and nothing worth taking a match down for */
		}
		for (const cb of watchers) cb(json);
	},
	/** The panel redraws its textarea when F3 writes a new frame into it. */
	watch(cb: (json: string) => void): () => void {
		watchers.add(cb);
		return () => watchers.delete(cb);
	},
};

const watchers = new Set<(json: string) => void>();

//the state-verify probe (F7)====================================================

/** What the last cross-peer full-state comparison found — see `net/stateVerify.ts`. */
export type VerifyResult =
	| { kind: 'ok'; frame: number }
	| { kind: 'mismatch'; frame: number; path: string; mine: string; theirs: string }
	| { kind: 'missed'; frame: number };

//the netplay probe=============================================================

/** One input packet, decoded far enough to read — see {@link devNet} and `MatchPacketInfo`. */
export type DevPacket = MatchPacketInfo;

/**
 * What the running match is doing on the wire, for the F9 panel to draw.
 *
 * A plain mutable record written by `net/matchObserver.ts` (the `MatchObserver` this template hands
 * `@hocti/netplay`) and read by `debugOverlay.ts`: the panel is usually closed, and a probe that
 * costs one field assignment per packet can be left on unconditionally. It is also the only
 * direction that is safe — the netcode must never learn that a panel exists.
 */
export const devNet = {
	sent: null as DevPacket | null,
	recv: null as DevPacket | null,
	/** The tuning every machine is running, as the host last published it — see `MatchSession`. */
	tuning: null as { inputDelay: number; rollbackFrames: number; effectiveAt: number; seq: number } | null,
	/** `performance.now()` of the last heartbeat from each peer, host and guests alike. */
	beats: {} as Record<string, number>,
	/** Peers this machine has declared gone because their heartbeats stopped. */
	lost: [] as string[],
	/** The last cross-peer state comparison — equal hashes mean the two are still one match. */
	hash: null as { frame: number; mine: number; theirs: number } | null,
	/** Is the match stopped between frames (F1), and how many steps are owed (F2)? */
	step: { on: false, credit: 0 },
	/** Frame this machine is on, and whether it is waiting for somebody's input. */
	frame: -1,
	waiting: false,
	/**
	 * Frames this machine is running ahead of the peer furthest behind it, and whether it is
	 * currently giving that lead back — see `MatchSession`'s frame-advantage regulation.
	 *
	 * Worth a readout because the thing it regulates is invisible: two machines a few frames apart
	 * look identical on both screens, and the only symptom is that one of them stalls on jitter the
	 * other never notices. A number that sits near zero is this working.
	 */
	advantage: 0,
	held: 0,
	/**
	 * The running match's `setTuning`, on the host only — null everywhere and everywhen else.
	 *
	 * Here so that the dev menu can move the numbers without holding a reference to the session:
	 * "who is playing right now" is not a question a menu should be able to ask, and this is the
	 * one answer it needs. Nulled on dispose, so a stale command cannot re-tune a dead match.
	 */
	setTuning: null as ((t: { inputDelay?: number; rollbackFrames?: number }) => void) | null,

	/** F7: is the per-frame full-state stream armed on this machine right now? Off by default,
	 *  even in a dev build — see `net/stateVerify.ts`. */
	verifyArmed: false,
	/** The last cross-peer full-state comparison the stream made, or `null` before the first one. */
	verify: null as VerifyResult | null,

	/** A match ended: nothing here describes anything any more. */
	reset(): void {
		devNet.sent = null;
		devNet.recv = null;
		devNet.tuning = null;
		devNet.beats = {};
		devNet.lost = [];
		devNet.hash = null;
		devNet.step = { on: false, credit: 0 };
		devNet.frame = -1;
		devNet.waiting = false;
		devNet.advantage = 0;
		devNet.held = 0;
		devNet.setTuning = null;
		devNet.verifyArmed = false;
		devNet.verify = null;
	},
};
