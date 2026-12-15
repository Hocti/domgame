import { getUITap, type InputGroup } from 'controlwrap';
import type { PlayerSetup, PongInput } from './types';
import { AXIS_MAX } from './tables';

/**
 * controlwrap `InputGroup` → one `PongInput` per seat. Works for gamepad, keyboard AND virtual
 * pad players uniformly. Both axes are read the same way (whichever of the d-pad and the stick
 * is pushed further wins), so four-way movement needs no new key bindings — `input.ts` has had
 * left/right on every keyboard layout all along.
 *
 * The *game* buttons, not `ui_tap`'s confirm/cancel: those are pinned to A/B on a pad however
 * the player remaps things, so reading them would have ignored a rebind. On a keyboard the two
 * are the same press anyway — `ui_pair` in input.ts pairs boost/brake to confirm/cancel.
 *
 * **Quantisation happens here**, on the way in, and nowhere else. Two machines never read the
 * same float off an analogue stick, but they must agree on the input exactly, because the input
 * is what gets sent over the wire. Rounding to nine steps locally, before the simulation sees
 * anything, is what makes that agreement possible.
 */
export function adaptInputs(ips: InputGroup, players: PlayerSetup[]): PongInput[] {
	return players.map((p) => {
		const ip = ips.player[p.controllerIndex];
		if (!ip) return { ax: 0, ay: 0, dash: false, brake: false };
		return {
			ax: quantizeAxis(ip.mixedDpad?.x ?? 0, ip.analog?.x ?? 0),
			ay: quantizeAxis(ip.mixedDpad?.y ?? 0, ip.analog?.y ?? 0),
			// The button is still called `boost`: it keeps its old job (steering the ball inside
			// the post-hit window) and gains a second one (dashing the paddle). Renaming it would
			// have invalidated every keyboard and gamepad profile a player has already saved.
			dash: getUITap(ip.button?.boost),
			brake: getUITap(ip.button?.brake),
		};
	});
}

/** The louder of the d-pad and the stick, rounded to an integer −4..4. */
function quantizeAxis(dig: number, ana: number): number {
	const v = Math.abs(ana) > Math.abs(dig) ? ana : dig;
	const q = Math.round(v * AXIS_MAX);
	return q < -AXIS_MAX ? -AXIS_MAX : q > AXIS_MAX ? AXIS_MAX : q;
}
