// Owned component. Edit freely.
import {
	DguTabContainer,
	register,
	html,
	type TabRenderCtx,
	type PrevRenderCtx,
	type NextRenderCtx,
	type TabContainerRenderCtx,
} from 'domgameui';
import { installPadFonts, glyphChar, fontFamily, kbGlyphChar, KEYBOARD_FONT_FAMILY } from 'gamepad_fonts';
import { getHintFont } from './ControlHintBar';
import { lastDeviceKind, onDeviceKindChange } from '../input';

installPadFonts(); // @font-face rules for both the pad and keyboard fonts (idempotent)

const BTN =
	'grid h-9 min-w-9 place-items-center rounded-md px-1 text-white/60 hover:bg-white/10 hover:text-white cursor-pointer';

export class Tabs extends DguTabContainer {
	static readonly tag = 'app-tabs';

	private offDevice?: () => void;

	/**
	 * The prev/next affordances name the *real* bindings, and re-dress themselves to whatever
	 * the player last touched: a pad switches tabs with the shoulder buttons (controlwrap pairs
	 * prevTab/nextTab to LB/RB), a keyboard with Tab — which loops, so both sides show it.
	 */
	private renderSwitchKey(side: 'prev' | 'next') {
		if (lastDeviceKind() === 'keyboard') {
			const cap = kbGlyphChar('Tab');
			return cap
				? html`<span style="font-family:'${KEYBOARD_FONT_FAMILY}';font-size:1.5em;line-height:1">${cap}</span>`
				: html`<span class="text-xs font-semibold">Tab</span>`;
		}
		return html`<span
			class="pad-glyph"
			style="font-family:'${fontFamily(getHintFont())}';font-size:1.35em;line-height:1"
			>${glyphChar(side === 'prev' ? 'lb' : 'rb')}</span
		>`;
	}

	protected renderPrev({ prevTab }: PrevRenderCtx) {
		return html`<button class=${BTN} @click=${prevTab}>${this.renderSwitchKey('prev')}</button>`;
	}
	protected renderNext({ nextTab }: NextRenderCtx) {
		return html`<button class=${BTN} @click=${nextTab}>${this.renderSwitchKey('next')}</button>`;
	}
	protected renderTab({ tab, index, isActive, switchTab }: TabRenderCtx) {
		return html`<button
			class="relative px-5 py-2 font-semibold tracking-wide transition-colors cursor-pointer ${
				isActive ? 'text-accent' : 'text-white/60 hover:text-white'
			}"
			@click=${() => switchTab(index)}
		>
			${(tab as HTMLElement).getAttribute('title') ?? `tab ${index + 1}`}
			${isActive ? html`<span class="absolute inset-x-3 -bottom-px h-0.5 rounded bg-accent"></span>` : ''}
		</button>`;
	}
	// Full-height flex column: the bar stays pinned at the top and only the tab body scrolls.
	// Inline style rather than Tailwind because this sizing is load-bearing (a broken height
	// chain silently disables scrolling), and register() gives every tag `display: inherit`.
	connectedCallback(): void {
		this.style.display = 'flex';
		this.style.flexDirection = 'column';
		this.style.height = '100%';
		// Swapping between keyboard and pad mid-panel must re-dress the two switch keys.
		this.offDevice = onDeviceKindChange(() => this.requestUpdate());
		super.connectedCallback();
	}

	disconnectedCallback(): void {
		this.offDevice?.();
		this.offDevice = undefined;
		super.disconnectedCallback();
	}

	protected renderContainer({ prev, tabs, next, activeTab }: TabContainerRenderCtx) {
		// min-height:0 on the body is required — a flex item's default min-height:auto would let
		// it grow past the panel instead of handing the overflow to the scroll container inside.
		return html`<div class="flex items-center gap-2 border-b border-white/15" style="flex:0 0 auto">
				${prev}
				<div class="flex flex-1 gap-1">${tabs}</div>
				${next}
			</div>
			<div class="p-4" style="flex:1 1 0;min-height:0">${activeTab}</div>`;
	}
}
register(Tabs);
