// "How do you want to connect?" — the first thing Online asks.
//
// A panel rather than a screen, so cancelling drops straight back onto the main menu with the
// cursor still on Online, instead of pushing a screen that has to remember where it came from.
import { AlertPanel, register, html, type MenuItem } from 'domgameui';
import { NO, type Input } from 'controlwrap';
import { t, t2 } from '../i18n';
import { nav } from '../app';
import { settings } from '../store/settings';
import {
	connect,
	currentHostingMode,
	stopHosting,
	transports,
	type TransportId,
	ConnectCancelled,
} from '../net/transport';
import { AnimPanel } from './transitions';
import '../components';

export class TransportPanel extends AnimPanel {
	static readonly tag = 'app-transport-panel';
	static suspendOnExit = false; // Steam can start or stop between visits; rebuild the list

	onContext = 'cancel' as const;
	contextByInfo = true;

	/**
	 * `disabled` (→ `?lock=`) rather than filtering the row out: app-menulist keeps a locked row
	 * selectable and shows `lockhelp` in place of `help`, which is exactly the "you can see it,
	 * you can read why not" behaviour §5 asks for. `available: false` is the only thing that
	 * removes a row.
	 *
	 * Built once, on construction — never in `render()`. A fresh array on every render would be
	 * a fresh `items` assignment, which asks the list to re-render, which builds another array:
	 * the panel is rebuilt per open (`suspendOnExit = false`) precisely so this can be static.
	 */
	private menu: MenuItem[] = transports()
		.filter((tr) => tr.available)
		.map((tr) => ({
			key: tr.id,
			label: tr.label,
			help: tr.help,
			lockhelp: tr.lockReason,
			disabled: !tr.enabled,
		}));

	captureInput(ip: Input): boolean {
		if (this.handleContextInput(ip)) return true;
		if (NO(ip)) {
			void this.close();
			return true;
		}
		return super.captureInput(ip);
	}

	connectedCallback() {
		this.style.cssText =
			'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(90%,36rem);' +
			'padding:2rem;border-radius:1rem;background:rgba(10,12,20,.98);color:#fff;border:1px solid rgba(255,255,255,.16);' +
			'box-shadow:0 24px 80px rgba(0,0,0,.75);backdrop-filter:blur(8px)';
		super.connectedCallback();
	}

	/**
	 * Each row either connects on the spot (Steam, which needs nothing typed) or opens the one
	 * panel that asks its own question. Three different questions, three panels — see
	 * `TransportForm` in `net/transport.ts` for why "an address" is not one question but two.
	 */
	private choose = (key: string): void => {
		const tr = transports().find((x) => x.id === key);
		if (!tr || !tr.enabled) return;
		if (key === 'host' && currentHostingMode() === 'server') {
			AlertPanel.confirm(html`${t('Stop your server? Everyone on it is disconnected.')}`).then(
				(ok) => {
					if (ok) void stopHosting().then(() => this.close());
				},
				() => {}
			);
			return;
		}
		settings.set({ online: { lastTransport: key as TransportId } });
		if (!tr.form) {
			void connect(tr.id, { userName: '', serverUrl: '' })
				.then(async () => {
					await this.close();
					nav.toRoomList();
				})
				.catch((err: unknown) => {
					if (err instanceof ConnectCancelled) return; // overtaken by another connect
					void AlertPanel.alert(html`${t(String(err instanceof Error ? err.message : err))}`);
				});
			return;
		}
		const form = tr.form;
		void this.close().then(() => {
			if (form === 'host') nav.toHostDetail();
			else if (form === 'directory') nav.toDirectory();
			else nav.toConnect(key as TransportId);
		});
	};

	render() {
		return html`<dgu-mouse-close
				title=${t('Close')}
				style="position:absolute;top:.5rem;right:.7rem;z-index:10;width:2rem;height:2rem;display:flex;align-items:center;justify-content:center;border-radius:.5rem;font-size:1.2rem;line-height:1;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18)"
				>✕</dgu-mouse-close
			>
			<h2 class="mb-1 text-[1.4rem] font-black uppercase tracking-[0.12em]">${t('Connect')}</h2>
			<div class="mb-5 text-white/60">${t('Choose how to reach other players.')}</div>
			<app-menulist class="block text-[1.2rem]" .items=${this.menu} .callback=${this.choose}></app-menulist>
			<div class="mt-6">
				<app-btn help=${t2('Back to the main menu.')} @callback=${() => void this.close()}
					>${t('Cancel')}</app-btn
				>
			</div>`;
	}
}
register(TransportPanel);
