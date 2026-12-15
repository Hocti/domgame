// The single menu screen.
//
// Two bits of motion live here:
//   • on every appearance the header and then each option float up into place, one after
//     the next (see floatIn in transitions.ts);
//   • moving the cursor re-tints the whole view — each option owns a colour, and the
//     backdrop in the bg layer cross-fades to it (see Background.ts).
// The tint is driven by the FOCUS_EVENT a G2Btn fires when it becomes active, so it follows
// the mouse as faithfully as the keyboard or a gamepad.
import { DguScreen, UIMaster, register, html, nextTick } from 'domgameui';
import { background, BASE_TINT } from './Background';
import { floatIn } from './transitions';
import { t, t2 } from './i18n';
import { FOCUS_EVENT, G2Btn } from './components';
import './components';
import './SettingsPanel';

type Option = { name: string; label: string; tint: string };

/** Labels are marked with t2 here and translated at render time, so they follow a switch. */
const OPTIONS: Option[] = [
	{ name: 'start', label: t2('Start'), tint: '#0d2438' },
	{ name: 'options', label: t2('Options'), tint: '#2a1b3d' },
	{ name: 'quit', label: t2('Quit'), tint: '#3a1620' },
];

export class MainMenu extends DguScreen {
	static readonly tag = 'g2-mainmenu';

	connectedCallback() {
		super.connectedCallback();
		this.addEventListener(FOCUS_EVENT, this.onFocus as EventListener);
	}

	disconnectedCallback() {
		this.removeEventListener(FOCUS_EVENT, this.onFocus as EventListener);
		super.disconnectedCallback();
	}

	private onFocus = (e: CustomEvent<{ name: string }>) => {
		const opt = OPTIONS.find((o) => o.name === e.detail.name);
		background()?.setTint(opt?.tint ?? BASE_TINT);
	};

	//appearance animation=========================================

	/**
	 * Header first, then one option at a time. `_inAnimation` holds all input off until the
	 * last one lands (UIMaster.frameUpdate drops input while it is set), so a player who
	 * mashes confirm can't act on a menu they have not seen yet.
	 */
	private async appear(): Promise<void> {
		// Hide the screen synchronously — before the first await, i.e. still in the task that
		// mounted it — so the resting layout is never painted at full opacity for a frame.
		this.style.opacity = '0';
		this.show();
		this._inAnimation = true;
		// One turn of the event loop: the screen renders on a microtask, and g2-list only
		// re-inserts its captured children on its own render, so the buttons are not
		// queryable any earlier than this.
		await nextTick(() => {});
		const header = this.querySelector('.g2-menu-header') as HTMLElement | null;
		const opts = Array.from(this.querySelectorAll(G2Btn.tag)) as HTMLElement[];
		// floatIn applies the "before" state synchronously, so it is safe to un-hide right after
		const done = floatIn(header ? [header, ...opts] : opts);
		this.style.opacity = '';
		await done;
		this._inAnimation = false;
	}

	async enterAni(): Promise<void> {
		await this.appear();
	}

	async resume(): Promise<void> {
		await this.appear();
	}

	//handlers=====================================================

	private onOption(name: string): void {
		// 'start' and 'quit' stay placeholders — game2 has no game screen yet, and a web build
		// has no window to close.
		if (name === 'options') void UIMaster.instance.showPanel(document.createElement('g2-settings') as never);
	}

	render() {
		return html`<div class="absolute inset-0 grid place-items-center text-white">
			<div class="flex flex-col items-center">
				<div class="g2-menu-header flex flex-col items-center">
					<h1 class="mb-2 text-[6rem] font-black leading-none tracking-[0.15em]">GAME 2</h1>
					<p class="mb-10 text-[1rem] uppercase tracking-[0.4em] text-white/40">
						${t('single player · domgameui')}
					</p>
				</div>
				<g2-list class="flex w-80 flex-col gap-3 text-[1.5rem]">
					${OPTIONS.map(
						(o) =>
							html`<g2-btn name=${o.name} @callback=${() => this.onOption(o.name)}>${t(o.label)}</g2-btn>`
					)}
				</g2-list>
			</div>
		</div>`;
	}
}
register(MainMenu);
