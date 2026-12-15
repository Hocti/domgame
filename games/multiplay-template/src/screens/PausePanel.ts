import { DguPanel, UIMaster, AlertPanel, register, html } from 'domgameui';
import type { Input, InputGroup } from 'controlwrap';
import { ControllerId, NO } from 'controlwrap';
import { audio } from '../audio/AudioBus';
import { t, t2 } from '../i18n';
import type { GameScreen } from './GameScreen';
import { KeyboardPanel } from './KeyboardPanel';
import { GamepadPanel } from './GamepadPanel';
import { VirtualPadEditor } from './VirtualPadEditor';
import { nav } from '../app';
import { openRoomPanel } from '../net/roomPanel';
import { netSource } from '../net/transport';
import { pauseKeyDown } from './pauseKey';
import { roomPanelLabel } from './roomPanelLabel';
import '../components';

export class PausePanel extends DguPanel {
	static readonly tag = 'app-pause';
	static suspendOnExit = false;
	/** A match this machine only watches goes on behind its menu. One that is paused does not run. */
	static readonly overGame = true;
	game!: GameScreen;

	connectedCallback() {
		this.style.cssText =
			'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);min-width:28rem;padding:2.25rem;' +
			'border-radius:1rem;background:rgba(13,15,24,.97);color:#fff;border:1px solid rgba(255,255,255,.12);' +
			'box-shadow:0 24px 80px rgba(0,0,0,.7);backdrop-filter:blur(8px)';
		super.connectedCallback();
	}

	/**
	 * Offline this *is* the resume. Online it is a request that may be refused — see
	 * {@link resumeBlock} — and even when it is granted the menu does not close here: it closes
	 * when the session says the match is running again, on every machine at once.
	 */
	private doResume = () => {
		if (this.resumeBlock()) {
			audio.se('click'); // heard, refused — the lockhelp on the button says why
			return;
		}
		audio.se('back');
		this.game.resumeMatch();
	};

	/**
	 * Why Resume is locked, or '' when it is not.
	 *
	 * Two different refusals, and they are not the same wait. **Not yours to give** — a networked
	 * pause belongs to whoever called it (and to the host), because a match four people stopped is
	 * not one any of the other three may restart from under them. **Not yet in step** — everybody
	 * has stopped, but the host's state has not finished going round, and starting before it has
	 * would restart N machines on N different frames, which is the one thing the whole exchange
	 * exists to prevent.
	 */
	private resumeBlock(): string {
		const info = this.game.pauseInfo;
		if (!info) return '';
		if (!this.game.session?.mayResume()) return t('Only {{who}} can resume.', { who: this.game.pauserName() });
		if (!info.ready) return t('Synchronising players…');
		return '';
	}

	/**
	 * Not the Settings panel's Controls tab — *your* controls. Whoever pressed start is the one
	 * standing at this menu, so their own device opens straight away:
	 *   - a gamepad goes to its own mapping rows, with no picker in front of them (the pad has
	 *     already identified itself by pausing);
	 *   - a keyboard gets the whole seat grid, because Escape carries no seat and all four seats
	 *     share the one board anyway — "which of them is mine" is the thing the grid shows;
	 *   - the on-screen pad has no buttons to remap, only a layout, so it opens its editor.
	 */
	private openControls = () => {
		const by = this.game.pauser;
		if (ControllerId.isGamepad(by)) void GamepadPanel.open(by);
		else if (ControllerId.isVirtual(by)) void VirtualPadEditor.open();
		else void KeyboardPanel.open();
	};

	private openSettings = () => {
		const p = document.createElement('app-settings');
		Object.assign(p, { returnBgm: 'game' });
		UIMaster.instance.showPanel(p as never);
	};

	/**
	 * Leaving is always allowed, paused or not, in step or not: the peers left behind stop waiting for
	 * this machine's input and play on, exactly as when a machine crashes.
	 *
	 * Online the way out is one step back, to the room everybody is still in — see
	 * `GameScreen.leaveOnline`.
	 */
	private quit = () => {
		const online = !!this.game.session;
		const host = netSource()
			?.currentRoom()
			?.members.some((m) => m.isSelf && m.isHost);
		const ask = !online
			? t('Quit to menu?')
			: host
				? t('End the match for everyone? You all go back to the room.')
				: t('Leave this match? You stay in the room and play in the next one.');
		AlertPanel.confirm(html`${ask}`).then(
			(ok) => {
				if (!ok) return;
				if (online) {
					this.game.leaveOnline();
					return;
				}
				this.game.setPaused(false);
				void this.close().then(() => nav.toMenu());
			},
			() => {}
		);
	};

	/** False until the press that opened this menu has been let go — see `pauseKeyDown`. */
	private armed = false;

	captureAllInput(ips: InputGroup): boolean {
		if (!this.armed) this.armed = !pauseKeyDown(ips);
		return super.captureAllInput(ips);
	}

	captureInput(ip: Input): boolean {
		if (NO(ip)) {
			if (this.armed) this.doResume();
			return true;
		}
		return super.captureInput(ip);
	}

	render() {
		const block = this.resumeBlock();
		const online = !!this.game.session;
		const running = this.game.watching && !this.game.pauseInfo;
		return html`<div class="text-center">
			<h2 class="text-[2rem] font-black mb-1">${running ? t('Watching') : t('Paused')}</h2>
			${/* Four people are playing; which of them stopped it is not obvious from the field. */ ''}
			<p class="mb-5 text-[1rem] opacity-60">
				${running ? t('The match goes on behind this menu.') : t('Paused by {{who}}', { who: this.game.pauserName() })}
			</p>
			<app-list class="inline-flex flex-col gap-3 text-[1.5rem]">
				<app-btn ?lock=${!!block} lockhelp=${block} @callback=${this.doResume}>${t('Resume')}</app-btn>
				<app-btn help=${t2('Remap the controller you paused with.')} @callback=${this.openControls}
					>${t('Controls')}</app-btn
				>
				<app-btn @callback=${this.openSettings}>${t('Settings')}</app-btn>
				${
					online
						? html`<app-btn
								name="players"
								help=${t2('Who is here and how far away, voice chat, and leaving the room.')}
								@callback=${openRoomPanel}
								>${roomPanelLabel(false)}</app-btn
							>`
						: ''
				}
				<app-btn name="quit" @callback=${this.quit}
					>${online ? t('Back to the waiting room') : t('Quit to menu')}</app-btn
				>
			</app-list>
		</div>`;
	}
}
register(PausePanel);
