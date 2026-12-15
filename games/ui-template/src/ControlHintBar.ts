// The adaptive control-hint bar. Nothing pushes a list at it: it walks out from whatever the
// cursor is on and asks each level what it accepts (domgameui's `getHints()`), so a checkbox
// says "Toggle" where a button says "Confirm" without this file knowing either exists.
//
// The glyphs re-dress themselves to the device in hand:
//   • keyboard → the real key caps that player has bound, from the `keyboard` webfont
//   • gamepad  → that pad's buttons in its own family (Xbox A/B, PlayStation ✕/○, Switch …)
// A hint names the *action*, and the resolver looks it up in the live controlwrap mapping — so a
// rebind shows up in the bar for free, and only ever one device's spelling is shown at a time.
//
// This game sets `preserveNavKeys: true` (see input.ts): the arrows and Enter are the navigation
// keys for everyone here, whatever a seat has mapped, so those are the keys the bar names.
//
// Every token that names a button is also a mouse target: clicking it sends that button down
// the same path a real press takes (DguControlHintBar → UIMaster.sendUITap). One player means
// every source — pad, keyboard, mouse — is that player, so there is nobody to mis-address.
import {
	DguControlHintBar,
	DguKeyText,
	register,
	html,
	renderKeyName,
	hintGlyphCtx,
	type ControlHintGroup,
	type ControlHintToken,
	type HintEntry,
} from 'domgameui';
import { installPadFonts } from 'gamepad_fonts';
import { onDeviceChange } from './deviceWatch';
import { t, t2 } from './i18n';

installPadFonts(); // inject pad + keyboard @font-face once, at module load
register(DguKeyText); // <dgu-keytext> — %token% text, usable anywhere in this app's markup

// Labels are marked with t2 here and translated by render(), so a language switch re-dresses the
// bar without the table having to be rebuilt. Moving the cursor is deliberately not listed —
// see the base class: a hint is optional, and arrows on a menu are not news.
const DEFAULTS: HintEntry[] = [
	{ action: 'confirm', label: t2('Confirm') },
	{ action: 'cancel', label: t2('Back') },
];

export class ControlHintBar extends DguControlHintBar {
	static readonly tag = 'g2-controlhints';
	protected defaults = DEFAULTS;

	protected renderKey(token: ControlHintToken, index: number) {
		return html`<span>${renderKeyName(token.name, hintGlyphCtx(index))}</span>`;
	}

	protected renderGroup(group: ControlHintGroup) {
		return html`<div class="flex items-center gap-5 rounded-full border border-white/10 bg-black/60 px-6 py-2 backdrop-blur">
			${group.entries.map((entry) => this.renderPill(entry, group.index))}
		</div>`;
	}

	private renderPill(entry: HintEntry, index: number) {
		const tokens = this.tokensOf(entry, index);
		if (!tokens) return '';
		return html`<span class="flex items-center gap-2">
			<kbd class="flex items-center gap-1 rounded-md border border-white/25 bg-white/10 px-2 py-0.5">
				${tokens.map((token) => this.renderKeyToken(token, index))}
			</kbd>
			<span class="text-sm text-white/70">${t(entry.label)}</span>
		</span>`;
	}

	render() {
		const groups = this.groups();
		// Empty, not null: a null render is skipped, which would strand a legend on a screen that
		// wants none.
		if (groups.length === 0) return html``;
		return html`<div
			class="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center pb-4"
			style="font-size:1rem"
		>
			${groups.map((group) => this.renderGroup(group))}
		</div>`;
	}
}
register(ControlHintBar);

let bar: ControlHintBar | undefined;

/** Create the hint bar element (mount via UIMaster.showFG, then keep the reference). */
export function createControlHints(): ControlHintBar {
	bar = document.createElement(ControlHintBar.tag) as ControlHintBar;
	return bar;
}

// The bar already follows controlwrap's own device change (watchHintDevice). This is the app's
// separate watcher, which also drives other chrome — keep them in step.
onDeviceChange(() => bar?.refresh());
