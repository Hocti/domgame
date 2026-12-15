// Dev-only, off by default even in a dev build: a per-frame full-state stream between peers,
// purely to turn a desync from "the hash disagrees at frame N" (`MatchSession`'s production
// pulse, once every `PULSE_MS`) into "field X was 3.001 here and 3.002 there", without
// reproducing it by hand first. That is real bandwidth a match must never pay, which is why it
// needs its own arm/disarm (F7) on top of `isDevMode()` rather than riding along automatically —
// see `docs/online-testing.md`.
//
// Deliberately outside `MatchSession`: it shares nothing with the production protocol but the
// transport. The `MatchLink` it sends on is fetched independently from `NetSource.link()` —
// a second, unrelated subscription onto the same wire, exactly as safe as the first one
// `MatchSession` already holds (see `LobbySource.link()`: every call returns a fresh wrapper, and
// `onMessage` is a plain multi-listener subscription, not a second connection).
import { quantizeDeep } from 'utils/state';
import { devNet, isDevMode } from '../devMode';
import type { MatchLink } from './viewModel';

/** Mirrors `Ch.bulk` in `libs/netkit/netlobby` (large, non-time-critical payloads) — kept local, this
 *  channel is never part of the shipped protocol `MatchSession` speaks. */
const CH_VERIFY = 3;

/** How many recent frames a peer's snapshot can still be matched against — the same "small,
 *  bounded ring, no reason to keep more" reasoning as `MAX_TUNING_FRAMES` (`@hocti/netplay`). */
const WINDOW = 8;

type VerifyMsg = { f: number; s: unknown };

/** First differing leaf, depth-first — names the one field a hash can only name the frame of. */
function firstDiff(a: unknown, b: unknown, path = '$'): { path: string; mine: unknown; theirs: unknown } | null {
	if (a === b) return null;
	if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return { path, mine: a, theirs: b };
	const keys = new Set([...Object.keys(a as Record<string, unknown>), ...Object.keys(b as Record<string, unknown>)]);
	for (const k of keys) {
		const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
		if (d) return d;
	}
	return null;
}

/** One per match, symmetric on every machine — there is no host here, unlike F1–F4: arming your
 *  own stream is diagnostics about what *you* see, not a decision about what frame anyone runs. */
export class StateVerify {
	// Own instance state drives every decision here, exactly as `MatchSession` keeps `_stepMode`/
	// `_pause`/etc. private and only *mirrors* them into `devNet` for the panel — `devNet` is a
	// write-only display side-channel, never read back, so two instances (or a test standing in
	// for two machines) never fight over one shared flag.
	private _armed = false;
	private mine = new Map<number, unknown>();
	private off?: () => void;

	constructor(private readonly link: MatchLink) {}

	get armed(): boolean {
		return this._armed;
	}

	/** F7. */
	toggle(): void {
		if (!isDevMode()) return;
		this._armed = !this._armed;
		devNet.verifyArmed = this._armed;
		devNet.verify = null;
		this.mine.clear();
		if (this._armed && !this.off) {
			this.off = this.link.onMessage((_from, ch, data) => {
				if (ch !== CH_VERIFY || !this._armed) return;
				const msg = JSON.parse(new TextDecoder().decode(data)) as VerifyMsg;
				this.compare(msg.f, msg.s);
			});
		}
	}

	/** Once per simulated frame, after it has run — see `GameScreen.captureAllInput`. */
	report(frame: number, state: unknown): void {
		if (!this._armed) return;
		const q = quantizeDeep(state);
		this.mine.set(frame, q);
		for (const f of this.mine.keys()) if (f <= frame - WINDOW) this.mine.delete(f);
		const bytes = new TextEncoder().encode(JSON.stringify({ f: frame, s: q } satisfies VerifyMsg));
		this.link.send('all', CH_VERIFY, bytes, false);
	}

	private compare(frame: number, theirs: unknown): void {
		const mine = this.mine.get(frame);
		if (mine === undefined) {
			// Arrived before this machine simulated the frame, or long enough after that the ring
			// already evicted it — either way there is nothing here to compare against. A real
			// desync is still caught by the production hash pulse; this only ever reports what it
			// can actually diff.
			devNet.verify = { kind: 'missed', frame };
			return;
		}
		const diff = firstDiff(mine, theirs);
		devNet.verify = diff
			? { kind: 'mismatch', frame, path: diff.path, mine: String(diff.mine), theirs: String(diff.theirs) }
			: { kind: 'ok', frame };
	}

	dispose(): void {
		this.off?.();
		this.off = undefined;
	}
}
