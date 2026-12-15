// A one-line text prompt, the alert panel's typing cousin: `TextPrompt.ask()` puts a focused
// <input> on screen and resolves with what was typed, or null if it was cancelled.
//
// Why it is not just an AlertPanel with an <input> in it: typing is the one moment where the
// keyboard is NOT a controller. controlwrap listens for keydown on `window`, so without help
// the name "safe" would move the cursor (S = P1 down), fire confirm (F = boost) and generally
// play the menu while the player writes. So while the prompt is up, keydown is stopped in the
// capture phase before controlwrap's own window listener sees it — the browser still inserts
// the character (stopPropagation cancels no default), and Enter / Escape are handled here.
// keyup deliberately passes through: the press that *opened* the prompt is still down, and
// swallowing its release would leave that key stuck for controlwrap.
//
// Gamepad users are unaffected — pad input never reaches this element, so Save / Cancel stay
// navigable with the stick and A/B (there is no on-screen keyboard; a pad cannot type a name).
import { DguPanel, UIMaster, register, html } from 'domgameui';
import { t } from '../i18n';
import './Btn';

export type TextPromptOptions = {
	/** Line above the field, already translated. */
	heading: string;
	/** Pre-filled text (the field opens with it selected). */
	value?: string;
	placeholder?: string;
	maxLength?: number;
	/** What the button that takes the text says, already translated. */
	confirm?: string;
};

export class TextPrompt extends DguPanel {
	static readonly tag = 'app-textprompt';
	static suspendOnExit = false;

	heading = '';
	value = '';
	placeholder = '';
	maxLength = 24;
	confirm = '';

	/** Show the prompt; resolves with the trimmed text, or null when cancelled/left empty. */
	static ask(opts: TextPromptOptions): Promise<string | null> {
		const panel = document.createElement(TextPrompt.tag) as TextPrompt;
		panel.heading = opts.heading;
		panel.value = opts.value ?? '';
		panel.placeholder = opts.placeholder ?? '';
		if (opts.maxLength) panel.maxLength = opts.maxLength;
		panel.confirm = opts.confirm ?? t('Save');
		void UIMaster.instance.showPanel(panel as never);
		return new Promise<string | null>((resolve) => {
			const on = (e: Event) => {
				panel.removeEventListener('Response', on);
				resolve((e as CustomEvent).detail.text as string | null);
			};
			panel.addEventListener('Response', on);
		});
	}

	connectedCallback() {
		this.style.cssText =
			'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);min-width:32rem;max-width:44rem;padding:2rem;' +
			'border-radius:1rem;background:rgba(13,15,24,.97);color:#fff;border:1px solid rgba(255,255,255,.12);' +
			'box-shadow:0 24px 80px rgba(0,0,0,.7);backdrop-filter:blur(8px)';
		window.addEventListener('keydown', this._onKeyDown, true);
		super.connectedCallback();
	}

	disconnectedCallback() {
		window.removeEventListener('keydown', this._onKeyDown, true);
		super.disconnectedCallback();
	}

	private get field(): HTMLInputElement | null {
		return this.querySelector('input');
	}

	protected firstUpdated() {
		const el = this.field;
		if (!el) return;
		el.focus();
		el.select();
	}

	private _onKeyDown = (e: KeyboardEvent): void => {
		e.stopPropagation(); // keep the keystroke out of controlwrap; the character still lands
		if (e.key === 'Enter') {
			e.preventDefault();
			this._save();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			this._cancel();
		} else if (e.key === 'Tab') {
			e.preventDefault(); // nothing else here is focusable, so Tab would only leave the field
		}
	};

	private _respond(text: string | null): void {
		this.dispatchEvent(new CustomEvent('Response', { detail: { text } }));
		void this.close();
	}

	private _save = (): void => {
		const text = (this.field?.value ?? '').trim();
		this._respond(text || null);
	};
	private _cancel = (): void => this._respond(null);

	render() {
		return html`<div class="flex flex-col gap-6 text-[1.4rem]">
			<div class="leading-relaxed">${this.heading}</div>
			${
				/* .value / autofocus are set once, in firstUpdated — a re-render must not overwrite
				 what is being typed, so the field carries no live bindings. */ ''
			}
			<input
				type="text"
				value=${this.value}
				placeholder=${this.placeholder}
				maxlength=${this.maxLength}
				class="w-full rounded-xl border border-white/25 bg-black/40 px-4 py-3 font-mono text-[1.2rem]
					text-white outline-none focus:border-accent"
			/>
			<div class="flex justify-center gap-3">
				<app-btn class="min-w-[8rem]" @callback=${this._save}>${this.confirm}</app-btn>
				<app-btn class="min-w-[8rem]" @callback=${this._cancel}>${t('Cancel')}</app-btn>
			</div>
		</div>`;
	}
}
register(TextPrompt);
