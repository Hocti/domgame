// Owned component. Edit freely.
import { DguSelector, register, html } from 'domgameui';
import { audio } from '../audio/AudioBus';

export class Select extends DguSelector {
	static readonly tag = 'app-select';
	private _wasActive = false;

	// `options` and `value` are both live — the base observes them (see DguSelector). Rows whose
	// choices are discovered rather than declared depend on it: the monitors attached, the
	// refresh rates this screen offers, the profiles saved so far.
	render() {
		const dim = this.lock ? 'opacity-40 grayscale pointer-events-none' : '';
		return html`<div
			class="flex items-center justify-between gap-4 rounded-xl border px-4 py-2.5 transition-all duration-150 ${dim}
				${this.activeAny ? 'dgu-selected bg-accent/15 border-accent/70' : 'bg-white/5 border-white/10 hover:bg-white/[0.08]'}"
		>
			<span class="flex items-center gap-3 ${this.activeAny ? 'text-white' : 'text-white/80'}">
				<span
					class="dgu-caret text-accent text-sm ${this.activeAny ? 'inline-block' : 'invisible'}"
					aria-hidden="true"
					>▶</span
				>
				${this.label ?? ''}${this.content}
			</span>
			<span class="flex items-center gap-1">
				<button
					class="grid h-8 w-8 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white cursor-pointer"
					@click=${() => this.add(-1)}
				>
					◀
				</button>
				<span
					class="min-w-[8rem] rounded-md px-3 py-1 text-center font-semibold ${
						this.activeAny ? 'bg-accent/20 text-accent' : 'bg-black/30 text-white'
					}"
					>${this.value}</span
				>
				<button
					class="grid h-8 w-8 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white cursor-pointer"
					@click=${() => this.add(1)}
				>
					▶
				</button>
			</span>
		</div>`;
	}
	protected updated() {
		if (this.activeAny && !this._wasActive) audio.se('select');
		this._wasActive = this.activeAny;
	}
}
register(Select);
