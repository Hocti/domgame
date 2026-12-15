// Owned component. Edit freely.
//
// A button that only fires after being held (domgameui's DguHoldButton). Used where a stray
// tap would cost work that cannot be undone — "reset the pad layout", "leave the editor" —
// and the surface underneath is exactly what a stray tap would land on.
import { DguHoldButton, register, html } from 'domgameui';
import { audio } from '../audio/AudioBus';

export class HoldBtn extends DguHoldButton {
	static readonly tag = 'app-holdbtn';
	holdMs = 700;

	onPress(): boolean {
		audio.se('select');
		return super.onPress();
	}

	render() {
		const p = this.progress;
		return html`<button
			type="button"
			class="dgu-hit relative w-full overflow-hidden rounded-lg border px-4 py-2 text-sm font-semibold tracking-wide
				transition-colors duration-150 outline-none cursor-pointer select-none
				${this.activeAny ? 'dgu-selected border-accent bg-accent/20 text-white' : 'border-white/20 bg-white/5 text-white/85'}"
			style="touch-action:none"
		>
			${/* The background and bottom bar both fill: the gesture is visible before it fires. */ ''}
			<span
				class="absolute inset-0 origin-left bg-accent/60"
				style="transform:scaleX(var(--dgu-hold-progress));transition:transform 60ms linear"
			></span>
			<span class="relative">${this.content}</span>
			${p > 0 ? html`<span class="relative ml-2 opacity-70">${Math.round(p * 100)}%</span>` : ''}
			<span
				aria-hidden="true"
				class="absolute inset-x-0 bottom-0 h-1 origin-left bg-white/90"
				style="transform:scaleX(var(--dgu-hold-progress));transition:transform 60ms linear"
			></span>
		</button>`;
	}
}
register(HoldBtn);
