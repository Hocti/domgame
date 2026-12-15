// Owned component (seeded from `domgameui add button`). Edit freely.
import { DguButton, register, html } from 'domgameui';
import { UDLR, type Input } from 'controlwrap';
import { audio } from '../audio/AudioBus';
import { reactive } from './reactive';

export class Btn extends DguButton {
	static readonly tag = 'app-btn';
	private _wasActive = false;

	/**
	 * Hold the cursor here: while set, every direction press is swallowed, so the cursor cannot
	 * walk off this button in any direction.
	 *
	 * There is no other place this can be done. Input is delivered to the control the cursor is on
	 * and *bubbles upwards* (`UIMaster.bubbleInput`), so a container or a screen only ever sees a
	 * press its children declined — by which time the container has already moved the cursor. The
	 * one thing that can refuse a move is the control being moved away from.
	 *
	 * Character select's Ready button is the caller: readying up is a commitment the rest of the
	 * room is already counting down against, so until it is taken back with cancel there is nothing
	 * else in that seat to press — see `OnlineCharSelectScreen.seatFrozen`.
	 */
	trap = false;
	static observedAttributes = [...DguButton.observedAttributes, 'trap'];
	static attributeTypes = { ...DguButton.attributeTypes, trap: 'boolean' as const };

	/** Read-only echo of someone else's cursor on this button — see `ColorSwatch`'s own `ghost`,
	 *  the same idea for a grid of colours. `ResultScreen` is the first caller: a guest watching
	 *  which of the host's own choices they are currently on. */
	declare ghost: boolean;
	/** Names of advisory cursors currently resting on this action. */
	declare hovers: string;
	/** Fired the instant this button's own real cursor lands (keyboard/gamepad traversal or a
	 *  mouse hover — domgameui treats them the same), for a caller broadcasting where a real
	 *  cursor now is — the other half of `ghost`. Not reactive: a callback changes no pixels. */
	onHover?: () => void;

	captureInput(ip: Input): boolean {
		const { x, y } = UDLR(ip);
		if (this.trap && (x !== 0 || y !== 0)) return true;
		return super.captureInput(ip);
	}

	render() {
		const dim = this.lock ? 'opacity-40 grayscale' : this.unselectable ? 'opacity-25' : '';
		const variant = this.getAttribute('variant');
		const size =
			variant === 'hero'
				? 'min-h-40 px-10 py-7 text-[2rem] font-black uppercase tracking-[0.08em]'
				: variant === 'icon'
					? 'h-16 w-16 p-0 text-[1.8rem]'
					: // a whole column of the character-select seat row: it fills the height it is
						// given and is drawn dashed, because what it stands for is an *empty slot*
						variant === 'seat'
						? 'h-full border-dashed px-4 py-6 text-[0.95rem]'
						: // a table's column heading: it has to fit the column it labels, so it carries
							// no padding of its own and takes the width its grid cell gives it
							variant === 'col'
							? 'px-1 py-0.5 text-[0.85rem] uppercase tracking-wider'
							: 'px-7 py-2.5';
		return html`<button
			type="button"
			aria-label=${this.getAttribute('aria-label') ?? ''}
			class="group relative w-full flex items-center justify-center gap-2 rounded-xl border ${size}
				font-semibold tracking-wide transition-all duration-150 outline-none cursor-pointer
				${
					this.activeAny
						? 'dgu-selected bg-accent text-black border-accent scale-[1.03]'
						: this.ghost
							? 'border-dashed border-amber-300'
							: 'bg-white/5 text-white/85 border-white/15 hover:bg-white/10 hover:border-white/30'
				}
				${dim}"
		>
			<app-cursor-marker
				.labels=${this.hovers}
				style="position:absolute;left:50%;top:-1.15rem;transform:translateX(-50%);z-index:1"
			></app-cursor-marker>
			<span
				class="dgu-caret text-black text-[0.8em] ${this.activeAny ? 'inline-block' : 'hidden'}"
				aria-hidden="true"
				>▶</span
			>
			<span>${this.content}</span>
		</button>`;
	}
	// select SE when the cursor lands / mouse hovers (active false→true); click SE on press.
	protected updated() {
		if (this.activeAny && !this._wasActive) {
			audio.se('select');
			this.onHover?.();
		}
		this._wasActive = this.activeAny;
	}
	onPress() {
		audio.se('click');
		this.dispatchEvent(new Event('callback'));
		return true;
	}
}
reactive(Btn, { ghost: false, hovers: '' });
register(Btn);
