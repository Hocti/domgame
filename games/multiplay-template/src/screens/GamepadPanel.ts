// Remapping for gamepads, as a sub-modal over the settings panel.
//
// Two views, one panel:
//
//  1. the picker — every connected pad, by name, numbered 1..4. Those numbers are the
//     panel's own: controlwrap's mixed index (100..103) is plumbing, and the browser's
//     gamepad index is neither stable nor meaningful to a player.
//
//     You choose by *pressing confirm on the pad you mean*, not by moving a cursor onto its
//     row. On a couch with three identical pads, a list of three identical names cannot be
//     told apart any other way — and the press proves the pad is the one in your hands.
//
//     Confirm and only confirm, because the way *out* has to belong to the pad too: start
//     closes the panel and cancel goes back, so a player holding nothing but a controller is
//     never trapped in here. (An earlier version took any button as the pick, which meant
//     exactly that trap — every button, including the ones you would leave with, opened a pad.)
//
//  2. the detail — that pad's mapping rows, plus Reset and Profiles.
//
// Cancel steps back one view (detail → picker → closed) by Escape, Backspace, the pad's cancel
// button, or a right-click; start closes the panel outright from either view.
import { register, html, UIMaster } from 'domgameui';
import { ControlWrap, ControllerId, GamepadMaster, GAMEPAD_INDEX_OFFSET, NO, PAUSE, type Input } from 'controlwrap';
import { AnimPanel } from './transitions';
import { currentProfileName, forgetMapping } from '../input';
import { actionLabel } from './actionLabels';
import { ProfilePanel } from './ProfilePanel';
import { t, t2 } from '../i18n';
import '../components';

/**
 * What counts as "press it" while picking: the pad's confirm, whichever physical button that
 * is on this pad (controlwrap resolves it per device, so a Nintendo pad's swapped A/B is
 * already handled). Passing an empty list would mean "any button", which controlwrap reads as
 * "resolve on the first frame that carries a button record at all" — i.e. pad 1, before anyone
 * has touched anything.
 */
const PICK_BUTTONS = ['confirm'];

export class GamepadPanel extends AnimPanel {
	static readonly tag = 'app-gamepad-config';
	static suspendOnExit = false; // rebuilt per open, so it always reflects what is plugged in

	// Right-click / the gamepad `info` button act as cancel, same as the settings panel above it.
	onContext = 'cancel' as const;
	contextByInfo = true;

	/** The pad being edited (mixed index), or -1 while the picker is up. */
	private editing = -1;
	/** True while a press on any pad would choose it. */
	private picking = false;
	/** Opened on one named pad (see {@link open}) — there is no picker to step back to. */
	private pinned = false;
	/**
	 * True when the panel chose the pad itself because it was the only one plugged in
	 * (see {@link autoPick}). Unlike {@link pinned} this is provisional: plug in a second pad
	 * and there is suddenly a question worth asking, so cancel goes back to the picker again.
	 */
	private autoPicked = false;

	/**
	 * Open the panel over whatever is on screen.
	 *
	 * Pass a controller index to skip the picker and edit that pad directly. The picker exists
	 * to answer "which of these identical pads is in your hands"; when the caller already knows
	 * — the pause menu, where the pad that pressed start is the pad asking — the question is
	 * already answered and asking it again would only make the player prove it twice.
	 */
	static open(index = -1): Promise<void> {
		const panel = document.createElement(GamepadPanel.tag) as GamepadPanel;
		if (index >= 0) {
			panel.editing = index;
			panel.pinned = true;
		}
		return UIMaster.instance.showPanel(panel as never);
	}

	connectedCallback() {
		this.style.cssText =
			'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(88%,52rem);height:min(84%,42rem);' +
			'padding:1.75rem;border-radius:1rem;background:rgba(10,12,20,.98);color:#fff;border:1px solid rgba(255,255,255,.16);' +
			// overflow:hidden, not auto — the title must not scroll away with the rows; the
			// app-scroll inside owns the scrolling.
			'box-shadow:0 24px 80px rgba(0,0,0,.75);backdrop-filter:blur(8px);overflow:hidden';
		const pads = GamepadMaster.getInstance();
		pads.addListener('add', this.onPadChange);
		pads.addListener('remove', this.onPadChange);
		super.connectedCallback();
		this.autoPick();
		this.listenForPick();
	}

	disconnectedCallback() {
		const pads = GamepadMaster.getInstance();
		pads.removeListener('add', this.onPadChange);
		pads.removeListener('remove', this.onPadChange);
		if (this.picking) pads.cancelListen('panel closed');
		this.picking = false;
		super.disconnectedCallback();
	}

	/**
	 * The picker holds no selectable rows — the pad is chosen by pressing confirm *on it*, not by
	 * moving a cursor — so nothing underneath declares anything and this is the only voice on the
	 * screen. Escape is worth naming for the reason `captureInput` gives below: it is the one way
	 * out that works from anywhere in the panel.
	 */
	getHints() {
		if (this.editing >= 0) return [{ action: 'escape' as const, label: t2('Close') }];
		return [
			{ action: 'confirm' as const, label: t2('Set up a gamepad'), show: false },
			{ action: 'cancel' as const, label: t2('Back') },
			{ action: 'escape' as const, label: t2('Close') },
		];
	}

	captureInput(ip: Input): boolean {
		if (this.handleContextInput(ip)) return true;
		// Start closes the whole panel from anywhere in it — the one way out that is the same
		// wherever you are, and the one a player holding only a pad can always reach.
		if (PAUSE(ip)) {
			void this.close();
			return true;
		}
		if (NO(ip)) {
			// Pinned to one pad, there is no list behind this view — cancel leaves outright. The
			// same goes for a pad this panel picked itself while it was the only one: stepping
			// "back" to a one-row list nobody asked for would be inventing a view to escape from.
			if (this.editing >= 0 && this.canGoBack()) this.backToPicker();
			else void this.close();
			return true;
		}
		// The picker has nothing to select, and the confirm that picks a pad is answered by the
		// listen rather than here — so swallow the rest instead of letting it walk the UI
		// underneath. The detail view is an ordinary list and behaves like one.
		if (this.editing < 0) return true;
		return super.captureInput(ip);
	}

	//devices======================================================

	/**
	 * Connected gamepads. The on-screen pad is deliberately NOT one of them: it has no buttons
	 * to rebind — it is a *layout*, edited in its own editor.
	 */
	private devices(): number[] {
		return ControlWrap.getInstance()
			.getIndexs()
			.filter((i) => ControllerId.isGamepad(i));
	}

	/** What to call the pad at `index`: its own name, or a plain number if it reports none. */
	private padName(index: number, seat: number): string {
		return ControlWrap.getInstance().getName(index) || t('Gamepad {{n}}', { n: seat });
	}

	private onPadChange = () => {
		// The pad being edited can be yanked out mid-edit; fall back to the picker rather than
		// leave rows pointed at something that is gone — or close, when the pad that is gone is
		// the only one this panel was opened for.
		if (this.editing >= 0 && !this.devices().includes(this.editing)) {
			if (this.pinned) void this.close();
			else this.backToPicker();
		} else {
			// Plugging the first pad in while the "nothing is connected" message is up answers
			// the picker's question by itself, exactly as opening with one pad does.
			this.autoPick();
			this.requestUpdate();
			this.listenForPick(); // unplugging cancels controlwrap's listen — arm it again
		}
	};

	//picking======================================================

	/**
	 * With exactly one pad connected, go straight to its rows.
	 *
	 * The picker asks "which of these is in your hands", and with one pad there is nothing to
	 * ask: the list can only show that pad, and pressing confirm on it can only choose it. The
	 * question was never about the *list* — it is about telling identical pads apart — so with
	 * one pad the whole view is a keypress standing between the player and the thing they came
	 * for. (Which is the common case: most people have one controller.)
	 */
	private autoPick(): void {
		if (this.editing >= 0) return;
		const pads = this.devices();
		if (pads.length !== 1) return;
		this.editing = pads[0];
		this.autoPicked = true;
		// A listen may already be armed from a previous render — it would resolve on the next
		// press and re-pick the pad we are now editing, so hand it back before it can.
		if (this.picking) {
			this.picking = false;
			GamepadMaster.getInstance().cancelListen('only one gamepad');
		}
	}

	/**
	 * Whether cancel has a picker to step back to: only when the player has more than one pad
	 * to choose between, and the caller did not name the pad itself.
	 */
	private canGoBack(): boolean {
		if (this.pinned) return false;
		return !this.autoPicked || this.devices().length > 1;
	}

	/** Wait for a button press on any connected pad, and edit that one. */
	private listenForPick(): void {
		if (this.picking || this.editing >= 0 || !this.isConnected || !this.devices().length) return;
		this.picking = true;
		GamepadMaster.getInstance()
			.listenControllerIndexFromKeys(PICK_BUTTONS)
			.then(
				(local) => {
					this.picking = false;
					if (!this.isConnected) return;
					this.editing = GAMEPAD_INDEX_OFFSET + local;
					this.requestUpdate();
				},
				() => {
					// cancelled — by an unplug, or by another part of the app asking to listen.
					this.picking = false;
					this.listenForPick();
				}
			);
	}

	private backToPicker(): void {
		this.editing = -1;
		this.autoPicked = false; // whatever comes next is the player's own choice from the list
		// Unplugging one of two pads lands here with a single pad left, which is the case the
		// picker has nothing to say about — so it is skipped again rather than shown once.
		this.autoPick();
		this.requestUpdate();
		this.listenForPick();
	}

	//handlers=====================================================

	private resetMapping = () => {
		ControlWrap.getInstance().resetDefault(this.editing);
		forgetMapping(this.editing); // …and stay reset on the next launch, not just this one
		this.requestUpdate();
	};

	// A rebind changes the mapping this panel renders *from*, so the rows have to be re-bound to
	// it. Without this the rows kept whatever they last drew and drifted from the real mapping —
	// and because a `key-name` that never changed is one lit-html then declines to rewrite, the
	// drift was permanent: "Reset to default" reset the mapping and the panel went on showing the
	// buttons the player had just replaced. (See DguKeyListenButton — the binding is the truth.)
	private onRebound = () => this.requestUpdate();

	private openProfiles = () => {
		const seat = this.devices().indexOf(this.editing) + 1;
		void ProfilePanel.open(this.editing, this.padName(this.editing, seat)).then(() => this.requestUpdate());
	};

	//render=======================================================

	render() {
		return html`${this.closeButton()}
			<div style="display:flex;flex-direction:column;gap:1rem;height:100%">
				${this.editing >= 0 ? this.renderDetail() : this.renderPicker()}
			</div>`;
	}

	private renderPicker() {
		const idxs = this.devices();
		return html`<h2 class="text-[1.4rem] font-black tracking-[0.12em] uppercase" style="flex:0 0 auto">
				${t('Gamepad')}
			</h2>
			${
				idxs.length
					? html`<!-- min-height:0: without it the list grows past the panel instead of scrolling. -->
							<div style="flex:1 1 0;min-height:0;overflow-y:auto">
								${idxs.map((index, i) => {
									const profile = currentProfileName(index);
									return html`<div
										class="mb-2 flex items-center gap-4 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5"
									>
										<span
											class="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-accent/20 font-black text-accent"
											>${i + 1}</span
										>
										<span class="min-w-0 flex-1 truncate">${this.padName(index, i + 1)}</span>
										${profile ? html`<span class="shrink-0 text-sm opacity-60">${profile}</span>` : ''}
									</div>`;
								})}
							</div>
							${
								/* "Start, Esc or right-click to go back" used to be spelled out under
								   this list. Both of those are ordinary hints now (see getHints), so
								   they are drawn as the player's real buttons and can be clicked.
								   What stays is the one instruction the bar cannot give: the pad to
								   press is not the one driving this menu, it is the one being set up. */ ''
							}
							<p class="text-center opacity-80" style="flex:0 0 auto">
								${t('Press confirm on the gamepad you want to set up.')}
							</p>`
					: html`<p class="opacity-80">${t('No gamepad is connected.')}</p>`
			}`;
	}

	private renderDetail() {
		const cw = ControlWrap.getInstance();
		const seat = this.devices().indexOf(this.editing) + 1;
		const mappable = cw.getMappableKeys(this.editing);
		const mapping = cw.getAllMapping(this.editing) ?? {};
		const profile = currentProfileName(this.editing);

		return html`<div style="flex:0 0 auto">
				<h2 class="text-[1.4rem] font-black tracking-[0.12em] uppercase">
					${seat}. ${this.padName(this.editing, seat)}
				</h2>
				${profile ? html`<div class="opacity-70">${t('Profile: {{name}}', { name: profile })}</div>` : ''}
			</div>
			<div style="flex:1 1 0;min-height:0">
				<app-scroll>
					${mappable.buttons.map(
						(b) =>
							html`<app-keybtn
								.controllerIndex=${this.editing}
								label=${actionLabel(b)}
								button-name=${b}
								key-name=${String(mapping[b] ?? '')}
								help=${t2('Confirm, then press the key or button to use for this action.')}
								@callback=${this.onRebound}
							></app-keybtn>`
					)}
					<app-btn help=${t2("Restore this controller's original mapping.")} @callback=${this.resetMapping}
						>${t('Reset to default')}</app-btn
					>
					<app-btn
						name="profiles"
						help=${t2('Load, save or delete a named mapping for this controller.')}
						@callback=${this.openProfiles}
						>${t('Profiles')}</app-btn
					>
				</app-scroll>
			</div>`;
	}

	private closeButton() {
		// ✕ means "close this", not "go back one view" — so it does not go through cancel, which
		// in the detail view would only step back to the list.
		return html`<dgu-mouse-close
			.onClose=${() => void this.close()}
			title=${t('Close')}
			style="position:absolute;top:.5rem;right:.7rem;z-index:10;width:2rem;height:2rem;display:flex;align-items:center;justify-content:center;border-radius:.5rem;font-size:1.2rem;line-height:1;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18)"
			>✕</dgu-mouse-close
		>`;
	}
}
register(GamepadPanel);
