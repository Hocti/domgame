// A running match's anomaly log — silent while everything is fine, one line when it is not.
//
// **Why this exists rather than a few `console.log`s at the call sites.** The question being asked
// of a netplay bug is almost never "did it happen" but "how often, how long, and which of the four
// things that look identical on screen was it". A half-second freeze is produced by at least four
// unrelated faults, and from the player's chair they are indistinguishable:
//
//   * **stall** — this machine had a frame to run and would not run it, because somebody else's
//     input for that frame had not arrived. The wire is behind. Says *whose*.
//   * **hitch** — this machine simply did not get called for a while: a GC pause, a background tab
//     the clock's watchdog had to take over, a long paint. Nothing to do with the network at all,
//     and the fix for it is nowhere near the netcode.
//   * **desync** — two machines computed different states from the same inputs. Silent by itself;
//     what you *see* is the repair.
//   * **recover / jump** — the repair: a hard restore onto a confirmed checkpoint, which throws the
//     input timeline away and re-founds it, and therefore always costs a visible pause.
//
// Told apart and timestamped, "卡頓半秒" stops being one symptom and becomes whichever of those it
// actually is. Every line carries the time since the match started, the gap since the last event of
// the *same* kind (the "多久一次" the log is being read for), and a running count.
//
// The match layer itself (`@hocti/netplay`) does not know this file exists: it reports through the
// `MatchObserver` in `matchObserver.ts`, which calls in here.
//
// **Nothing is logged while a match behaves.** The thresholds below are what "behaves" means, and
// they are deliberately above the noise floor of an ordinary frame so that a quiet console is
// evidence rather than an absence of instrumentation.
import { isDevMode } from '../devMode';

/**
 * A wait shorter than this is the netcode working, not failing. **tuning**
 *
 * Three frames: the input delay a match starts on, i.e. exactly the cushion that exists so that a
 * packet may be a little late without anybody noticing. Anything inside it was absorbed as designed.
 */
const STALL_MS = 50;

/**
 * A gap between frame-loop calls longer than this is this machine's own fault. **tuning**
 *
 * Well past the 100 ms the clock's own watchdog (`src/clock.ts`) allows rAF to go quiet before it
 * takes over, so a window going to the background — which is a handover, not a hitch — does not
 * report one every time it happens.
 */
const HITCH_MS = 150;

/**
 * A stall this long is the match being stuck, not the wire being late — `@hocti/netplay`'s own
 * threshold for its stuck report and forced resync, re-exported so this log and the tests read the
 * one number.
 */
export { STALL_STUCK_MS } from '@domgame-netkit/netplay';

type Kind = 'stall' | 'hitch' | 'desync' | 'recover' | 'jump' | 'lost' | 'resync';

type Tally = { count: number; lastAt: number; worstMs: number; totalMs: number };

const KINDS: Kind[] = ['stall', 'hitch', 'desync', 'recover', 'jump', 'lost', 'resync'];

function blank(): Record<Kind, Tally> {
	return Object.fromEntries(KINDS.map((k) => [k, { count: 0, lastAt: 0, worstMs: 0, totalMs: 0 }])) as Record<Kind, Tally>;
}

let startedAt = 0;
let tally = blank();
/** The stall currently being served, or null. A stall is measured, not counted on arrival: its
 *  whole point is the duration, which is not known until the match moves again. */
let openStall: { at: number; frame: number; who: string } | null = null;
/** Worst frame lead this machine was ever measured to have — see `MatchSession`'s regulation. */
let peakAdvantage = 0;
let heldFrames = 0;

/** Four characters, which is the whole hash — see `InputRelayEnvelope.digest`. */
function hex(v: number): string {
	return v.toString(16).padStart(4, '0');
}

/** Seconds since the match began, as the log prints them. */
function since(): string {
	return `+${((performance.now() - startedAt) / 1000).toFixed(1)}s`;
}

/** "…and the last one was 4.1s ago", or nothing for the first of its kind. */
function gap(kind: Kind, now: number): string {
	const t = tally[kind];
	const previous = t.lastAt;
	t.lastAt = now;
	t.count++;
	return previous ? `#${t.count}, ${((now - previous) / 1000).toFixed(1)}s since last` : `#${t.count}, first`;
}

function say(kind: Kind, detail: string, ms = 0): void {
	const now = performance.now();
	const t = tally[kind];
	t.worstMs = Math.max(t.worstMs, ms);
	t.totalMs += ms;
	// `warn` rather than `log`: every one of these is a fault, and a filtered console should keep
	// them. The prefix is greppable on purpose — this log is usually read after the fact.
	console.warn(`[netdiag] ${since()} ${kind.toUpperCase()} ${detail} · ${gap(kind, now)}`);
}

export const netDiag = {
	/** A match is starting. Clears the previous match's numbers so intervals mean what they say. */
	begin(): void {
		startedAt = performance.now();
		tally = blank();
		openStall = null;
		peakAdvantage = 0;
		heldFrames = 0;
		if (isDevMode()) (globalThis as { netDiag?: unknown }).netDiag = netDiag;
	},

	/**
	 * This frame could not be run: somebody's input for it is not here. Called every frame the
	 * wait continues; only the first one starts the clock, and nothing is said until it ends.
	 */
	stalling(frame: number, who: string): void {
		if (openStall) return;
		openStall = { at: performance.now(), frame, who };
	},

	/** A frame was simulated — which is also the only proof a stall is over. */
	progress(): void {
		const stall = openStall;
		if (!stall) return;
		openStall = null;
		const ms = performance.now() - stall.at;
		if (ms < STALL_MS) return; // absorbed by the input delay, exactly as intended
		say('stall', `${Math.round(ms)}ms at frame ${stall.frame}, waiting on ${stall.who}`, ms);
	},

	/**
	 * Abandon an open stall without reporting it — the match has stopped for a reason of its own (a
	 * pause, a hard jump, the end of the match), so the clock that is running is not measuring a
	 * wait for anybody's input any more. Without this the next frame to run, whenever that is,
	 * would be charged with every second the match spent legitimately stopped.
	 */
	settle(): void {
		openStall = null;
	},

	/**
	 * How far ahead of the slowest peer this machine is running, and whether it has had to give any
	 * of that back. Sampled every frame and never logged on its own — a lead is normal and only its
	 * *size* is interesting, so it is reported once, at the end, alongside everything it explains.
	 */
	advantage(frames: number, held: number): void {
		peakAdvantage = Math.max(peakAdvantage, frames);
		heldFrames = held;
	},

	/** The frame loop itself was away this long — this machine's own stutter, not the wire's. */
	hitch(ms: number): void {
		if (ms < HITCH_MS) return;
		say('hitch', `${Math.round(ms)}ms with no frame loop call — local, not network`, ms);
	},

	/** Two machines computed different states for the same frame. See `MatchSession`'s pulse. */
	desync(frame: number, mine: number, theirs: number): void {
		say('desync', `frame ${frame}: mine ${mine}, host ${theirs} (pulse hash)`);
	},

	/**
	 * The per-frame history digest that rides on every input packet disagreed — reported at the
	 * **first** frame that differs, which is the one the bug is in. Everything after it differs as a
	 * consequence and says nothing.
	 */
	historyMismatch(peer: string, frame: number, mine: number, theirs: number): void {
		say(
			'desync',
			`frame ${frame} vs ${peer}: mine ${hex(mine)}, theirs ${hex(theirs)} — first frame that differs; ${frame - 1} was identical`
		);
	},

	/**
	 * …and the same digest agreeing again. Not an anomaly, but it is the *end* of one, and a
	 * divergence with no matching recovery line is a different bug from one that healed.
	 */
	rejoined(peer: string, frame: number): void {
		console.warn(`[netdiag] ${since()} RESYNC ${peer} agrees again as of frame ${frame}`);
	},

	/**
	 * A confirmed checkpoint disagreed with what this machine held, and it has been restored onto
	 * the host's. `back` is how many frames were thrown away — the size of the visible pause.
	 */
	recover(frame: number, back: number, replayed: boolean): void {
		say('recover', `restored frame ${frame}, ${back} frame(s) discarded, ${replayed ? 'replayed in place' : 'hard jump + buffer re-found'}`);
	},

	/** A hard timeline change that was *asked* for — a pause sync, an F4 load, a host migration. */
	jump(reason: string, frame: number): void {
		say('jump', `${reason} → frame ${frame}`);
	},

	peerLost(id: string, why: string): void {
		say('lost', `${id} (${why})`);
	},

	/**
	 * The match was forced back onto one confirmed frame — see `MatchSession.forceResync`.
	 *
	 * Counted separately from `jump` even though the mechanism is identical, because the two answer
	 * different questions: a jump is somebody having *asked* for one (a pause, an F4 load), and a
	 * resync is the netcode admitting it could not get out of a stall by itself. A match with a
	 * resync every twenty seconds is broken in a way a match with none is not, and that number is
	 * only visible if the two are not added together.
	 */
	resync(why: string, frame: number): void {
		say('resync', `${why} → forced every machine onto frame ${frame}`);
	},

	/**
	 * Everything this machine could see at the moment it gave up waiting, in one block.
	 *
	 * Printed **once per stall that goes stuck**, immediately before the resync that repairs it, and
	 * deliberately as one `console.warn` rather than a group of them: what makes a stall diagnosable
	 * is reading the frame, the seat that is missing, that seat's owner's watermark and the actual
	 * inputs and state of the frames either side *together*. Split across lines the console
	 * interleaves them with sixty frames of everything else.
	 */
	stuck(report: string): void {
		console.warn(`[netdiag] ${since()} STUCK\n${report}`);
	},

	/**
	 * Everything the match saw, in one line per kind. Printed when the match ends and nothing at
	 * all was wrong is worth saying too — that is the result the quiet console was evidence of.
	 */
	report(): void {
		if (!startedAt) return;
		const secs = (performance.now() - startedAt) / 1000;
		const rows = KINDS.filter((k) => tally[k].count > 0).map((k) => {
			const t = tally[k];
			const every = t.count > 1 ? `, one every ${(secs / t.count).toFixed(1)}s` : '';
			const worst = t.worstMs ? `, worst ${Math.round(t.worstMs)}ms, ${Math.round(t.totalMs)}ms total` : '';
			return `  ${k}: ${t.count}${every}${worst}`;
		});
		// Always printed, even when nothing else was: a match with no stalls and a two-frame lead is
		// a different result from one with no stalls because both machines were level, and the
		// second is the one worth keeping.
		rows.push(`  lead: peaked ${peakAdvantage.toFixed(1)} frame(s) ahead, ${heldFrames} frame(s) given back`);
		console.warn(`[netdiag] match ran ${secs.toFixed(1)}s:\n${rows.join('\n')}`);
	},
};
