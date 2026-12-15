// Owned component. Edit freely.
import { DguCheckBox, register, html } from 'domgameui';
import { audio } from '../audio/AudioBus';

export class Check extends DguCheckBox {
	static readonly tag = 'app-check';
	private _wasActive = false;
	render() {
		const dim = this.lock || this.unselectable ? 'opacity-40' : '';
		return html`<div
			class="flex items-center gap-4 rounded-xl border px-4 py-2.5 transition-all duration-150
				${this.activeAny ? 'dgu-selected bg-accent/15 border-accent/70' : 'bg-white/5 border-white/10 hover:bg-white/[0.08]'}
				${dim}"
		>
			<span
				class="dgu-caret text-accent text-sm ${this.activeAny ? 'inline-block' : 'invisible'}"
				aria-hidden="true"
				>▶</span
			>
			<span
				class="grid h-7 w-7 place-items-center rounded-md border-2 text-black transition-colors
					${this.value ? 'bg-accent border-accent' : 'border-white/40'}"
				>${this.value ? '✓' : ''}</span
			>
			<span class="flex-1 ${this.activeAny ? 'text-white' : 'text-white/80'}"
				>${this.label ?? ''}${this.content}</span
			>
		</div>`;
	}
	protected updated() {
		if (this.activeAny && !this._wasActive) audio.se('select');
		this._wasActive = this.activeAny;
	}
}
register(Check);
