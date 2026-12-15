// Owned component — remap button wired to controlwrap. Edit freely.
//
// The bound key is drawn as a **glyph**, never as its name: the row for a pad's confirm shows
// the A / ✕ / B chip that pad actually has printed on it, and a keyboard row shows the key cap.
// `leftshoulder` is an id, not something a player should have to read off a screen — and on a
// PlayStation pad it is not even the right word. See AGENTS.md, "Buttons are glyphs".
import { DguKeyListenButton, register, html, renderKeyName, glyphCtxForPlayer } from 'domgameui';
import { ControlWrap } from 'controlwrap';
import { audio } from '../audio/AudioBus';
import { saveMapping } from '../input';
import { t } from '../i18n';

export class KeyBtn extends DguKeyListenButton {
	static readonly tag = 'app-keybtn';
	/** which controller (mixed index) this remap targets — set by the settings screen. */
	controllerIndex = 0;

	/**
	 * Drop the action name and show the key alone. For the keyboard panel's grid, where the
	 * row is named once down the left-hand side and repeating it in all four seat columns
	 * would leave no width for the thing the cell is actually there to show.
	 */
	compact = false;
	static observedAttributes = [...DguKeyListenButton.observedAttributes, 'compact'];
	static attributeTypes = { ...DguKeyListenButton.attributeTypes, compact: 'boolean' as const };

	async onListen(_buttonName: string): Promise<string> {
		audio.se('click');
		// controlwrap types this Promise<number>, but keyboard resolves with the keyCode string
		return (await ControlWrap.getInstance().listenKeyFromControllerIndex(
			this.controllerIndex
		)) as unknown as string;
	}

	onRebound(buttonName: string, keyName: string): void {
		ControlWrap.getInstance().setMapping(this.controllerIndex, buttonName, keyName);
		// controlwrap holds the mapping in memory only — writing it down here is what makes a
		// rebind survive a reload. See `input.ts`, "the mapping a controller is actually on".
		saveMapping(this.controllerIndex);
	}

	private _wasActive = false;
	protected updated() {
		if (this.activeAny && !this._wasActive) audio.se('select');
		this._wasActive = this.activeAny;
	}

	/**
	 * The bound key, as its glyph. The context comes from the controller this row targets, so
	 * the same `boost` row draws a key cap for a keyboard seat and that pad's own button art for
	 * a pad — and a Nintendo pad's swapped A/B is already right, because the font is the pad's.
	 *
	 * Read per render rather than cached: lit-html reuses these elements when the panel switches
	 * to another device, so a value captured once would keep drawing the previous pad's family.
	 */
	private glyph() {
		if (!this.keyName) return '—';
		return renderKeyName(this.keyName, glyphCtxForPlayer(this.controllerIndex));
	}

	render() {
		const keyBox = html`<span
			class="rounded-md border px-3 py-1 text-center font-mono ${
				this.compact ? 'block truncate text-sm' : 'min-w-[7rem]'
			} ${
				this.listening
					? 'animate-pulse border-accent text-accent'
					: this.activeAny
						? 'border-accent/50 bg-black/30 text-white'
						: 'border-white/30 bg-black/30 text-white/80'
			}"
		>
			${this.listening ? t('press…') : this.glyph()}
		</span>`;

		if (this.compact) {
			return html`<div
				class="rounded-lg border p-1 transition-all duration-150
					${this.activeAny ? 'dgu-selected bg-accent/15 border-accent/70' : 'bg-white/5 border-white/10 hover:bg-white/[0.08]'}"
			>
				${keyBox}
			</div>`;
		}

		return html`<div
			class="flex items-center justify-between gap-4 rounded-xl border px-4 py-2.5 transition-all duration-150
				${this.activeAny ? 'dgu-selected bg-accent/15 border-accent/70' : 'bg-white/5 border-white/10 hover:bg-white/[0.08]'}"
		>
			<span class="flex items-center gap-3 ${this.activeAny ? 'text-white' : 'text-white/80'}">
				<span
					class="dgu-caret text-accent text-sm ${this.activeAny ? 'inline-block' : 'invisible'}"
					aria-hidden="true"
					>▶</span
				>
				${
					/* `label` is the player-facing name of the action ("Speed up"); `buttonName` is
					 the internal id it maps to ("boost"), and only stands in when no label is given. */ ''
				}
				${this.label || this.buttonName}${this.content}
			</span>
			${keyBox}
		</div>`;
	}
}
register(KeyBtn);
