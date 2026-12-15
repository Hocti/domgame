// Start / escape, told apart by how long it is held — used by the two selection screens.
//
// Those screens need one key to mean two things, and the two are not equally reversible: a tap
// opens the match rules (harmless, closes again) and a hold **leaves the room** (everyone else
// watches you disappear). A hold is the right shape for the second: it is one gesture rather than
// a modal asking "are you sure", and it cannot be produced by a fumble. `DguHoldButton` does this
// for a *button*; this is the same rule for a key that belongs to no element.
//
// **The tap fires on release, and it has to.** Until the key is let go there is no way to know
// which of the two gestures it was, and firing the tap at press-time would open the rules panel
// every time somebody started a hold.
//
// Escape is read off `ips.system` (a keyboard's Escape is a fixed system key that belongs to no
// seat) *and* off every player channel (a pad's START arrives there) — the same pair `GameScreen`
// reads to decide who paused, and for the same reason: any of the people at this machine may do
// this, and the keyboard's answer never belongs to a seat.
import { UIButton, pressing, type InputGroup } from 'controlwrap';

/** How long start/escape must be held to count as a hold. **tuning** — matches `DguHoldButton`. */
export const HOLD_MS = 800;

export type StartGesture = 'tap' | 'hold' | null;

export class StartHold {
	private since = 0;
	/** Set when the hold has fired, so the release that follows is not also read as a tap. */
	private spent = false;
	/**
	 * False until the key has been seen *up*.
	 *
	 * Because a gesture may not begin with a key that was already down when this tracker started
	 * caring: the tap opens a panel, the panel takes the input, and the screen gets it back with
	 * the key possibly still held from the press that closed the panel again. Without this, that
	 * leftover press starts a hold nobody asked for — and the hold is the one that leaves the room.
	 */
	private armed = false;

	/**
	 * Call once per frame with the frame's inputs. Returns the gesture that *completed* this frame.
	 *
	 * @param progress 0..1 while a hold is filling — for a screen that wants to draw it.
	 */
	update(ips: InputGroup): StartGesture {
		const held = this.heldNow(ips);
		const now = performance.now();
		if (!this.armed) {
			if (!held) this.armed = true;
			return null;
		}
		if (!held) {
			const tapped = this.since > 0 && !this.spent;
			this.since = 0;
			this.spent = false;
			return tapped ? 'tap' : null;
		}
		if (!this.since) {
			this.since = now;
			return null;
		}
		if (this.spent || now - this.since < HOLD_MS) return null;
		this.spent = true;
		return 'hold';
	}

	/** 0..1 — how full a hold in progress is. 0 when nothing is held. */
	get progress(): number {
		if (!this.since || this.spent) return 0;
		return Math.min(1, (performance.now() - this.since) / HOLD_MS);
	}

	/**
	 * Forget whatever was in flight — call it when something else takes the input away (a panel
	 * opening), or the release that happens off-screen would come back as a stray tap.
	 */
	reset(): void {
		this.since = 0;
		this.spent = false;
		this.armed = false;
	}

	private heldNow(ips: InputGroup): boolean {
		if (pressing(ips.system, UIButton.escape)) return true;
		for (const k in ips.player) {
			const ip = ips.player[Number(k)];
			if (ip && pressing(ip, UIButton.escape)) return true;
		}
		return false;
	}
}
