// game2's settings menu: one scrolling column, no tabs — there is only a handful of rows,
// and a tab bar over that few costs more navigation than it saves.
//
// It opens and closes through {@link AnimPanel}, so the transition also freezes input while
// it plays (see transitions.ts). It is torn down on close (suspendOnExit stays false) and
// built fresh on the next open: that costs nothing at this size, and it means the rows always
// re-read the current controller list rather than the one that existed at first open.
import { register, html } from 'domgameui';
import { ControlWrap, NO, type Input } from 'controlwrap';
import { AnimPanel } from './transitions';
import { canPlaceWindow, displayState, onDisplayChange, setVsync } from 'platform_env';
import { settings } from './settings';
import { applyVideo, applyFullscreen, resolutionOptions, refreshOptions, screenRefresh } from './video';
import { rememberMapping } from './input';
import { t, changeLanguage, getLanguage, LOCALES, LOCALE_NAMES, type Lang } from './i18n';
import './components';

// Every language is written in its own script ('English', '繁體中文'), so this list reads the
// same in every locale — which is what lets the row survive the switch it triggers (a
// DguSelector parses its options once, on connect, and the panel is not rebuilt afterwards).
const LANG_OPTIONS = LOCALES.map((l) => LOCALE_NAMES[l]).join(',');
const langFromName = (name: string): Lang => LOCALES.find((l) => LOCALE_NAMES[l] === name) ?? LOCALES[0];

export class SettingsPanel extends AnimPanel {
	static readonly tag = 'g2-settings';
	static suspendOnExit = false;

	// Right-click anywhere in the panel acts as cancel, so mouse users aren't stranded in a
	// modal whose documented close key is `cancel`. The top-right <dgu-mouse-close>
	// (mouse-only, hidden as soon as a key or pad is used) does the same on click.
	onContext = 'cancel' as const;

	/** selected controller (mixed index) for the remap rows */
	private selected = 0;

	/** Screen rows are built from the shell's display list; label → id, filled at render time. */
	private screenChoices: { label: string; id: number }[] = [];
	private unwatch: (() => void)[] = [];

	connectedCallback() {
		this.style.cssText =
			'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(92%,46rem);height:min(88%,38rem);' +
			'padding:1.75rem;border-radius:1rem;background:rgba(13,15,24,.97);color:#fff;border:1px solid rgba(255,255,255,.12);' +
			// overflow:hidden, not auto — the panel itself must never scroll, or the title would
			// scroll away with the rows. Scrolling belongs to the g2-scroll inside.
			'box-shadow:0 24px 80px rgba(0,0,0,.7);backdrop-filter:blur(8px);overflow:hidden';
		this.selected = ControlWrap.getInstance().getIndexs()[0] ?? 0;
		// The display rows show facts about the machine, not only stored choices: a monitor
		// plugged in, the window dragged to another screen, Alt+Enter. Re-render on both.
		this.unwatch.push(
			onDisplayChange(() => this.requestUpdate()),
			settings.watch(
				(s) => s.video.fullscreen,
				() => this.requestUpdate()
			)
		);
		super.connectedCallback();
	}

	disconnectedCallback() {
		for (const off of this.unwatch) off();
		this.unwatch = [];
		super.disconnectedCallback();
	}

	captureInput(ip: Input): boolean {
		if (NO(ip)) {
			void this.close();
			return true;
		}
		// Chain, don't stop: this is the last handler a press reaches, and the base's
		// direction handling is what re-seats the cursor when nothing is selected. Returning
		// false here would leave a panel with no selection unable to respond to anything.
		return super.captureInput(ip);
	}

	//handlers=====================================================

	private onLanguage = () => {
		const name = (this.querySelector('g2-select[name=lang]') as unknown as { value: string }).value;
		changeLanguage(langFromName(name)); // onLanguageChange re-renders this panel too
	};

	private onFullscreen = () => {
		const on = (this.querySelector('g2-check[name=fs]') as unknown as { value: boolean }).value;
		settings.set({ video: { fullscreen: on } });
		applyFullscreen(on);
	};

	private onResolution = () => {
		const res = (this.querySelector('g2-select[name=res]') as unknown as { value: string }).value;
		settings.set({ video: { resolution: res as never } });
		applyVideo(settings.get().video);
	};

	private onScreen = () => {
		const label = (this.querySelector('g2-select[name=screen]') as unknown as { value: string }).value;
		const id = this.screenChoices.find((c) => c.label === label)?.id ?? 0;
		if (!id) return;
		settings.set({ video: { displayId: id } });
		applyVideo(settings.get().video);
	};

	private onRefresh = () => {
		const v = (this.querySelector('g2-select[name=fps]') as unknown as { value: string }).value;
		settings.set({ video: { maxRefresh: Number(v.replace(/\D/g, '')) || 0 } });
		applyVideo(settings.get().video);
	};

	private onVsync = () => {
		// Goes to the shell, not the store: chromium reads the v-sync switch while it starts,
		// so the electron main process owns this one and it applies on the next launch.
		setVsync((this.querySelector('g2-check[name=vsync]') as unknown as { value: boolean }).value);
		this.requestUpdate();
	};

	private onSelectController = () => {
		const v = (this.querySelector('g2-select[name=ctrl]') as unknown as { value: string }).value;
		this.selected = Number(v.split('#')[1] ?? 0);
		this.requestUpdate();
	};

	/** A row finished listening and wrote the new binding — persist the whole mapping. */
	private onRebind = () => {
		rememberMapping(this.selected);
		// re-render: setMapping can move a key off whichever row used to own it
		this.requestUpdate();
	};

	private resetMapping = () => {
		ControlWrap.getInstance().resetDefault(this.selected);
		rememberMapping(this.selected);
		this.requestUpdate();
	};

	//render=======================================================

	render() {
		const s = settings.get();
		const cw = ControlWrap.getInstance();
		const idxs = cw.getIndexs();
		const ctrlOptions = idxs.map((i) => `${cw.getName(i)}#${i}`).join(',');
		const mappable = cw.getMappableKeys(this.selected);
		const mapping = cw.getAllMapping(this.selected) ?? {};

		// undefined on web/pwa — that is what keeps the native-only display rows out of the
		// browser build, where none of them could do anything.
		const nativeDisplay = displayState();
		// Show the monitor's real name whenever the OS gives one ("1. DELL U2720Q") and fall back
		// to a plain number only when it doesn't. The name is sanitised because it comes from the
		// OS: a comma would split the option list, and a very long name would break the row.
		this.screenChoices = (nativeDisplay?.displays ?? []).map((d, i) => {
			const name = d.label.replace(/\s*,\s*/g, ' ').slice(0, 28).trim();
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
		const fpsOptions = refreshOptions().map((hz) => `${hz} Hz`);
		// 0 = "the screen's own rate"; a stored cap the current screen can't reach falls back to it.
		const wantedFps = `${s.video.maxRefresh || screenRefresh()} Hz`;
		const currentFps = fpsOptions.includes(wantedFps) ? wantedFps : (fpsOptions.at(-1) ?? '');

		return html`<dgu-mouse-close
				title=${t('Close')}
				style="position:absolute;top:.5rem;right:.7rem;z-index:10;width:2rem;height:2rem;display:flex;align-items:center;justify-content:center;border-radius:.5rem;font-size:1.2rem;line-height:1;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18)"
				>✕</dgu-mouse-close
			>
			<!-- The flex column lives on this wrapper, not on the host: DguElement.show()
			     writes display:block on the host every time the panel is shown, which would
			     wipe a display:flex set in connectedCallback. -->
			<div style="display:flex;flex-direction:column;gap:1rem;height:100%">
				<h2 class="text-[1.6rem] font-black tracking-[0.12em] uppercase" style="flex:0 0 auto">
					${t('Settings')}
				</h2>
				<!-- min-height:0 is required: a flex item's default min-height:auto would let the
				     list grow past the panel instead of handing the overflow to the scroller. -->
				<div style="flex:1 1 0;min-height:0">
					<g2-scroll>
						<g2-select
							name="lang"
							label=${t('Language')}
							options=${LANG_OPTIONS}
							value=${LOCALE_NAMES[getLanguage()]}
							@callback=${this.onLanguage}
						></g2-select>
						<g2-check
							name="fs"
							label=${t('Fullscreen')}
							.value=${s.video.fullscreen}
							@callback=${this.onFullscreen}
						></g2-check>
						${
							// Display rows need a real window behind them, so they exist under the
							// electron/steam shells only — a browser tab can neither pick a monitor
							// nor tell the GPU how to pace frames.
							nativeDisplay
								? html`<div class="mt-2 border-t border-white/20 pt-2 opacity-90">${t('Display')}</div>
										<g2-select
											name="res"
											label=${t('Resolution')}
											options=${resolutionOptions().join(',')}
											value=${s.video.resolution}
											@callback=${this.onResolution}
										></g2-select>
										<g2-check
											name="vsync"
											label=${t('V-Sync')}
											.value=${nativeDisplay.vsyncPending}
											@callback=${this.onVsync}
										></g2-check>
										${nativeDisplay.vsync !== nativeDisplay.vsyncPending
											? html`<div class="px-1 text-sm text-amber-300/90">
													${t('Restart the game to apply the V-Sync change.')}
												</div>`
											: ''}
										${canPickScreen
											? html`<g2-select
													name="screen"
													label=${t('Screen')}
													options=${this.screenChoices.map((c) => c.label).join(',')}
													value=${currentScreenLabel}
													@callback=${this.onScreen}
												></g2-select>`
											: ''}
										${fpsOptions.length
											? html`<g2-select
													name="fps"
													label=${t('Max refresh')}
													options=${fpsOptions.join(',')}
													value=${currentFps}
													@callback=${this.onRefresh}
												></g2-select>`
											: ''}`
								: ''
						}

						<div class="mt-2 border-t border-white/20 pt-2 opacity-90">${t('Controls')}</div>
						<g2-select
							name="ctrl"
							label=${t('Controller')}
							options=${ctrlOptions}
							@callback=${this.onSelectController}
						></g2-select>
						${mappable.buttons.map(
							(b) =>
								html`<g2-keybtn
									.controllerIndex=${this.selected}
									button-name=${b}
									key-name=${String(mapping[b] ?? '')}
									@callback=${this.onRebind}
								></g2-keybtn>`
						)}
						<g2-btn name="reset" @callback=${this.resetMapping}>${t('Reset to default')}</g2-btn>
					</g2-scroll>
				</div>
			</div>`;
	}
}
register(SettingsPanel);
