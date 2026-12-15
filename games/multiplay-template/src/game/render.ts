import { Application, Graphics, Container } from 'pixi.js';
import type { PongConst, PongState } from './types';
import { Phase } from './types';
import { PaddleTag, makeTagOverlay } from './PaddleTag';
import { HITSTOP_MAX, HITSTOP_SHAKE_FAR, HITSTOP_SHAKE_NEAR } from './constants';
import { ExplosionPresenter } from './explosionFx';

/**
 * Pixi renderer for a Pong match. The 16:9 field is contain-fit + centred in the container.
 *
 * `autoStart: false` on purpose: pixi's own ticker is a second requestAnimationFrame loop,
 * so with it running the game stepped in one callback and painted in another. The two drift
 * against each other and a frame occasionally lands between them — visible as a hitch. The
 * game loop is the only loop; `draw()` presents the frame it just simulated.
 *
 * It reads `PongState` and writes nothing back. Everything it needs that does not change during
 * a match (colours, sizes, seat labels) comes from `PongConst`.
 */
export class PongRenderer {
	private app = new Application();
	private field = new Container();
	private gField = new Graphics();
	private gLine = new Graphics();
	private gPaddles = new Graphics();
	private gBall = new Graphics();
	/** Slower/wider smoke, drawn *below* paddles/ball — see `explosionFx.ts`. */
	private fxSmoke = new Container();
	/** Fast sparks, drawn *above* paddles/ball. */
	private fxFire = new Container();
	private explosionPresenter = new ExplosionPresenter(this.fxFire, this.fxSmoke);
	/** Everything pinned to a game object: labels, recovery bars. Never hit-tested. */
	private overlay = makeTagOverlay();
	private tags: PaddleTag[] = [];
	private cnst: PongConst;
	private fieldColor: string;
	/**
	 * The strip's drawn position and width, eased towards the simulated one.
	 *
	 * Presentation only — it is deliberately **not** in the state, and the simulation never reads
	 * it. A goal moves the strip instantly, and an instant jump reads as a rendering glitch;
	 * sliding it over a few frames is how a player sees that *the goal did that*.
	 */
	private shownLine = { x: 0, half: 0 };
	/** Scratch for {@link shake} — one object, reused, so a 60fps shake allocates nothing. */
	private jitter = { x: 0, y: 0 };
	readonly ready: Promise<void>;

	constructor(container: HTMLElement, cnst: PongConst) {
		this.cnst = cnst;
		this.fieldColor = cnst.rules.fieldColor;
		this.ready = this.app
			.init({
				background: '#05060a',
				antialias: true,
				resizeTo: container,
				autoDensity: true,
				autoStart: false,
			})
			.then(() => {
				container.appendChild(this.app.canvas);
				// The overlay is a child of `field`, so it inherits the contain-fit scale and the
				// centring offset for free — a tag is positioned in field units, exactly like the
				// paddle it belongs to, and there is no screen-space conversion anywhere.
				this.field.addChild(
					this.gField,
					this.gLine,
					this.fxSmoke,
					this.gPaddles,
					this.gBall,
					this.fxFire,
					this.overlay
				);
				this.app.stage.addChild(this.field);
				this.tags = cnst.seats.map((seat) => {
					const tag = new PaddleTag(seat);
					this.overlay.addChild(tag);
					return tag;
				});
				this.drawField();
				this.resize(container.clientWidth, container.clientHeight);
			});
	}

	/** The pitch itself never changes during a match — build that geometry once. */
	private drawField(): void {
		const { w, h } = this.cnst.field;
		this.gField.clear();
		this.gField.rect(0, 0, w, h).fill({ color: this.fieldColor }).stroke({ color: 0x2a2a3a, width: 4 });
	}

	/** The centre strip moves and thickens with the score, so it is redrawn every frame. */
	private drawLine(state: PongState): void {
		const { h } = this.cnst.field;
		// ease towards the simulated strip; see `shownLine`
		if (this.shownLine.half === 0) Object.assign(this.shownLine, state.line);
		this.shownLine.x += (state.line.x - this.shownLine.x) * 0.15;
		this.shownLine.half += (state.line.half - this.shownLine.half) * 0.15;
		const { x, half } = this.shownLine;

		this.gLine.clear();
		this.gLine.rect(x - half, 0, half * 2, h).fill({ color: 0x2a2a3a, alpha: 0.55 });
		for (let y = 0; y < h; y += 48) {
			this.gLine.rect(x - 2, y + 8, 4, 28).fill({ color: 0x2a2a3a });
		}
	}

	resize(w: number, h: number): void {
		const f = this.cnst.field;
		const scale = Math.min(w / f.w, h / f.h); // contain-fit 16:9
		this.field.scale.set(scale);
		this.field.position.set((w - f.w * scale) / 2, (h - f.h * scale) / 2);
		// repaint immediately: while the match is paused no draw() is coming to do it
		if (this.app.renderer) this.app.render();
	}

	/**
	 * The hitstop shake: while something is frozen, draw it a fixed distance away in a direction
	 * that changes every frame. Motion with no net displacement reads as impact, and it is the
	 * only thing that distinguishes "this frame is a deliberate pause" from "the game hitched".
	 *
	 * `Math.random()` here is safe and deliberate — this is presentation, evaluated after the
	 * frame is simulated, and it never travels back into the state. The same frame replayed on
	 * two machines shakes differently and stays bit-identical where it matters.
	 */
	private shake(hitstop: number, out: { x: number; y: number }): { x: number; y: number } {
		out.x = 0;
		out.y = 0;
		if (hitstop <= 0) return out;
		// Furthest at full hitstop and settling as it runs out, so a heavy hit visibly calms down
		// rather than stopping dead.
		const far = Math.min(1, hitstop / HITSTOP_MAX);
		const dist = HITSTOP_SHAKE_NEAR + (HITSTOP_SHAKE_FAR - HITSTOP_SHAKE_NEAR) * far;
		const angle = Math.random() * Math.PI * 2;
		out.x = Math.cos(angle) * dist;
		out.y = Math.sin(angle) * dist;
		return out;
	}

	draw(state: PongState): void {
		if (!this.app.renderer) return;
		this.drawLine(state);

		const thick = this.cnst.paddleThick;
		this.gPaddles.clear();
		for (let i = 0; i < state.paddles.length; i++) {
			const p = state.paddles[i]!;
			const seat = this.cnst.seats[i]!;
			const k = this.shake(p.hitstop, this.jitter);
			const g = this.gPaddles
				.roundRect(p.x + k.x - thick / 2, p.y + k.y - seat.len / 2, thick, seat.len, 6)
				.fill({ color: seat.color, alpha: p.dash ? 1 : p.freeze > 0 ? 0.6 : 1 });
			// alignment: 0 = drawn inward, so the accent never grows the paddle past its hit rect.
			if (seat.edgeColor) g.stroke({ color: seat.edgeColor, width: 4, alignment: 0 });
			// The tag rides the shake with its paddle — a label that stayed still while the thing
			// it names jumped would read as two separate objects.
			this.tags[i]?.update(p, seat.len / 2, k.x, k.y);
		}

		// ball (blink faintly while waiting for the serve)
		this.gBall.clear();
		const b = state.ball;
		const alpha = state.phase === Phase.serve ? (Math.floor(state.tick / 15) % 2 ? 0.3 : 1) : 1;
		const bk = this.shake(b.hitstop, this.jitter);
		this.gBall.circle(b.x + bk.x, b.y + bk.y, this.cnst.ballR).fill({ color: 0xffffff, alpha });

		// State ids keep their display ids across frames; finished pairs are pooled and retargeted.
		this.explosionPresenter.sync(state.explosions, state.tick);

		this.app.render(); // nothing else does — the ticker is off (see the class comment)
	}

	destroy(): void {
		this.app.destroy(true, { children: true });
	}
}
