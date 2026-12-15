// Owned component. Edit freely.
//
// The looks of a DguTextField. Three visual states, not two, because the control has three:
// idle, selected-by-the-cursor (the caret and the accent border, same as every other row) and
// *editing* — where the box lights up and a hint appears saying the keyboard is now the text's.
// Without that third state a player has no way to tell whether their arrow keys are about to
// move the caret or leave the field.
import { DguTextField, register, html } from 'domgameui';
import { audio } from '../audio/AudioBus';
import { t } from '../i18n';

export class TextField extends DguTextField {
	static readonly tag = 'app-textfield';
	private _wasActive = false;

	render() {
		const dim = this.lock || this.unselectable ? 'opacity-40' : '';
		const box = this.editing
			? 'bg-black/60 border-accent ring-2 ring-accent/40'
			: this.activeAny
				? 'dgu-selected bg-accent/15 border-accent/70'
				: 'bg-white/5 border-white/10 hover:bg-white/[0.08]';
		return html`<div
			class="flex items-center gap-4 rounded-xl border px-4 py-2.5 transition-all duration-150 ${box} ${dim}"
		>
			<span
				class="dgu-caret text-accent text-sm ${this.activeAny && !this.editing ? 'inline-block' : 'invisible'}"
				aria-hidden="true"
				>▶</span
			>
			${
				this.label
					? html`<span class="w-40 shrink-0 ${this.activeAny ? 'text-white' : 'text-white/80'}"
							>${this.label}</span
						>`
					: ''
			}
			${
				/* No .value binding — the base writes the element's value imperatively so a
				  re-render mid-typing cannot move the caret to the end. */ ''
			}
			<input
				type=${this.password ? 'password' : 'text'}
				placeholder=${this.placeholder}
				maxlength=${this.maxLength}
				tabindex="-1"
				spellcheck="false"
				autocomplete="off"
				class="min-w-0 flex-1 rounded-md border-0 bg-black/40 px-3 py-1.5 font-mono text-[1.05rem]
					text-white outline-none placeholder:text-white/25 read-only:cursor-pointer"
				@input=${this.onFieldInput}
			/>
			<span class="w-24 shrink-0 text-right text-[0.8rem] uppercase tracking-wider text-accent/80">
				${this.editing ? t('typing') : ''}
			</span>
		</div>`;
	}

	protected updated() {
		super.updated(); // keeps the <input> in step with `value` / `editing`
		if (this.activeAny && !this._wasActive) audio.se('select');
		this._wasActive = this.activeAny;
	}
}
register(TextField);
