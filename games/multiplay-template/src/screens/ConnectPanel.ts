// Username + server address, then connect. The first screen in the game that needs a real
// text field rather than a one-shot prompt: two boxes have to be on screen together, and the
// player has to be able to go back to the first one after filling the second.
//
// Neither value is a secret and both are tedious to retype, so both are remembered — in the
// app's own `settings` store, not a private localStorage key of this screen's (see §6). A room
// password is the opposite and is never stored anywhere.
import { register, html, AlertPanel } from 'domgameui';
import { NO, type Input } from 'controlwrap';
import { t, t2 } from '../i18n';
import { nav } from '../app';
import { settings } from '../store/settings';
import {
	cancelConnect,
	connect,
	connectManually,
	ConnectCancelled,
	disconnect,
	addressRule,
	netSource,
	transports,
	type TransportId,
} from '../net/transport';
import { SESSION_NAME, playerName } from '../net/playerName';
import { AnimPanel } from './transitions';
import { explainFailure, joinByInvite, openConnectionDetails, openManualConnection } from './manualConnect';
import { joinRoom, onlyRoom } from './joinRoom';
import type { TextField } from '../components/TextField';
import '../components';

export class ConnectPanel extends AnimPanel {
	static readonly tag = 'app-connect-panel';
	static suspendOnExit = false;

	onContext = 'cancel' as const;
	contextByInfo = true;

	transport: TransportId = 'join';

	/** True while `connect()` is in flight: both fields and [Connect] lock, [Cancel] does not. */
	private busy = false;

	captureInput(ip: Input): boolean {
		if (this.handleContextInput(ip)) return true;
		if (NO(ip)) {
			// Cancelling mid-connect is allowed and is the only way out of a server that never
			// answers — `close` below cancels the in-flight connection (see `go`).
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

	/**
	 * Every way out of this panel — Cancel, back, right-click, the mouse ✕ — comes through here, so
	 * one line covers them all: a connection still opening is closed, not left to finish behind the
	 * player's back and install itself as the live source. After a successful connect there is
	 * nothing in flight and this is a no-op.
	 */
	override async close(): Promise<void> {
		if (this.busy) cancelConnect();
		return super.close();
	}

	private field(name: string): TextField | null {
		return this.querySelector(`app-textfield[name=${name}]`) as TextField | null;
	}

	/** Remember the name in the field, unless it is empty or one nobody chose — see SESSION_NAME. */
	private keepName(): boolean {
		const typed = (this.field('userName')?.value ?? '').trim();
		if (!typed) {
			void AlertPanel.alert(html`${t('Enter a name to play under.')}`);
			return false;
		}
		settings.set({ online: { userName: typed === SESSION_NAME ? '' : typed } });
		return true;
	}

	private manual = (): void => {
		if (this.busy || !this.keepName()) return;
		openManualConnection({
			host: () => {
				void connectManually(playerName()).then(async () => {
					await this.close();
					nav.toCreateRoom();
				}, explainFailure);
			},
			join: () => joinByInvite(),
		});
	};

	private go = async (): Promise<void> => {
		if (this.busy) return;
		const userName = (this.field('userName')?.value ?? '').trim();
		const rule = addressRule(this.transport);
		// An online room's server is not a field here: it lives in the connection details.
		const serverUrl = (this.field('serverUrl')?.value ?? settings.get().online[rule.saved]).trim() || rule.fallback;

		if (!this.keepName()) return;
		if (!rule.valid(serverUrl)) {
			void AlertPanel.alert(html`${t(rule.invalid)}`);
			return;
		}

		// An address nobody typed is not a choice: the game's own server may change.
		settings.set({ online: { [rule.saved]: serverUrl === rule.fallback ? '' : serverUrl } });
		this.busy = true;
		this.requestUpdate();
		try {
			await connect(this.transport, { userName, serverUrl });
		} catch (err) {
			this.busy = false;
			// The player cancelled: the panel is already gone and there is nothing to tell them.
			if (err instanceof ConnectCancelled) return;
			this.requestUpdate();
			const way = this.transport === 'online' ? html`<br />${t('Manual connection works without it.')}` : '';
			void AlertPanel.alert(html`${t((err as Error).message)}${way}`);
			return;
		}
		// Closed before the room list appears. `close` already cancelled the connect, so this is
		// only reachable if the panel was removed some other way; drop the connection all the same.
		if (!this.isConnected) {
			disconnect();
			return;
		}
		this.busy = false;
		await this.close();
		await this.enter();
	};

	/**
	 * Where a successful connection lands: the room list, or straight into the room.
	 *
	 * A server hosting one player's match carries exactly one room (netlobby's `maxRooms: 1`), so
	 * a room list would be a screen with a single row and a [Join] button on it — every player
	 * who was handed an address would press the same two things in the same order. Walk in
	 * instead. Anything else (a relay, the dev server, a host between rooms) has a list worth
	 * showing, and gets one. So does the shared list of online rooms, however few are on it: the one
	 * room there is a stranger's.
	 *
	 * This is also the only place a password can be asked for on the address path: there is no row
	 * to press, so without it a locked single-room server could not be entered at all. The prompt,
	 * the retries and the refusals are `joinRoom.ts`'s, shared with the room list.
	 */
	private enter = async (): Promise<void> => {
		const src = netSource();
		if (!src) return;
		if (this.transport === 'online') {
			nav.toRoomList();
			return;
		}
		let rooms;
		try {
			rooms = await src.listRooms();
		} catch {
			// A server that cannot be listed is still a server; let the room list show the error
			// rather than deciding here that the connection was no good.
			nav.toRoomList();
			return;
		}
		const only = onlyRoom(rooms);
		if (!only) {
			nav.toRoomList();
			return;
		}
		if (await joinRoom(src, only)) nav.toWaitingRoom();
		else nav.toRoomList(); // refused or cancelled — the list is the honest place to land
	};

	render() {
		const saved = settings.get().online;
		const busy = this.busy;
		const online = this.transport === 'online';
		const entry = transports().find((x) => x.id === this.transport);
		const rule = addressRule(this.transport);
		return html`<dgu-mouse-close
				title=${t('Close')}
				style="position:absolute;top:.5rem;right:.7rem;z-index:10;width:2rem;height:2rem;display:flex;align-items:center;justify-content:center;border-radius:.5rem;font-size:1.2rem;line-height:1;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18)"
				>✕</dgu-mouse-close
			>
			${
				/* Title and blurb come from the transport list rather than being hardcoded, because
				   this one panel now serves every id that needs an address — the dev server, the
				   peer-to-peer connection and the relay-only one — and three near-identical panels
				   differing by two strings is how they drift. */ ''
			}
			<h2 class="mb-1 text-[1.4rem] font-black uppercase tracking-[0.12em]">${entry?.label ?? t('Connect')}</h2>
			<div class="mb-5 text-white/60">${entry?.help ?? ''}</div>

			<app-list class="block text-[1.1rem]">
				${
					/* value= is an initial-render binding only: DguTextField writes the live element
					  imperatively, so a re-render (busy toggling) cannot clobber half-typed text. */ ''
				}
				<app-textfield
					name="userName"
					label=${t('Name')}
					value=${saved.userName || SESSION_NAME}
					maxlength="24"
					?lock=${busy}
					help=${t2('The name other players see. Press %confirm% to type.')}
					lockhelp=${t2('Connecting — please wait.')}
				></app-textfield>
				${
					online
						? html`<app-btn
									name="details"
									?lock=${busy}
									help=${t2('The server that lists rooms, and a TURN server for networks that block direct connections.')}
									lockhelp=${t2('Connecting — please wait.')}
									@callback=${() => openConnectionDetails()}
									>${t('Connection details')}</app-btn
								>
								<app-btn
									name="manual"
									?lock=${busy}
									help=${t2('Play without the room list server: send a friend a link or a code yourself.')}
									lockhelp=${t2('Connecting — please wait.')}
									@callback=${this.manual}
									>${t('Manual connection')}</app-btn
								>`
						: html`<app-textfield
								name="serverUrl"
								label=${t('Server')}
								value=${saved[rule.saved] || rule.fallback}
								maxlength="80"
								?lock=${busy}
								help=${rule.help}
								lockhelp=${t2('Connecting — please wait.')}
							></app-textfield>`
				}
			</app-list>

			<div class="mt-6 flex gap-3">
				<app-btn
					name="go"
					?lock=${busy}
					help=${t2('Connect to this server.')}
					lockhelp=${t2('Already connecting.')}
					@callback=${this.go}
					>${busy ? t('Connecting…') : t('Connect')}</app-btn
				>
				${
					/* No [Host here] button any more. Hosting used to be a shortcut on this form that
					   filled the address field in; it is now its own row on the transport list and its
					   own panel, because running the server asks four questions this form has no place
					   for (who may reach it, one room or a relay, a password, a directory listing). */ ''
				}
				<app-btn help=${t2('Back to the connection methods.')} @callback=${() => void this.close()}
					>${t('Cancel')}</app-btn
				>
			</div>`;
	}
}
register(ConnectPanel);
