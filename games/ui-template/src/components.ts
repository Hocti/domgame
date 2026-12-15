// Owned UI components for game2, subclassing domgameui base classes directly (the same
// DguButton / DguListContainer / DguSelector … the Pong template's components extend).
// Edit freely — a fork owns this file.
import {
	DguButton,
	DguCheckBox,
	DguKeyListenButton,
	DguListContainer,
	DguScrollContainer,
	DguSelector,
	register,
	html,
} from 'domgameui';
import { ControlWrap } from 'controlwrap';
import { t } from './i18n';

/** Fired (bubbling) by a G2Btn the moment the cursor — or the mouse — lands on it. */
export const FOCUS_EVENT = 'g2-focus';

const ROW = 'flex items-center gap-4 rounded-xl border px-4 py-2.5 transition-all duration-150 ';
const ROW_ON = 'dgu-selected bg-accent/15 border-accent/70 ';
const ROW_OFF = 'bg-white/5 border-white/10 hover:bg-white/[0.08] ';

/** ▶ marker in front of the selected row; kept in the layout when hidden so nothing shifts. */
const caret = (active: boolean) =>
	html`<span class="dgu-caret text-accent text-sm ${active ? 'inline-block' : 'invisible'}" aria-hidden="true"
		>▶</span
	>`;

/** A menu button. Announces its own selection with {@link FOCUS_EVENT} so a screen can react. */
export class G2Btn extends DguButton {
	static readonly tag = 'g2-btn';
	private _wasActive = false;

	render() {
		const dim = this.lock ? 'opacity-40 grayscale' : this.unselectable ? 'opacity-25' : '';
		return html`<button
			type="button"
			class="w-full flex items-center justify-center gap-2 rounded-xl border px-7 py-2.5 font-semibold tracking-wide
				transition-all duration-150 outline-none cursor-pointer
				${this.active
				? 'dgu-selected bg-accent text-black border-accent scale-[1.03]'
				: 'bg-white/5 text-white/85 border-white/15 hover:bg-white/10 hover:border-white/30'}
				${dim}"
		>
			<span
				class="dgu-caret text-black text-[0.8em] ${this.active ? 'inline-block' : 'hidden'}"
				aria-hidden="true"
				>▶</span
			>
			<span>${this.content}</span>
		</button>`;
	}

	protected updated() {
		if (this.active && !this._wasActive) {
			this.dispatchEvent(
				new CustomEvent(FOCUS_EVENT, { bubbles: true, detail: { name: this.getAttribute('name') ?? '' } })
			);
		}
		this._wasActive = this.active;
	}
}
register(G2Btn);

/** Vertical, keyboard/gamepad-navigable list container. */
export class G2List extends DguListContainer {
	static readonly tag = 'g2-list';
	render() {
		return html`<div class="flex flex-col gap-3">${this.content}</div>`;
	}
}
register(G2List);

/**
 * Vertical list that scrolls its own viewport (not the page): the base container keeps the
 * cursor child in view, so gamepad/keyboard navigation follows the selection instead of
 * relying on the browser's focus scrolling — which never happens here, as nothing is focused.
 */
export class G2Scroll extends DguScrollContainer {
	static readonly tag = 'g2-scroll';

	connectedCallback(): void {
		// The height chain is inline style, not Tailwind: it is load-bearing (no definite
		// height = no overflow = no scrolling at all), and register() gives every tag
		// `display: inherit`, so the host would otherwise pick up its parent's display.
		this.style.display = 'block';
		this.style.height = '100%';
		super.connectedCallback();
	}

	render() {
		// .dgu-scroll-wrapper is the viewport the base scrolls (it reads/writes its scrollTop),
		// so it is the element that owns the height + overflow.
		//
		// The padding is not decoration: `overflow` clips at the padding box, and a selected
		// row paints outside its own box (accent border, and the scale-up on g2-btn), so with
		// the rows flush to the edges those were shaved off. The base scroller keeps the same
		// padding clear around the selected row as it follows the cursor, so the gutter holds
		// at every scroll position — not just at the ends. The extra room on the right also
		// keeps the scrollbar off the rows.
		return html`<div
			class="dgu-scroll-wrapper"
			style="height:100%;overflow-y:auto;overflow-x:hidden;padding:.5rem .75rem"
		>
			<div class="flex flex-col gap-3">${this.content}</div>
		</div>`;
	}
}
register(G2Scroll);

/** Left/right cycles through a fixed set of options. */
export class G2Select extends DguSelector {
	static readonly tag = 'g2-select';

	// The base parses `options` once, on connect — not enough for a row whose choices depend on
	// the machine (the Screen and Max refresh rows change when a monitor is plugged in or the
	// window moves), since lit-html reuses the same element across the re-render.
	static observedAttributes = [...DguSelector.observedAttributes, 'options'];

	attributeChangedCallback(name: string, old: string | null, value: string | null): void {
		if (name === 'options') {
			// Before connect the base does the parsing itself — and without firing a callback,
			// which is what the initial `value=` binding relies on.
			if (!this.isConnected) return;
			const opts = (value ?? '').split(',').filter(Boolean);
			if (opts.join(',') !== this.optionArray.join(',')) {
				this.optionArray = opts;
				// Only when the current pick is gone (its screen was unplugged, say) — and then
				// it really is a change, so letting the callback fire is the point.
				if (!opts.includes(this.value)) this.value = opts[0] ?? '';
				this.requestUpdate();
			}
			return;
		}
		super.attributeChangedCallback(name, old, value);
	}

	render() {
		return html`<div class="${ROW} justify-between ${this.active ? ROW_ON : ROW_OFF}">
			<span class="flex items-center gap-3 ${this.active ? 'text-white' : 'text-white/80'}">
				${caret(this.active)}${this.label ?? ''}${this.content}
			</span>
			<span class="flex items-center gap-1">
				<button
					class="grid h-8 w-8 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white cursor-pointer"
					@click=${() => this.add(-1)}
				>
					◀
				</button>
				<span
					class="min-w-[8rem] rounded-md px-3 py-1 text-center font-semibold ${this.active
						? 'bg-accent/20 text-accent'
						: 'bg-black/30 text-white'}"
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
}
register(G2Select);

/** On/off row. Confirm (or a click) toggles it. */
export class G2Check extends DguCheckBox {
	static readonly tag = 'g2-check';
	render() {
		const dim = this.lock || this.unselectable ? 'opacity-40' : '';
		return html`<div class="${ROW} ${this.active ? ROW_ON : ROW_OFF} ${dim}">
			${caret(this.active)}
			<span
				class="grid h-7 w-7 place-items-center rounded-md border-2 text-black transition-colors
					${this.value ? 'bg-accent border-accent' : 'border-white/40'}"
				>${this.value ? '✓' : ''}</span
			>
			<span class="flex-1 ${this.active ? 'text-white' : 'text-white/80'}"
				>${this.label ?? ''}${this.content}</span
			>
		</div>`;
	}
}
register(G2Check);

/** Remap row: confirm starts listening, the next key/button pressed becomes the binding. */
export class G2KeyBtn extends DguKeyListenButton {
	static readonly tag = 'g2-keybtn';
	/** which controller (mixed index) this remap targets — set by the settings panel. */
	controllerIndex = 0;

	// The base parses button-name / key-name once, on connect. That is not enough here: the
	// settings panel re-renders the same rows when the player switches to another controller,
	// and lit-html reuses the DOM, so a row that only read its attributes at birth would keep
	// showing the previous pad's binding. Observing both attributes keeps the row honest.
	// (They map to camelCase fields, so the base's generic attributeChangedCallback — which
	// assigns by attribute name — can't do it.)
	static observedAttributes = [...DguKeyListenButton.observedAttributes, 'button-name', 'key-name'];

	attributeChangedCallback(name: string, old: string | null, value: string | null): void {
		if (name === 'button-name' || name === 'key-name') {
			if (name === 'button-name') this.buttonName = value ?? '';
			else this.keyName = value ?? '';
			this.requestUpdate();
			return;
		}
		super.attributeChangedCallback(name, old, value);
	}

	async onListen(_buttonName: string): Promise<string> {
		// controlwrap types this Promise<number>, but keyboard resolves with the keyCode string
		return (await ControlWrap.getInstance().listenKeyFromControllerIndex(
			this.controllerIndex
		)) as unknown as string;
	}

	onRebound(buttonName: string, keyName: string): void {
		ControlWrap.getInstance().setMapping(this.controllerIndex, buttonName, keyName);
	}

	render() {
		return html`<div class="${ROW} justify-between ${this.active ? ROW_ON : ROW_OFF}">
			<span class="flex items-center gap-3 ${this.active ? 'text-white' : 'text-white/80'}">
				${caret(this.active)}${this.buttonName}${this.content}
			</span>
			<span
				class="min-w-[7rem] rounded-md border px-3 py-1 text-center font-mono ${this.listening
					? 'animate-pulse border-accent text-accent'
					: this.active
						? 'border-accent/50 bg-black/30 text-white'
						: 'border-white/30 bg-black/30 text-white/80'}"
			>
				${this.listening ? t('press…') : this.keyName}
			</span>
		</div>`;
	}
}
register(G2KeyBtn);
