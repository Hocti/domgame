// Control hints — the bottom-of-screen legend saying which input does what right here.
//
// Nothing sets this list. The bar walks out from whatever the cursor is on and asks each level
// what it accepts (domgameui's `getHints()`), so a toggle says "Toggle" where a button says
// "Confirm", a slider hides the Confirm that would do nothing on it, and a panel replaces the
// legend of the screen behind it — none of which a per-screen list could express.
//
// It names the keys of the **one** device in use: a keyboard player sees `Enter`, a pad player
// sees the A glyph in their own controller's family, and neither is shown the other's. Buttons
// are real glyphs from the `gamepad_fonts` colour webfont, never hardcoded symbols like ✕ / O.
//
// Every token that names a button is *also a mouse button*: clicking it sends that input down
// the same path a real press takes (DguControlHintBar → UIMaster.sendUITap), so the whole UI is
// playable with the mouse alone. A token standing for a whole axis is decoration — see the base.
//
// The other kind of hint — what the *selected* control does — is HelpHintBar; that one is pure
// text and follows the cursor.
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
import { installPadFonts, type FontId } from 'gamepad_fonts';
import { t } from '../i18n';

installPadFonts(); // inject the @font-face rules once, at module load
register(DguKeyText); // <dgu-keytext> — %token% text, usable anywhere in this app's markup

/**
 * The controller family the hints are currently drawn in — pulled, not pushed, so it cannot go
 * stale the way the old module-global did (it needed a manual refresh from eight call sites).
 * Other pad glyphs outside this bar (the tab strip, the scroll cue) match it.
 */
export function getHintFont(): FontId {
	return hintGlyphCtx().font ?? 'xbox-one';
}

/**
 * What every screen gets unless something nearer the cursor says otherwise. Deliberately short:
 * a hint is optional, and a legend that lists every possible input is one nobody reads. Moving
 * the cursor is not in here — a pad player knows what the stick is for, and a keyboard player is
 * told by whichever row is selected (its own `getHints`).
 */
const DEFAULT_HINTS: HintEntry[] = [
	{ action: 'confirm', label: 'Confirm' },
	{ action: 'cancel', label: 'Back' },
];

export class ControlHintBar extends DguControlHintBar {
	static readonly tag = 'app-controlhints';
	protected defaults = DEFAULT_HINTS;

	// The HUD builds this element from a template, so the module's handle to it is taken on
	// connect rather than by a create function.
	connectedCallback(): void {
		super.connectedCallback();
		bar = this;
	}

	protected renderKey(token: ControlHintToken, index: number) {
		return html`<span>${renderKeyName(token.name, hintGlyphCtx(index))}</span>`;
	}

	protected renderGroup(group: ControlHintGroup) {
		return html`<div
			class="flex max-w-[calc(100%-2rem)] flex-wrap items-center justify-center gap-x-5 gap-y-2 rounded-3xl border border-white/10 bg-black/60 px-6 py-2 backdrop-blur"
		>
			${group.entries.map((entry) => this.renderGroupEntry(entry, group.index))}
		</div>`;
	}

	private renderGroupEntry(entry: HintEntry, index: number) {
		const tokens = this.tokensOf(entry, index);
		if (!tokens) return '';
		return html`<span class="flex items-center gap-2">
			<kbd
				class="flex items-center gap-1 rounded-md border border-white/25 bg-white/10 px-2 py-0.5 text-sm font-semibold text-accent"
			>
				${tokens.map((token) => this.renderKeyToken(token, index))}
			</kbd>
			<span class="text-sm text-white/70">${t(entry.label)}</span>
		</span>`;
	}

	render() {
		const groups = this.groups();
		// Empty, not null: DguElement skips a null render, which would strand the last screen's
		// legend on a screen that wants none (the title).
		if (groups.length === 0) return html``;
		return html`<div
			class="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap justify-center gap-3 pb-4"
			style="font-size:1rem"
		>
			${/* wraps: a screen with many hints (the lobby) must not run off the edge, and in a
			     lobby there is one box per seat */ ''}
			${groups.map((group) => this.renderGroup(group))}
		</div>`;
	}
}
register(ControlHintBar);

let bar: ControlHintBar | undefined;

/**
 * Manual override, for the few gestures the tree cannot express — "hold Start to leave the
 * room" belongs to no element. Everything else should be a `getHints()` where the behaviour is:
 * a list set here goes stale exactly the way the old push-based legend did.
 */
export const controlHints = {
	show(items?: HintEntry[]): void {
		if (!bar) return;
		if (items) bar.set(items);
		else bar.reset();
		bar.show();
	},
	hide(): void {
		bar?.hide();
	},
};
