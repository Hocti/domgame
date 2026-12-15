// The main view's backdrop: a flat colour wash under a fixed vignette, living in the bg
// layer so it stays put while screens above it come and go.
//
// Its one job is `setTint()`: the main menu calls it whenever the cursor lands on another
// option, and the wash cross-fades to that option's colour. ani-lib interpolates
// `backgroundColor` component-wise (both ends resolve to `rgb(…)` through getComputedStyle),
// so the transition is a real colour ramp rather than a swap.
import { DguElement, register, html } from 'domgameui';
import ani from 'ani-lib';

/** Resting colour — matches the shell's page background, so the very first fade starts from black. */
export const BASE_TINT = '#05060a';

const TINT_MS = 500;

export class Background extends DguElement {
	static readonly tag = 'g2-bg';

	private tint = BASE_TINT;

	/** The colour the wash is at, or heading to. */
	get tintColor(): string {
		return this.tint;
	}

	connectedCallback(): void {
		// The bg layer is a full-size absolute box; this element has to fill it (register()
		// gives every tag `display: inherit`, so it would otherwise be a zero-height inline box).
		this.style.cssText = 'position:absolute;inset:0';
		super.connectedCallback();
	}

	/** Cross-fade the wash to `color`. Safe to call before the first render. */
	setTint(color: string): void {
		if (color === this.tint) return;
		this.tint = color;
		const wash = this.wash();
		if (!wash) return; // not rendered yet — firstUpdated() will apply it without animating
		ani.stop(wash);
		ani.start(wash).animate({ backgroundColor: color }, { duration: TINT_MS, easing: ani.time.easeOutCubic });
	}

	private wash(): HTMLElement | null {
		return this.querySelector('.g2-bg-wash');
	}

	protected firstUpdated(): void {
		const wash = this.wash();
		if (wash) wash.style.backgroundColor = this.tint;
	}

	render() {
		// The wash carries no inline background in the template: ani-lib writes
		// `style.backgroundColor` directly, and a lit-html style binding here would fight it
		// on the next re-render (a language switch re-renders every mounted element).
		return html`<div class="g2-bg-wash absolute inset-0"></div>
			<div
				class="absolute inset-0"
				style="background:radial-gradient(ellipse at 50% 35%, rgba(255,255,255,.07), transparent 60%),
					radial-gradient(ellipse at 50% 120%, rgba(0,0,0,.65), transparent 65%)"
			></div>`;
	}
}
register(Background);

let bg: Background | undefined;

/** Create the backdrop element (mount via UIMaster.showBG, then reach it with `background()`). */
export function createBackground(): Background {
	bg = document.createElement(Background.tag) as Background;
	return bg;
}

/** The mounted backdrop, if there is one. */
export function background(): Background | undefined {
	return bg;
}
