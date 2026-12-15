// Owned component. Edit freely.
import { DguRadioGroup, register, html } from 'domgameui';
import { audio } from '../audio/AudioBus';
import { reactive } from './reactive';

export class Radio extends DguRadioGroup {
	static readonly tag = 'app-radio';
	private _wasActive = false;
	/** Display names keyed by member id, each mapped to its suggested option. */
	declare votes: Record<string, string>;
	render() {
		// Locked rows say so and stop answering the mouse. The keyboard/gamepad half is the base's
		// `add()` (which refuses while locked); a click sets `value` directly, so it needs its own
		// guard or the mouse would be a way round the lock.
		const dim = this.lock ? 'opacity-40 grayscale pointer-events-none' : '';
		return html`<div
			class="rounded-xl border px-4 py-2.5 transition-all duration-150 ${dim}
				${this.activeAny ? 'dgu-selected bg-accent/15 border-accent/70' : 'bg-white/5 border-white/10 hover:bg-white/[0.08]'}"
		>
			<div
				class="mb-2 flex items-center gap-3 text-sm uppercase tracking-wider ${
					this.activeAny ? 'text-accent' : 'text-white/50'
				}"
			>
				<span class="dgu-caret text-sm ${this.activeAny ? 'inline-block' : 'invisible'}" aria-hidden="true"
					>▶</span
				>
				${this.label ?? ''}${this.content}
			</div>
			<div class="flex flex-wrap gap-2">
				${this.optionArray.map(
					(o) => {
						const voters = Object.entries(this.votes)
							.filter(([, option]) => option === o)
							.map(([name]) => name)
							.join(' · ');
						return html`<button
							class="relative rounded-lg border px-4 py-1.5 font-medium transition-colors cursor-pointer ${
								o === this.value
									? 'bg-accent text-black border-accent'
									: 'border-white/25 text-white/80 hover:border-white/50 hover:bg-white/10'
							}"
							@click=${() => this.selectOption(o)}
						>
							<app-cursor-marker
								.labels=${voters}
								style="position:absolute;left:50%;top:-1.35rem;transform:translateX(-50%);z-index:1"
							></app-cursor-marker>
							${o}
						</button>`;
					}
				)}
			</div>
		</div>`;
	}
	protected updated() {
		if (this.activeAny && !this._wasActive) audio.se('select');
		this._wasActive = this.activeAny;
	}
}
reactive(Radio, { votes: {} as Record<string, string> });
register(Radio);
