import { Container, Graphics, Text } from 'pixi.js';
import type { PaddleState, SeatConst } from './types';

// The one kind of UI that belongs inside the canvas — see games/AGENTS.md for the rule and why
// it is drawn this narrowly. A tag is pinned to a paddle, shows and does nothing else, and never
// writes a byte of state.

/** Font size in **field units**, so a tag is the same fraction of the screen at any resolution. */
const FONT_SIZE = 34;
/** Gap between the top of the paddle and the tag. */
const GAP = 16;
const BAR_W = 56;
const BAR_H = 6;

/**
 * The label floating above one paddle: who it is, and whether they can move.
 *
 * The recovery bar is the reason this is in the canvas rather than in the HUD. "That paddle just
 * dashed and is frozen for a third of a second" is information the *opponent* has to act on, and
 * they have to act on it where the paddle is — a bar in the corner of the screen is the same fact
 * delivered too late to use. Position is the information.
 *
 * Two cheap-by-construction details, because this runs for four paddles at 60fps:
 *  * the `Text` is written **once**; only `position` and `alpha` change per frame. Assigning
 *    `.text` re-rasterises a texture, and four of those a frame is a visible hitch.
 *  * the bar is one fixed quad whose `scale.x` moves, not a `Graphics` redrawn each frame.
 */
export class PaddleTag extends Container {
	// `label` is taken — pixi's Container uses it for its own debug name.
	private caption: Text;
	private bar: Graphics;
	private barBg: Graphics;
	private recoverFrames: number;

	constructor(seat: SeatConst) {
		super();
		this.recoverFrames = Math.max(1, seat.recoverFrames);
		this.eventMode = 'none';
		this.interactiveChildren = false;

		this.caption = new Text({
			text: seat.label,
			style: {
				fontSize: FONT_SIZE,
				fontWeight: '900',
				fill: seat.color,
				// A dark outline, because one of the eight characters is white and one of the
				// venues is nearly white: without it that tag disappears on that field.
				stroke: { color: 0x05060a, width: 6, join: 'round' },
			},
		});
		this.caption.anchor.set(0.5, 1);
		this.caption.eventMode = 'none';

		this.barBg = new Graphics().rect(-BAR_W / 2, 0, BAR_W, BAR_H).fill({ color: 0x05060a, alpha: 0.65 });
		this.bar = new Graphics().rect(-BAR_W / 2, 0, BAR_W, BAR_H).fill({ color: seat.color });
		this.barBg.eventMode = 'none';
		this.bar.eventMode = 'none';
		this.barBg.visible = false;
		this.bar.visible = false;

		// Child order is part of the contract the tests read: 0 = bar background, 1 = bar fill,
		// 2 = caption.
		this.addChild(this.barBg, this.bar, this.caption);
	}

	/**
	 * Follow one paddle for one frame. Reads the state; writes nothing back.
	 *
	 * `shakeX`/`shakeY` are the renderer's hitstop offset — passed in rather than recomputed so
	 * the tag lands on exactly the same jitter as the paddle it belongs to.
	 */
	update(p: PaddleState, halfLen: number, shakeX = 0, shakeY = 0): void {
		const top = p.y + shakeY - halfLen;
		this.position.set(p.x + shakeX, top - GAP);
		this.caption.alpha = p.freeze > 0 ? 0.45 : 1;

		const recovering = p.freeze > 0;
		this.barBg.visible = recovering;
		this.bar.visible = recovering;
		if (recovering) {
			// The bar drains left-to-right as the freeze counts down; anchoring the scale at the
			// left edge is why the quad is drawn centred on 0 and moved, not redrawn.
			this.bar.scale.x = Math.min(1, p.freeze / this.recoverFrames);
			this.barBg.position.y = 4;
			this.bar.position.y = 4;
		}
	}
}

/**
 * The container every tag lives in. Deaf by construction: `eventMode: 'none'` plus
 * `interactiveChildren = false` means nothing under here is in a hit test at all, so a tag can
 * never swallow a click meant for the canvas or catch a cursor that is walking the UI.
 */
export function makeTagOverlay(): Container {
	const overlay = new Container();
	overlay.eventMode = 'none';
	overlay.interactiveChildren = false;
	return overlay;
}
