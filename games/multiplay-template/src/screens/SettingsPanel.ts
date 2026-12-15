import { register, html } from 'domgameui';
import { ControlWrap, ControllerId, type Input } from 'controlwrap';
import { NO } from 'controlwrap';
import { isMobileDevice, canPlaceWindow, displayState, onDisplayChange, setVsync } from 'platform_env';
import { settings } from '../store/settings';
import { audio, type BgmName } from '../audio/AudioBus';
import {
	applyVideo,
	aspectOptions,
	chosenAspect,
	fullscreenSize,
	minSizePercent,
	refreshOptions,
	screenRefresh,
	sizeAtCurrentPercent,
} from '../video';
import { ASPECT_KEYS, CUSTOM_ASPECT, PERCENT_STEP, type AspectChoice } from 'platform_env';
import { keyboardEverUsed, onKeyboardEverUsed } from '../input';
import { CPU_LEVEL_MIN, CPU_LEVEL_MAX, DEFAULT_CPU_LEVEL } from '../game/ai';
import { nav } from '../app';
import { AnimPanel } from './transitions';
import { KeyboardPanel } from './KeyboardPanel';
import { GamepadPanel } from './GamepadPanel';
import { VirtualPadEditor } from './VirtualPadEditor';
import { t, t2, changeLanguage, getLanguage, LOCALES, LOCALE_NAMES, type Lang } from '../i18n';
import '../components';

// Every language is written in its own script ('English', '繁體中文'), so this list is the
// same in every locale — which is what lets the panel stay mounted across a switch (a
// DguSelector parses its options once, on connect).
const LANG_OPTIONS = LOCALES.map((l) => LOCALE_NAMES[l]).join(',');
// Plain numbers, like the rule levels on the rules screen — 1..5, no names to translate.
const CPU_LEVEL_OPTIONS = Array.from({ length: CPU_LEVEL_MAX - CPU_LEVEL_MIN + 1 }, (_, i) =>
	String(CPU_LEVEL_MIN + i)
).join(',');
const langFromName = (name: string): Lang => LOCALES.find((l) => LOCALE_NAMES[l] === name) ?? LOCALES[0];

// The aspect row's labels are deliberately **not** translated — for the same reason LANG_OPTIONS
// above isn't. Four of them are ratio tokens that read the same everywhere, and the fifth has to
// keep them company: a DguSelector re-parses `options` when the attribute changes and drops a
// value that is no longer on the list, so a list that changed with the language would reset the
// row (and, through its callback, resize the window) every time the player switched locale.
const aspectLabel = (a: AspectChoice): string => (a === CUSTOM_ASPECT ? 'Custom' : a);
const aspectFromLabel = (s: string): AspectChoice =>
	(ASPECT_KEYS as readonly string[]).includes(s) ? (s as AspectChoice) : CUSTOM_ASPECT;

// Template infra screen (a fork keeps it, tweaks the fields).
export class SettingsPanel extends AnimPanel {
	static readonly tag = 'app-settings';
	static suspendOnExit = true;
	returnBgm: BgmName = 'menu';

	// Right-click anywhere in the panel (and the gamepad `info` button) acts as cancel, so
	// mouse users aren't stranded in a modal whose documented close key is `cancel`. The
	// visible top-right <dgu-mouse-close> (mouse-only) does the same on click.
	onContext = 'cancel' as const;
	contextByInfo = true;

	/** Screen rows are built from the shell's display list; label → id, filled at render time. */
	private screenChoices: { label: string; id: number }[] = [];
	private unwatch: (() => void)[] = [];

	connectedCallback() {
		this.style.cssText =
			'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(92%,62rem);height:min(90%,46rem);' +
			'padding:1.75rem;border-radius:1rem;background:rgba(13,15,24,.97);color:#fff;border:1px solid rgba(255,255,255,.12);' +
			// overflow:hidden, not auto — the panel itself must never scroll, or the tab bar would
			// scroll away with it. Scrolling belongs to the app-scroll inside the active tab.
			'box-shadow:0 24px 80px rgba(0,0,0,.7);backdrop-filter:blur(8px);overflow:hidden';
		// The Video tab shows facts about the machine, not just stored choices: a monitor
		// plugged in, the window dragged to another screen, Alt+Enter — all of them land here
		// while the panel is open (it is kept mounted, suspendOnExit), so it re-renders on both.
		this.unwatch.push(
			onDisplayChange(() => this.requestUpdate()),
			settings.watch(
				(s) => s.video.fullscreen,
				() => this.requestUpdate()
			),
			// A keyboard plugged into a tablet mid-session brings the keyboard rows back (see
			// the Controls tab) — including while this panel is the thing on screen.
			onKeyboardEverUsed(() => this.requestUpdate())
		);
		super.connectedCallback();
	}

	disconnectedCallback() {
		for (const off of this.unwatch) off();
		this.unwatch = [];
		super.disconnectedCallback();
	}

	async enterAni() {
		audio.playBgm('settings');
		await super.enterAni();
	}

	captureInput(ip: Input): boolean {
		if (this.handleContextInput(ip)) return true; // gamepad `info` → onContext (cancel)
		if (NO(ip)) {
			this.close().then(() => audio.playBgm(this.returnBgm));
			return true;
		}
		return false;
	}

	//handlers=====================================================

	private onLanguage = () => {
		const name = (this.querySelector('app-select[name=lang]') as unknown as { value: string }).value;
		changeLanguage(langFromName(name)); // onLanguageChange re-renders this panel too
	};
	private onIntro = () => {
		const on = (this.querySelector('app-check[name=intro]') as unknown as { value: boolean }).value;
		settings.set({ intro: on ? 'attract' : 'classic' });
	};
	private onCpuLevel = () => {
		const v = (this.querySelector('app-radio[name=cpuLevel]') as unknown as { value: string }).value;
		settings.set({ gameplay: { cpuLevel: parseInt(v, 10) || DEFAULT_CPU_LEVEL } });
	};
	private onVideo = () => {
		const fs = (this.querySelector('app-check[name=fs]') as unknown as { value: boolean }).value;
		settings.set({ video: { fullscreen: fs } });
		applyVideo(settings.get().video);
	};
	/**
	 * The size is the **window's**. Fullscreen has no window size to choose — the screen decides
	 * it — so touching that row leaves fullscreen and the number applies to the window that comes
	 * back, rather than being stored against a state it cannot describe.
	 *
	 * The shape row does not do this: a shape still shows fullscreen, as the letterbox around what
	 * is drawn, so changing it there is a real change and not a request to go windowed.
	 */
	private onSizePercent = () => {
		if (settings.get().video.fullscreen) settings.set({ video: { fullscreen: false } });
		this.onSize();
	};
	// Size and shape are one setting in two rows: a percentage is meaningless without the shape it
	// is a percentage *of*, and the smallest percentage on offer changes with the shape (a 4:3
	// window needs more of a wide screen's height than a 21:9 one does). So both rows land here,
	// the pair is read together, and the number is re-clamped before anything is applied.
	private onSize = () => {
		// Either row may be absent — the size one where the screen holds a single window size (see
		// `canPickSize` in render), the shape one never, but both are read the same defensive way.
		// The stored percentage stands in for a missing slider, and the clamp below re-floors it
		// against whatever the *new* shape allows.
		const size = this.querySelector('app-range[name=size]') as unknown as { value: number } | null;
		const aspectRow = this.querySelector('app-select[name=aspect]') as unknown as { value: string } | null;
		const aspect = aspectRow ? aspectFromLabel(aspectRow.value) : chosenAspect();
		const pct = size ? Math.round(size.value) : settings.get().video.sizePercent;
		settings.set({ video: { aspect } });
		settings.set({ video: { sizePercent: Math.max(minSizePercent(), pct) } });
		applyVideo(settings.get().video);
		this.requestUpdate(); // the rows show the pixel size this works out to
	};
	private onScreen = () => {
		const label = (this.querySelector('app-select[name=screen]') as unknown as { value: string }).value;
		const id = this.screenChoices.find((c) => c.label === label)?.id ?? 0;
		if (!id) return;
		settings.set({ video: { displayId: id } });
		applyVideo(settings.get().video);
	};
	private onRefresh = () => {
		const v = (this.querySelector('app-select[name=fps]') as unknown as { value: string }).value;
		settings.set({ video: { maxRefresh: Number(v.replace(/\D/g, '')) || 0 } });
		applyVideo(settings.get().video);
	};
	private onVsync = () => {
		// Goes to the shell, not the store: chromium reads the v-sync switch while it starts,
		// so the electron main process owns this one and it applies on the next launch.
		setVsync((this.querySelector('app-check[name=vsync]') as unknown as { value: boolean }).value);
		this.requestUpdate();
	};
	private onAudio = () => {
		const bgm = Number((this.querySelector('app-range[name=bgm]') as unknown as { value: number }).value);
		const se = Number((this.querySelector('app-range[name=se]') as unknown as { value: number }).value);
		settings.set({ audio: { bgm, se } });
		audio.setBgmVolume(bgm);
		audio.setSeVolume(se);
	};
	// The mapping rows themselves live one level down: the tab asks which kind of device you
	// mean, the sub-modal edits it. They are two panels because the two questions are not the
	// same one — a keyboard is seats sharing a board, a pad is one of several devices.
	private openKeyboard = () => void KeyboardPanel.open();
	private openGamepad = () => void GamepadPanel.open();
	private openPadEditor = () => void VirtualPadEditor.open();
	private onVPad = () => {
		const enabled = (this.querySelector('app-check[name=vpEnabled]') as unknown as { value: boolean }).value;
		const opacity = Number((this.querySelector('app-range[name=vpOpacity]') as unknown as { value: number }).value);
		const scale = Number((this.querySelector('app-range[name=vpScale]') as unknown as { value: number }).value);
		settings.set({ virtualPad: { enabled, opacity, scale } });
	};

	//render=======================================================

	render() {
		const s = settings.get();
		// The on-screen pad is a phone/tablet feature, not a "has a touchscreen" one: a touch
		// laptop has a keyboard, and would be offered a pad it will never use.
		const onPad = isMobileDevice();
		const hasGamepad = ControlWrap.getInstance()
			.getIndexs()
			.some((i) => ControllerId.isGamepad(i));
		// Keys to remap are worth offering when there is a keyboard to press them on. A phone or
		// tablet has none — until one is paired and used, and a single press is proof enough
		// (keyboardEverUsed); from then on the rows are back for the rest of the run.
		const showKeyboard = !onPad || keyboardEverUsed();

		// undefined on web/pwa — that is what makes the native-only Video rows disappear there.
		const nativeDisplay = displayState();
		// Show the monitor's real name whenever the OS gives one ("1. DELL U2720Q") and fall back
		// to a plain number only when it doesn't. The name is sanitised because it comes from the
		// OS: a comma would split the option list, and a very long name would break the row.
		this.screenChoices = (nativeDisplay?.displays ?? []).map((d, i) => {
			const name = d.label
				.replace(/\s*,\s*/g, ' ')
				.slice(0, 28)
				.trim();
			return { id: d.id, label: name ? `${i + 1}. ${name}` : t('Display {{n}}', { n: i + 1 }) };
		});
		const currentScreenLabel =
			this.screenChoices.find((c) => c.id === nativeDisplay?.currentDisplayId)?.label ??
			this.screenChoices[0]?.label ??
			'';
		// Worth a row only when there is somewhere to move *to* and the window may actually be
		// moved: under Wayland an app cannot place its own window, so the shell says so and the
		// row goes away rather than sitting there doing nothing when picked.
		const canPickScreen = this.screenChoices.length > 1 && canPlaceWindow();
		// A screen with room for exactly one window of this shape (a 1080p panel at 135% scaling is
		// 1422x800 logical — the minimum window and no more) has nothing to slide between: the row
		// would be a control whose ends are the same value, which reads as a slider jammed at zero.
		// The size line below still says what the window is, so nothing is hidden, only the pretence.
		const canPickSize = minSizePercent() < 100;
		// The percentage on its own says nothing about how sharp the game will be, so the pixels it
		// works out to are printed under the row — and *which* size that is depends on where the
		// pixels go: the window while windowed, and while fullscreen the render size, which the
		// shape decides on its own (the percentage is the window's; see video.ts).
		const px = s.video.fullscreen ? fullscreenSize() : sizeAtCurrentPercent();
		const sizeText = px
			? s.video.fullscreen
				? t('Renders at {{w}}×{{h}}', { w: px[0], h: px[1] })
				: t('Window {{w}}×{{h}}', { w: px[0], h: px[1] })
			: '';
		const fpsOptions = refreshOptions().map((hz) => `${hz} Hz`);
		// 0 = "the screen's own rate"; a stored cap the current screen can't reach falls back to it.
		const wantedFps = `${s.video.maxRefresh || screenRefresh()} Hz`;
		const currentFps = fpsOptions.includes(wantedFps) ? wantedFps : (fpsOptions.at(-1) ?? '');

		// app-tabs and app-scroll size themselves (see their connectedCallback); the tab
		// wrapper in between is plain markup, so it carries the height:100% link by hand —
		// without it the scroll viewport has no definite height and never scrolls.
		return html`<dgu-mouse-close
				title=${t('Close')}
				style="position:absolute;top:.5rem;right:.7rem;z-index:10;width:2rem;height:2rem;display:flex;align-items:center;justify-content:center;border-radius:.5rem;font-size:1.2rem;line-height:1;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18)"
				>✕</dgu-mouse-close
			>
			<app-tabs>
				<div title=${t('General')} style="height:100%">
					<app-scroll>
						<app-select
							name="lang"
							label=${t('Language')}
							help=${t2('Language of every text in the game. Applies immediately.')}
							options=${LANG_OPTIONS}
							value=${LOCALE_NAMES[getLanguage()]}
							@callback=${this.onLanguage}
						></app-select>
						<app-check
							name="intro"
							label=${t('Cinematic opening')}
							help=${t2('Play the attract movie before the title screen.')}
							.value=${s.intro === 'attract'}
							@callback=${this.onIntro}
						></app-check>
						<app-radio
							name="cpuLevel"
							label=${t('CPU difficulty')}
							help=${t2('How well computer-controlled paddles play. 1 misreads the ball badly and reacts late; 5 reads it almost perfectly. Applies to the next rally.')}
							options=${CPU_LEVEL_OPTIONS}
							value=${String(s.gameplay.cpuLevel)}
							@callback=${this.onCpuLevel}
						></app-radio>
					</app-scroll>
				</div>

				<div title=${t('Video')} style="height:100%">
					<app-scroll>
						${
							// Both rows need a window to be about. On web there is none: the page is
							// whatever size the player made it and the game simply renders at that, so
							// a row offering to change it would be a row that does nothing.
							nativeDisplay
								? html`${
											canPickSize
												? html`<app-range
														name="size"
														label=${t('Display size')}
														help=${t2('How big the game window is — 100% is as much of the screen as its shape allows. Fullscreen has no size to choose, so changing this leaves it.')}
														min=${String(minSizePercent())}
														max="100"
														each=${String(PERCENT_STEP)}
														value=${String(Math.max(minSizePercent(), s.video.sizePercent))}
														@callback=${this.onSizePercent}
													></app-range>`
												: ''
										}
										<div class="px-1 text-sm text-white/50">${sizeText}</div>
										<app-select
											name="aspect"
											label=${t('Aspect ratio')}
											help=${t2('The shape of the game window. Drag the window itself and it snaps to the nearest of these.')}
											options=${aspectOptions().map(aspectLabel).join(',')}
											value=${aspectLabel(chosenAspect())}
											@callback=${this.onSize}
										></app-select>
										${
											canPickScreen
												? html`<app-select
														name="screen"
														label=${t('Screen')}
														help=${t2('Which monitor the game window opens on.')}
														options=${this.screenChoices.map((c) => c.label).join(',')}
														value=${currentScreenLabel}
														@callback=${this.onScreen}
													></app-select>`
												: ''
										}`
								: ''
						}
						<app-check
							name="fs"
							label=${t('Fullscreen')}
							help=${nativeDisplay ? t2('Fill the whole screen. Alt+Enter does the same.') : t2('Fill the whole screen.')}
							.value=${s.video.fullscreen}
							@callback=${this.onVideo}
						></app-check>
						${
							// Everything below needs a real window behind it, so it exists under the
							// electron/steam shells only — a browser tab can neither pick a monitor nor
							// tell the GPU how to pace frames.
							nativeDisplay
								? html`<app-check
											name="vsync"
											label=${t('V-Sync')}
											help=${t2('Match the screen refresh rate to avoid tearing. Applies after a restart.')}
											.value=${nativeDisplay.vsyncPending}
											@callback=${this.onVsync}
										></app-check>
										${
											nativeDisplay.vsync !== nativeDisplay.vsyncPending
												? html`<div class="px-1 text-sm text-amber-300/90">
														${t('Restart the game to apply the V-Sync change.')}
													</div>`
												: ''
										}
										${
											fpsOptions.length
												? html`<app-select
														name="fps"
														label=${t('Max refresh')}
														help=${t2("Frame rate cap. The top choice is this screen's own refresh rate.")}
														options=${fpsOptions.join(',')}
														value=${currentFps}
														@callback=${this.onRefresh}
													></app-select>`
												: ''
										}`
								: ''
						}
					</app-scroll>
				</div>

				<div title=${t('Audio')} style="height:100%">
					<app-scroll>
						<app-range
							name="bgm"
							label=${t('Music')}
							help=${t2('Volume of the background music.')}
							min="0"
							max="100"
							each="5"
							value=${String(s.audio.bgm)}
							@callback=${this.onAudio}
						></app-range>
						<app-range
							name="se"
							label=${t('Sound FX')}
							help=${t2('Volume of menu clicks, hits and scores.')}
							min="0"
							max="100"
							each="5"
							value=${String(s.audio.se)}
							@callback=${this.onAudio}
						></app-range>
					</app-scroll>
				</div>

				<div title=${t('Controls')} style="height:100%">
					<app-scroll>
						${
							/* Pick the device family first — the mapping rows (and the seat count, which
					     only the keyboard has) open in their own modal. */ ''
						}
						${
							showKeyboard
								? html`<app-btn
										name="cfgKeyboard"
										help=${t2('Remap the keys, and set how many players share the keyboard.')}
										@callback=${this.openKeyboard}
										>${t('Keyboard')}</app-btn
									>`
								: ''
						}
						${
							/* Nothing to remap with no pad plugged in — the row says why rather than
					     opening an empty modal. It unlocks the moment one is connected. */ ''
						}
						<app-btn
							name="cfgGamepad"
							?lock=${!hasGamepad}
							help=${t2('Remap the buttons of a connected controller.')}
							lockhelp=${t2('Connect a controller first.')}
							@callback=${this.openGamepad}
							>${t('Gamepad')}</app-btn
						>

						${
							onPad
								? html`<div class="mt-2 border-t border-white/20 pt-2 opacity-90">
											${t('Virtual gamepad')}
										</div>
										<app-check
											name="vpEnabled"
											label=${t('Enabled')}
											help=${t2('Draw the on-screen pad during play on a touch device.')}
											.value=${s.virtualPad.enabled}
											@callback=${this.onVPad}
										></app-check>
										<app-btn
											name="vpEdit"
											help=${t2('Arrange the on-screen buttons where your thumbs reach.')}
											@callback=${this.openPadEditor}
											>${t('Edit pad layout')}</app-btn
										>
										<app-range
											name="vpOpacity"
											label=${t('Opacity')}
											help=${t2('How solid the on-screen pad looks.')}
											min="10"
											max="100"
											each="5"
											value=${String(s.virtualPad.opacity)}
											@callback=${this.onVPad}
										></app-range>
										<app-range
											name="vpScale"
											label=${t('Scale')}
											help=${t2('Size of the on-screen pad.')}
											min="50"
											max="150"
											each="5"
											value=${String(s.virtualPad.scale)}
											@callback=${this.onVPad}
										></app-range>`
								: ''
						}
					</app-scroll>
				</div>
			</app-tabs>`;
	}
}
register(SettingsPanel);
