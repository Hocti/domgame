// Mirrors `game/explosionFx.ts`'s own logic exactly, for sound instead of pixels: a pure
// comparison of each slot's identity against what was last heard, driven straight off
// `PongState.explosions` — not off `Ev.hit` — because that is what stays correct across a
// rollback correction (or, today, an F3/F4 hard jump) with no special-casing. `Ev.hit` alone
// can't: it is a one-shot event that only ever fires once, the first time a frame is presented,
// and a corrected frame's explosion can appear, move, or disappear with no *new* event for
// `GameScreen.presentEvents` to see — the render layer already reads state directly for the same
// reason (see `explosionFx.ts`'s header).
import type { ExplosionSlot } from '../game/types';
import { DT } from '../game/constants';
import { audio } from './AudioBus';

type Heard = { startFrame: number; x: number; y: number; id: number } | null;

/** One per `GameScreen` — `sync()` on every presented frame (a normal advance or a hard jump),
 *  `dispose()` when the screen goes away. */
export class ExplosionAudioTracker {
	private heard: Heard[] = [];

	sync(slots: readonly ExplosionSlot[], tick: number): void {
		while (this.heard.length < slots.length) this.heard.push(null);
		slots.forEach((slot, i) => {
			const was = this.heard[i]!;
			// Still the same hit as last time this slot was checked — a few frames of real-time
			// drift against the playing instance's own clock is the acceptable cost of not
			// re-triggering a sound that is already mid-flight for the right reason.
			if (was && was.startFrame === slot.startFrame && was.x === slot.x && was.y === slot.y) return;
			if (was) audio.stopTracked('hit', was.id);
			if (!slot.active) {
				this.heard[i] = null;
				return;
			}
			const id = audio.playTracked('hit');
			// A reconciliation can reveal a hit that, by the time this machine hears about it, is
			// already a few frames into its life — join it partway through rather than always
			// starting the sound from silence.
			const relFrame = tick - slot.startFrame;
			if (relFrame > 0) audio.seekTracked('hit', id, relFrame * DT);
			this.heard[i] = { startFrame: slot.startFrame, x: slot.x, y: slot.y, id };
		});
	}

	dispose(): void {
		for (const h of this.heard) if (h) audio.stopTracked('hit', h.id);
		this.heard = [];
	}
}
