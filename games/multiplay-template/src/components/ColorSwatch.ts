// Owned component. Edit freely.
import { DguButton, register, html } from 'domgameui';
import { audio } from '../audio/AudioBus';
import { reactive } from './reactive';

/**
 * One choice in a shared colour grid — character select's paddle colour, and the venue picker.
 *
 * It shows **two different things at once**, and keeping them apart is the whole design:
 *
 *  * `hovers` — who is *looking* at this swatch. Their cursor is here; they have not decided.
 *    Drawn as a named badge that breathes (a small, continuous scale), because "still choosing"
 *    should read as motion at a glance across the room.
 *  * `labels` — who has *taken* it. Drawn as a thick, perfectly still ring with the name under
 *    it. Deliberately **not** dimmed: a colour someone owns is the most important thing on the
 *    grid to be able to see clearly, and greying it out says "unavailable" about the one square
 *    that is most definitely spoken for.
 *
 * Both come from replicated state and neither is special-cased for the local player: my own
 * cursor and my own pick travel to everyone else by exactly the path theirs travel to me, so
 * what I see of them is what they see of me. `mine` only picks out which ring is *this* seat's,
 * for colour; it changes no behaviour.
 *
 * `taken` still dims — but only for a swatch nobody has actually claimed a *name* on (a CPU
 * seat's colour), so the grid can still say "not this one" without contradicting the above.
 *
 * `ghost` is the venue picker's read-only echo of a remote cursor (see StageSelectScreen);
 * `onHover` is the other half, fired the instant this swatch's own real cursor lands
 * (keyboard/gamepad traversal or a mouse hover — domgameui treats them the same) so a caller
 * driving a real cursor can broadcast where it now is, without this component knowing why.
 */
export class ColorSwatch extends DguButton {
	static readonly tag = 'app-colorswatch';
	private _wasActive = false;

	// Every one of these is fed from replicated state by a parent that re-renders when the room
	// changes — so they must re-render *this* element too. `declare` (not a field) on purpose:
	// see `reactive`'s own doc comment for why a class field would silently undo it.
	declare color: string;
	declare mine: boolean;
	declare taken: boolean;
	declare ghost: boolean;
	declare labels: string;
	/** Names whose cursor is on this swatch right now but who have not committed — see above. */
	declare hovers: string;
	/**
	 * A name for the swatch *itself* — the venue picker's "Midnight", "Wine".
	 *
	 * Deliberately not `labels`: that answers "who took this", and a caption that went through it
	 * would draw every venue with the thick owner ring and bold text. This one is only a word
	 * under a colour, and it changes no other part of the swatch's appearance.
	 */
	declare caption: string;
	/** One character drawn inside the box — the venue list's `?` random entry. */
	declare glyph: string;
	/** Not reactive: a callback changes no pixels. */
	onHover?: () => void;

	render() {
		const owned = this.labels.length > 0;
		const ring = this.activeAny
			? 'scale-110 border-white'
			: this.ghost
				? 'scale-110 border-dashed border-amber-300'
				: owned
					? this.mine
						? 'border-4 border-accent'
						: 'border-4 border-white/80'
					: 'border-white/20';
		// Only an unclaimed-but-unavailable swatch dims; see the class comment.
		const dim = this.taken && !owned && !this.mine ? 'opacity-40' : '';
		return html`<div class="relative flex flex-col items-center gap-1">
			${
				/* `app-swatch-box` is a hook, not a style: the coloured square is what tests and
				  screenshots need to point at, and "the div with class relative" stopped meaning it
				  the moment this wrapper needed to be positioned too. */ ''
			}
			<div
				class="app-swatch-box relative grid h-11 w-11 place-items-center rounded-xl border-2 transition-all duration-150 ${ring} ${dim}"
				style=${`background:${this.color}`}
			>
				${this.glyph ? html`<span class="text-[1.4rem] font-black leading-none text-white/80">${this.glyph}</span>` : ''}
				${owned && this.mine ? html`<span class="absolute -top-1.5 -right-1.5 text-[0.85rem]">✓</span>` : ''}
			</div>
			${
				this.hovers
					? html`<app-cursor-marker
							.labels=${this.hovers}
							style="position:absolute;top:-1rem;left:50%;z-index:10;transform:translateX(-50%)"
						></app-cursor-marker>`
					: ''
			}
			<div
				class="h-3 max-w-14 truncate text-[0.6rem] leading-none ${owned ? 'font-bold text-white' : 'text-white/60'}"
			>
				${this.labels || this.caption}
			</div>
		</div>`;
	}
	protected updated() {
		if (this.activeAny && !this._wasActive) {
			audio.se('select');
			this.onHover?.();
		}
		this._wasActive = this.activeAny;
	}
}
reactive(ColorSwatch, {
	color: '#ffffff',
	mine: false,
	taken: false,
	ghost: false,
	labels: '',
	hovers: '',
	caption: '',
	glyph: '',
});
register(ColorSwatch);
