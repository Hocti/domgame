import { register, html } from 'domgameui';
import { ControlWrap, ControllerId, YES, PAUSE, type InputGroup } from 'controlwrap';
import { anyPlayerPress } from 'domgameui';
import { steamInfo } from 'steam_api';
import ani from 'ani-lib';
import { audio } from '../audio/AudioBus';
import { t } from '../i18n';
import { useVirtualPadPlayer } from '../input';
import { settings } from '../store/settings';
import { nav } from '../app';
import { GAME_TITLE } from '../identity';
import { AnimScreen } from './transitions';

// Big placeholder "studio logos" for the cinematic opening — swap for real art later.
const LOGO_EMOJIS = ['🎮', '🕹️', '🎲'];
// How long the wordmark view waits, idle, before looping back into the attract animation.
const IDLE_LOOP_MS = 8000;

/**
 * Title / "press any key to start" screen. Its *function* is fixed: the first player press
 * claims the main controller and enters the menu. It has two presentation modes (settings.intro):
 *
 *  - 'classic'  — the static title wordmark (`GAME_TITLE`), shown immediately (original behaviour).
 *  - 'attract'  — a game-style opening: 2–3 logos fade in/out, then a placeholder animation
 *                 (a coloured box crossing the screen over 10s) plays with "press any key"
 *                 floating on top, then it settles on the wordmark view; if left idle it
 *                 loops back to the animation. During the logos a key press greatly speeds
 *                 them up, and START (escape) skips the whole opening straight to the logo view.
 *
 * All the animation is driven by ani-lib (which runs its own rAF loop), so we only build the
 * queues and let it play; teardown just stops the queues.
 */
export class TitleScreen extends AnimScreen {
	static readonly tag = 'app-title';

	private started = false;
	private mode: 'classic' | 'attract' = 'classic';
	private phase: 'logos' | 'animation' | 'wordmark' = 'wordmark';

	private logoEl: HTMLElement | null = null;
	private boxEl: HTMLElement | null = null;
	private logoAni?: ReturnType<typeof ani.start>;
	private idleTimer = 0;

	connectedCallback(): void {
		this.mode = settings.get().intro === 'attract' ? 'attract' : 'classic';
		this.phase = this.mode === 'attract' ? 'logos' : 'wordmark';
		super.connectedCallback();
	}

	/**
	 * No hints at all here. The screen says "press any key or touch to start" — *any* key, so
	 * there is no particular one to name, and a legend listing Confirm and Back would be
	 * answering a question nobody asked before the game has even begun.
	 */
	getHints() {
		return null;
	}

	protected firstUpdated(): void {
		// This screen exists to ask "which device is the main player's?" — the answer is *how*
		// the game was started. A touch-only device has no key, so a tap counts as an answer and
		// claims the on-screen pad (see isVirtualPadPlayer).
		//
		// A mouse click counts too, as **keyboard 1**. It was once ignored on the grounds that
		// there is no "mouse player", which is true of the input model and unhelpful to the
		// person clicking: they are on a desktop, the keyboard is the device in the room, and
		// every menu after this one already treats a click as a press on the shared UI channel
		// that keyboard 1 drives. Refusing here made the very first screen the one place where
		// clicking did nothing.
		this.addEventListener('pointerdown', (e: PointerEvent) => {
			if (this.mode === 'attract' && this.phase === 'logos') {
				this.speedUpLogos(); // a tap during the opening fast-forwards it, like a key
				return;
			}
			if (e.pointerType === 'touch') useVirtualPadPlayer();
			else ControlWrap.getInstance().mainControllerIndex = ControllerId.KEYBOARD_1;
			this.start();
		});

		this.logoEl = this.querySelector('.title-logo-emoji');
		this.boxEl = this.querySelector('.title-box');

		if (this.mode === 'attract') this.enterLogos();
		else this.setPhase('wordmark'); // classic: straight to the static logo, no loop
	}

	render() {
		// Reads platform services only through platform_env / steam_api — the game never
		// touches the Steam SDK / electron directly. On non-steam shells this is
		// simply { available: false } and the line is omitted.
		const steam = steamInfo();
		// kept out of the t(...) options object — a nested t() call there is invisible to the extractor
		const playerName = steam.playerName ?? t('Player');
		const pressLabel = t('press any key or touch to start');
		return html`<div
			class="absolute inset-0 select-none overflow-hidden bg-radial from-white/[0.06] to-transparent"
		>
			<!-- attract: giant studio logos, one at a time -->
			<div class="title-logo absolute inset-0 grid place-items-center" style="display:none">
				<div
					class="title-logo-emoji text-[16rem] leading-none drop-shadow-[0_0_60px_rgba(251,191,36,0.35)]"
				></div>
			</div>

			<!-- attract: placeholder opening animation (a coloured box crossing the screen) -->
			<div class="title-anim absolute inset-0" style="display:none">
				<div
					class="title-box absolute left-0 top-0 h-32 w-32 rounded-2xl
						bg-gradient-to-br from-accent to-accent/50 shadow-[0_0_60px_rgba(251,191,36,0.6)]"
				></div>
			</div>

			<!-- the title wordmark view (classic mode, and the attract loop's resting state) -->
			<div class="title-wordmark absolute inset-0 grid place-items-center text-center" style="display:none">
				<div>
					<h1
						class="text-[13rem] font-black leading-none tracking-[0.12em]
							bg-gradient-to-b from-white to-white/40 bg-clip-text text-transparent
							drop-shadow-[0_0_60px_rgba(251,191,36,0.3)]"
					>
						${GAME_TITLE.toUpperCase()}
					</h1>
					<p class="mt-10 animate-pulse text-[1.8rem] uppercase tracking-[0.35em] text-accent">
						${pressLabel}
					</p>
					${
						steam.available
							? html`<p class="mt-4 text-[1.25rem] opacity-70">
									${t('Logged in as {{name}}', { name: playerName })}
								</p>`
							: ''
					}
				</div>
			</div>

			<!-- attract: "press any key" floating over the opening animation -->
			<p
				class="title-press absolute inset-x-0 bottom-24 animate-pulse text-center text-[1.8rem]
					uppercase tracking-[0.35em] text-accent"
				style="display:none"
			>
				${pressLabel}
			</p>
		</div>`;
	}

	//phases (attract mode)=====================================================

	/** Show exactly the layers a phase needs. Visibility is driven imperatively so a re-render
	 *  (e.g. a language change) never clobbers the inline styles ani-lib is animating. */
	private setPhase(phase: 'logos' | 'animation' | 'wordmark'): void {
		this.phase = phase;
		const show = (sel: string, on: boolean) => {
			const el = this.querySelector<HTMLElement>(sel);
			if (el) el.style.display = on ? '' : 'none';
		};
		show('.title-logo', phase === 'logos');
		show('.title-anim', phase === 'animation');
		show('.title-wordmark', phase === 'wordmark');
		show('.title-press', phase === 'animation'); // floats over the animation only
	}

	private enterLogos(): void {
		this.setPhase('logos');
		const el = this.logoEl;
		if (!el) return this.enterAnimation();
		this.logoAni = ani.start(el).css({ opacity: 0 });
		for (const emoji of LOGO_EMOJIS) {
			this.logoAni
				.do((a) => {
					a.element.textContent = emoji;
				})
				.fadeIn(500)
				.delay(900)
				.fadeOut(500);
		}
		this.logoAni.do(() => this.enterAnimation());
	}

	/** A key/tap during the logos fast-forwards them (skip delays + run the fades fast). */
	private speedUpLogos(): void {
		if (this.phase !== 'logos' || !this.logoAni) return;
		this.logoAni.speed = 8;
		this.logoAni.skipDelay = true;
	}

	/** START / escape during the logos: skip the whole opening, straight to the logo view. */
	private skipIntro(): void {
		this.stopAnims();
		this.enterWordmark();
	}

	private enterAnimation(): void {
		this.setPhase('animation'); // reveal the layer first so it has a measurable size
		const box = this.boxEl;
		const stage = this.querySelector<HTMLElement>('.title-anim');
		if (!box || !stage) return this.enterWordmark();
		ani.stop(box);
		// Cross from the top-left corner to the bottom-right over 10s, staying fully on screen.
		const tx = Math.max(0, stage.clientWidth - box.offsetWidth);
		const ty = Math.max(0, stage.clientHeight - box.offsetHeight);
		ani.start(box)
			.css({ x: 0, y: 0 })
			.animate({ x: tx, y: ty }, { duration: 10000, easing: ani.time.linear })
			.do(() => this.enterWordmark());
	}

	private enterWordmark(): void {
		this.setPhase('wordmark');
		if (this.mode !== 'attract') return; // classic view is terminal
		// Left idle for a while, loop back into the attract animation (arcade attract mode).
		this.clearIdle();
		this.idleTimer = window.setTimeout(() => {
			if (!this.started && this.isConnected) this.enterAnimation();
		}, IDLE_LOOP_MS);
	}

	//input=====================================================================

	captureAllInput(ips: InputGroup): boolean {
		if (this.started) return true; // a tap already claimed the pad — don't reassign the seat

		if (this.mode === 'attract' && this.phase === 'logos') {
			if (this.anyStart(ips)) {
				this.skipIntro();
				return true;
			}
			if (this.anyConfirm(ips)) {
				this.speedUpLogos();
				return true;
			}
			return false; // ignore stray inputs during the opening
		}

		// animation / wordmark / classic — the fixed function: first press claims the seat + starts.
		const playerID = anyPlayerPress(ips);
		if (playerID !== -1) {
			ControlWrap.getInstance().mainControllerIndex = playerID;
			this.start();
			return true;
		}
		return false;
	}

	/** A "start"/skip press: the gamepad START button (→ escape) or the keyboard Escape key. */
	private anyStart(ips: InputGroup): boolean {
		if (PAUSE(ips.system)) return true;
		for (const k in ips.player) if (PAUSE(ips.player[k])) return true;
		return false;
	}

	/** Any confirm/"any key" press across the players. */
	private anyConfirm(ips: InputGroup): boolean {
		for (const k in ips.player) if (YES(ips.player[k])) return true;
		return false;
	}

	//lifecycle=================================================================

	private clearIdle(): void {
		if (this.idleTimer) {
			clearTimeout(this.idleTimer);
			this.idleTimer = 0;
		}
	}

	private stopAnims(): void {
		if (this.logoEl) ani.stop(this.logoEl);
		if (this.boxEl) ani.stop(this.boxEl);
		this.logoAni = undefined;
		this.clearIdle();
	}

	async suspend(): Promise<void> {
		this.stopAnims();
		await super.suspend();
	}

	async exitAni(): Promise<void> {
		this.stopAnims();
		await super.exitAni();
	}

	disconnectedCallback(): void {
		this.stopAnims();
		super.disconnectedCallback();
	}

	private start(): void {
		if (this.started) return; // a tap also reaches captureAllInput on the next frame
		this.started = true;
		this.stopAnims();
		audio.init();
		audio.playBgm('menu');
		nav.toMenu();
	}
}
register(TitleScreen);
