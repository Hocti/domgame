// Owned component. Edit freely.
import { DguScrollContainer, register, html, renderKeyText } from 'domgameui';
import { getHintFont } from './ControlHintBar';

/**
 * Vertical list that scrolls its own viewport (not the page): the base container keeps the
 * cursor child in view, so gamepad/keyboard navigation follows the selection instead of
 * relying on the browser's focus scrolling — which never happens here, as nothing is focused.
 *
 * The base also lets the **right stick** scroll it directly, without moving the cursor (see
 * `UIMaster.analogScrollSpeed`). That gesture is invisible, so this component draws it: while
 * there is content below the fold, the bottom edge fades out under a right-stick glyph, and
 * both disappear the moment the list is fully read. An affordance that only exists where the
 * gesture works is worth more than a legend that is on screen the whole time — and it doubles
 * as the "there is more here" cue a clipped list needs anyway.
 */
export class Scroll extends DguScrollContainer {
	static readonly tag = 'app-scroll';

	/** True while there is content past the bottom edge — see the class comment. */
	private more = false;

	connectedCallback(): void {
		// The height chain is inline style, not Tailwind: it is load-bearing (no definite
		// height = no overflow = no scrolling at all), and register() gives every tag
		// `display: inherit`, so the host would otherwise pick up its parent's display.
		// Flex column, not block: the wrapper below is sized as a flex item so it tracks this
		// host's *used* height. A percentage height would not — see render().
		this.style.display = 'flex';
		this.style.flexDirection = 'column';
		this.style.height = '100%';
		this.style.minHeight = '0';
		this.style.position = 'relative'; // the fade + glyph are positioned against this host
		super.connectedCallback();
	}

	disconnectedCallback(): void {
		this.wrapper?.removeEventListener('scroll', this.onScroll);
		this._listening = false;
		super.disconnectedCallback();
	}

	private _listening = false;
	private onScroll = (): void => this.checkMore();

	protected updated(): void {
		super.updated();
		const wrapper = this.wrapper;
		// A mouse wheel and a drag on the scrollbar change how much is left without going
		// anywhere near a render, so the indicator follows the viewport itself.
		if (wrapper && !this._listening) {
			this._listening = true;
			wrapper.addEventListener('scroll', this.onScroll, { passive: true });
		}
		this.checkMore();
	}

	/** Re-measure, and re-render only when the answer changed (this runs from `updated`). */
	private checkMore(): void {
		const wrapper = this.wrapper;
		if (!wrapper) return;
		// 1px of slack: a scrollHeight rounded up over a fractional clientHeight would otherwise
		// leave the "more below" cue on for a list that is completely visible.
		const more = wrapper.scrollHeight - wrapper.clientHeight - wrapper.scrollTop > 1;
		if (more === this.more) return;
		this.more = more;
		this.requestUpdate();
	}

	render() {
		// .dgu-scroll-wrapper is the viewport the base scrolls (it reads/writes its scrollTop),
		// so it is the element that owns the overflow — and the padding, which the base keeps
		// clear around the selected row so a row's border/glow is never clipped.
		//
		// `flex:1 1 0` + `min-height:0`, not `height:100%`: the host is usually itself a flex
		// item (`flex-1`), and a percentage height only resolves against a parent with a
		// *definite* height — a flex-resolved height is not one. So height:100% silently became
		// `auto` and the wrapper grew to its content (853px inside a 485px host); nothing ever
		// overflowed it and the list did not scroll. As a flex item it is sized from the host's
		// used height instead, which is correct however the host was sized. (Absolute
		// positioning also bounds it, but takes it out of flow — the card above is content-sized
		// up to max-h, so it would then collapse.)
		return html`<div
				class="dgu-scroll-wrapper"
				style="flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;padding:.5rem .75rem"
			>
				<div class="flex flex-col gap-3">${this.content}</div>
			</div>
			${this.more ? this.moreCue() : ''}`;
	}

	/** The "there is more below, and this is what moves it" overlay. */
	private moreCue() {
		return html`<div
			class="app-scroll-more pointer-events-none absolute inset-x-0 bottom-0 flex h-10 items-end justify-end pr-3 pb-1"
			style="background:linear-gradient(to top,rgba(6,8,14,.85),rgba(6,8,14,0))"
			aria-hidden="true"
		>
			<span class="flex items-center gap-1 text-sm text-white/55">
				${renderKeyText('%r%', { font: getHintFont() })}
				<span style="line-height:1">▾</span>
			</span>
		</div>`;
	}
}
register(Scroll);
