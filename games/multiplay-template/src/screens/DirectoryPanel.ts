// "Which directory?" — one address, then the room list.
//
// Deliberately its own panel rather than a mode of `ConnectPanel`. The two take addresses that
// look similar and mean nothing alike: `ConnectPanel` wants a `ws://` **lobby server** — a machine
// carrying rooms — and this wants an `http://` **directory**, which carries none and only knows
// where other people's are. Sharing one form would mean one field whose validation, placeholder,
// help text and failure message all had to branch, and a player pasting the wrong one into the
// right-looking box would be told nothing useful.
//
// There is no name field here, and that is the point of a directory: nothing is being connected
// to. The name is asked for by whichever room is actually joined, and until then there is nobody
// to introduce yourself to. It comes from settings so the room list's "signed in as" line is not
// blank on the way past.
import { register, html, AlertPanel } from 'domgameui';
import { NO, type Input } from 'controlwrap';
import { t, t2 } from '../i18n';
import { nav } from '../app';
import { settings } from '../store/settings';
import { browseDirectory } from '../net/transport';
import { AnimPanel } from './transitions';
import '../components';

export class DirectoryPanel extends AnimPanel {
	static readonly tag = 'app-directory-panel';
	static suspendOnExit = false;

	onContext = 'cancel' as const;
	contextByInfo = true;

	private busy = false;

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
			'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(92%,42rem);' +
			'padding:2rem;border-radius:1rem;background:rgba(10,12,20,.98);color:#fff;border:1px solid rgba(255,255,255,.16);' +
			'box-shadow:0 24px 80px rgba(0,0,0,.75);backdrop-filter:blur(8px)';
		super.connectedCallback();
	}

	private val(name: string): string {
		return (this.querySelector(`app-textfield[name=${name}]`) as unknown as { value?: string })?.value ?? '';
	}

	private go = async (): Promise<void> => {
		if (this.busy) return;
		const address = this.val('dir').trim();
		if (!address) {
			void AlertPanel.alert(html`${t('Enter the directory’s address.')}`);
			return;
		}
		const userName = settings.get().online.userName || t('Player');

		this.busy = true;
		this.requestUpdate();
		try {
			// Nothing is connected by this — a directory is an HTTP service with no session to open,
			// so the first request is the room list's own, and its failure is shown there rather
			// than here. Only a malformed address fails at this point.
			browseDirectory({ address, userName });
		} catch (err) {
			this.busy = false;
			this.requestUpdate();
			void AlertPanel.alert(html`${t((err as Error).message)}`);
			return;
		}
		settings.set({ online: { directoryUrl: address } });
		this.busy = false;
		await this.close();
		nav.toRoomList();
	};

	render() {
		const saved = settings.get().online;
		const busy = this.busy;
		return html`<dgu-mouse-close
				title=${t('Close')}
				style="position:absolute;top:.5rem;right:.7rem;z-index:10;width:2rem;height:2rem;display:flex;align-items:center;justify-content:center;border-radius:.5rem;font-size:1.2rem;line-height:1;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18)"
				>✕</dgu-mouse-close
			>
			<h2 class="mb-1 text-[1.4rem] font-black uppercase tracking-[0.12em]">${t('Room directory')}</h2>
			<div class="mb-5 text-white/60">
				${t('A directory lists rooms other players are hosting. Joining one connects you straight to that host.')}
			</div>

			<app-list class="block text-[1.1rem]">
				<app-textfield
					name="dir"
					label=${t('Directory')}
					value=${saved.directoryUrl}
					placeholder=${t('rooms.example.com:9000')}
					maxlength="120"
					?lock=${busy}
					help=${t2('Address of the directory, e.g. rooms.example.com:9000. Press %confirm% to type.')}
					lockhelp=${t2('Opening — please wait.')}
				></app-textfield>
			</app-list>

			<div class="mt-6 flex gap-3">
				<app-btn
					name="go"
					?lock=${busy}
					help=${t2('See what rooms are listed here.')}
					lockhelp=${t2('Already opening.')}
					@callback=${this.go}
					>${t('Browse')}</app-btn
				>
				<app-btn help=${t2('Back to the connection methods.')} @callback=${() => void this.close()}
					>${t('Cancel')}</app-btn
				>
			</div>`;
	}
}
register(DirectoryPanel);
