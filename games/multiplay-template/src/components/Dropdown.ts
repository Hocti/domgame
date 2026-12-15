// Owned component. Edit freely.
//
// The dropdown-style sibling of app-select: app-select cycles its value on left/right, which
// only works when it is alone on its row (see domgameui AGENTS.md rule 6) — a filter row with
// several selects side by side would have left/right eaten by whichever one the cursor is on,
// and the cursor could never step to the next filter. This one leaves left/right alone while
// closed and only takes over up/down + confirm/cancel once the popup is open.
import { DguDropdown, register, html } from 'domgameui';
import { audio } from '../audio/AudioBus';

export class Dropdown extends DguDropdown {
	static readonly tag = 'app-dropdown';
	private _wasActive = false;

	// Same reason app-select observes it: the choices can depend on the machine, and lit-html
	// reuses this element across re-renders rather than rebuilding it.
	static observedAttributes = [...DguDropdown.observedAttributes, 'options'];

	attributeChangedCallback(name: string, old: string | null, value: string | null): void {
		if (name === 'options') {
			if (!this.isConnected) return;
			const opts = (value ?? '').split(',').filter(Boolean);
			if (opts.join(',') !== this.optionArray.join(',')) {
				this.optionArray = opts;
				if (!opts.includes(this.value)) this.value = opts[0] ?? '';
				this.requestUpdate();
			}
			return;
		}
		super.attributeChangedCallback(name, old, value);
	}

	render() {
		const dim = this.lock || this.unselectable ? 'opacity-40' : '';
		return html`<div
			class="relative flex items-center justify-between gap-4 rounded-xl border px-4 py-2.5 transition-all duration-150
				${this.activeAny ? 'dgu-selected bg-accent/15 border-accent/70' : 'bg-white/5 border-white/10 hover:bg-white/[0.08]'}
				${dim}"
		>
			<span class="flex items-center gap-3 ${this.activeAny ? 'text-white' : 'text-white/80'}">
				<span
					class="dgu-caret text-accent text-sm ${this.activeAny && !this.open ? 'inline-block' : 'invisible'}"
					aria-hidden="true"
					>▶</span
				>
				${this.label ?? ''}${this.content}
			</span>
			<button
				type="button"
				tabindex="-1"
				class="flex min-w-[8rem] items-center justify-between gap-2 rounded-md bg-black/30 px-3 py-1 text-center font-semibold
					${this.activeAny ? 'text-accent' : 'text-white'}"
				@click=${() => (this.open ? this.closePopup(false) : this.openPopup())}
			>
				<span class="truncate">${this.value}</span>
				<span class="text-[0.7em] opacity-70">${this.open ? '▲' : '▼'}</span>
			</button>
			${
				this.open
					? html`<ul
							class="absolute right-0 top-full z-20 mt-1 max-h-[16rem] min-w-[8rem] overflow-y-auto rounded-lg
							border border-white/15 bg-[#14171f] py-1 shadow-2xl"
						>
							${this.optionArray.map(
							(o, i) =>
								html`<li
									class="cursor-pointer whitespace-nowrap px-3 py-1.5 text-white/85 hover:bg-white/10
										${i === this.highlightIndex ? 'bg-accent/20 text-accent' : ''}"
									@click=${() => this.pick(i)}
								>
									${o}
								</li>`
						)}
						</ul>`
					: ''
			}
		</div>`;
	}

	protected updated() {
		if (this.activeAny && !this._wasActive) audio.se('select');
		this._wasActive = this.activeAny;
	}
}
register(Dropdown);
