// "Host a game" — the second modal, and the one where every decision about a self-hosted match
// is taken at once.
//
// This is deliberately *not* the create-room panel with a checkbox added. Opening a room on
// somebody else's server and running the server yourself are different acts with different
// questions attached, and the second set has no home anywhere else:
//
//  - **There is no room list.** The server this starts carries exactly one room (netlobby's
//    `maxRooms: 1`), so "create a room" and "start hosting" are the same press, and it lands in
//    the waiting room rather than in a list with one row on it.
//  - **Who can reach you** is a question only a host has. Loopback-only is two copies of the game
//    on one desk and raises no firewall prompt; anything with another machine in it needs the
//    bind widened, and that is a choice, not a default.
//  - **How anyone learns your address** is the other. Either you tell them — the address is shown
//    in the waiting room to read out — or the room goes on a directory (`libs/netkit/netdir`) and
//    anyone pointed at that directory can find it. Not listing is the default, because the
//    quiet option should be the one you get by not deciding.
//
//  - **Will you play, or only serve?** Asked first, before anything starts, because the answers
//    want opposite lifetimes (`HostingMode` in net/transport.ts). *Host and play* opens your room
//    and the server ends with it. *Server only* opens no room at all and keeps running until you
//    stop it from the Connect panel — for someone lending a machine to friends who will never
//    play on it themselves. The room-only rows (password, mode, level…) drop out in that case:
//    whoever arrives first opens the room and decides them.
//
// The password field carries the same rule it does on the create panel: typed here, never stored.
// Username, server address and directory address are remembered because retyping them is friction
// with nothing behind it; a password a stolen machine can read back is a hole, and keeping
// strangers out of a room is not worth one.
import { register, html, AlertPanel } from 'domgameui';
import { NO, type Input } from 'controlwrap';
import { t, t2 } from '../i18n';
import { nav } from '../app';
import { hostGame, hostServer, stopHosting } from '../net/transport';
import { MODES, LEVELS, modeLabel, levelLabel, guessRegion } from '../net/catalog';
import { settings } from '../store/settings';
import { AnimPanel } from './transitions';
import type { TextField } from '../components/TextField';
import type { Check } from '../components/Check';
import '../components';

/** ≤ 8 seats per match is settled in the netplay plan; the room cannot be opened bigger. */
const SIZES = ['2', '4', '6', '8'];

export class HostDetailPanel extends AnimPanel {
	static readonly tag = 'app-hostdetail-panel';
	static suspendOnExit = false;

	onContext = 'cancel' as const;
	contextByInfo = true;

	/** True while the server is being started: everything locks except [Cancel]. */
	private busy = false;

	captureInput(ip: Input): boolean {
		if (this.handleContextInput(ip)) return true;
		if (NO(ip)) {
			this.cancel();
			return true;
		}
		return super.captureInput(ip);
	}

	/** Back out — with a confirm, since a filled-in form is the one thing on this panel that a
	 *  stray cancel press would silently throw away. */
	private cancel = (): void => {
		if (this.busy) return;
		AlertPanel.confirm(html`${t('Discard this room and go back?')}`).then(
			(ok) => {
				if (ok) void this.close();
			},
			() => {}
		);
	};

	connectedCallback() {
		this.style.cssText =
			'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(92%,46rem);' +
			'max-height:calc(92*var(--rootH));display:flex;flex-direction:column;' +
			'padding:2rem;border-radius:1rem;background:rgba(10,12,20,.98);color:#fff;border:1px solid rgba(255,255,255,.16);' +
			'box-shadow:0 24px 80px rgba(0,0,0,.75);backdrop-filter:blur(8px)';
		super.connectedCallback();
	}

	private val(tag: string, name: string): string {
		return (this.querySelector(`${tag}[name=${name}]`) as unknown as { value?: string })?.value ?? '';
	}

	private checked(name: string): boolean {
		return (this.querySelector(`app-check[name=${name}]`) as Check | null)?.value === true;
	}

	private get usePassword(): boolean {
		return this.checked('usePw');
	}

	private get useDirectory(): boolean {
		return this.checked('useDir');
	}

	/** The role row. Read from the select rather than kept in a field so a re-render cannot drift
	 *  from what is on screen; absent (first render) means the default, playing. */
	private get serverOnly(): boolean {
		return this.val('app-select', 'role') === t('Server only');
	}

	/** Server-only start: no room, no name of yours in anything but the listing. */
	private startServer = async (): Promise<void> => {
		const serverName = this.val('app-textfield', 'name').trim();
		if (!serverName) {
			void AlertPanel.alert(html`${t('Give the server a name.')}`);
			return;
		}
		const directory = this.useDirectory ? this.val('app-textfield', 'dir').trim() : '';
		if (this.useDirectory && !directory) {
			void AlertPanel.alert(html`${t('Enter the directory’s address, or turn listing off.')}`);
			return;
		}
		const lan = this.checked('lan') || this.useDirectory;
		this.busy = true;
		this.requestUpdate();
		let address: string | null;
		try {
			address = await hostServer({
				serverName,
				hostName: settings.get().online.userName || t('Host'),
				maxMembers: Number(this.val('app-select', 'size')) || 4,
				lan,
				directory: directory || undefined,
			});
		} catch (err) {
			await stopHosting();
			this.busy = false;
			this.requestUpdate();
			void AlertPanel.alert(html`${t((err as Error).message)}`);
			return;
		}
		settings.set({ online: { directoryUrl: directory || settings.get().online.directoryUrl } });
		this.busy = false;
		await this.close();
		void AlertPanel.alert(
			html`${t('Your server is running.')}<br />${
					address
						? t('Others join at {{address}}.', { address })
						: t('Only this machine can reach it — “Let other machines connect” was off.')
				}<br />${t('It keeps running until you choose Stop server under Online, or quit the game.')}`
		);
	};

	private start = async (): Promise<void> => {
		if (this.busy) return;
		if (this.serverOnly) return this.startServer();

		const userName = this.val('app-textfield', 'userName').trim();
		if (!userName) {
			void AlertPanel.alert(html`${t('Enter a name to play under.')}`);
			return;
		}
		const name = this.val('app-textfield', 'name').trim();
		if (!name) {
			void AlertPanel.alert(html`${t('Give the room a name.')}`);
			return;
		}
		const password = this.usePassword
			? ((this.querySelector('app-textfield[name=pw]') as TextField | null)?.value ?? '').trim()
			: '';
		if (this.usePassword && !password) {
			void AlertPanel.alert(html`${t('Enter a password, or turn the lock off.')}`);
			return;
		}
		const directory = this.useDirectory ? this.val('app-textfield', 'dir').trim() : '';
		if (this.useDirectory && !directory) {
			void AlertPanel.alert(html`${t('Enter the directory’s address, or turn listing off.')}`);
			return;
		}

		const mode = MODES.find((m) => modeLabel(m) === this.val('app-select', 'mode')) ?? MODES[0];
		const level = LEVELS.find((l) => levelLabel(l) === this.val('app-select', 'level')) ?? LEVELS[0];
		// Listing a room on a directory that nobody outside this machine can reach would advertise
		// an address that fails for everyone who tries it. The two choices are not independent.
		const lan = this.checked('lan') || this.useDirectory;

		this.busy = true;
		this.requestUpdate();
		try {
			await hostGame({
				userName,
				lan,
				directory: directory || undefined,
				room: {
					name,
					maxMembers: Number(this.val('app-select', 'size')) || 4,
					// Must be public. A self-hosted room is reached by address or by directory, and both
					// routes find it through the server's own `listRooms()` (`enterOnlyRoom`) — which,
					// like every lobby list, leaves private rooms out. A private room here could never
					// be joined. Who may reach the server is the `lan` switch's job; who may enter
					// the room, the password's.
					visibility: 'public',
					password,
					mode,
					level,
					region: guessRegion(),
					allowMidgameJoin: this.checked('allowMidgameJoin'),
				},
			});
		} catch (err) {
			// Half-started is the state to be afraid of here: the server may be bound and the room
			// open while the *directory* refused. Tear the whole thing down so the panel is
			// telling the truth when it says nothing is hosted, and the player can press again.
			await stopHosting();
			this.busy = false;
			this.requestUpdate();
			void AlertPanel.alert(html`${t((err as Error).message)}`);
			return;
		}

		settings.set({
			online: {
				userName,
				lastMode: mode,
				lastLevel: level,
				directoryUrl: directory || settings.get().online.directoryUrl,
			},
		});
		this.busy = false;
		await this.close();
		// Straight past the room list, which would have one row on it and that row would be ours.
		nav.toWaitingRoom();
	};

	render() {
		const online = settings.get().online;
		const busy = this.busy;
		const serverOnly = this.serverOnly;
		return html`<dgu-mouse-close
				title=${t('Close')}
				style="position:absolute;top:.5rem;right:.7rem;z-index:10;width:2rem;height:2rem;display:flex;align-items:center;justify-content:center;border-radius:.5rem;font-size:1.2rem;line-height:1;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18)"
				>✕</dgu-mouse-close
			>
			<h2 class="mb-1 shrink-0 text-[1.4rem] font-black uppercase tracking-[0.12em]">${t('Host a game')}</h2>
			<div class="mb-4 shrink-0 text-white/60">
				${t('This machine runs the server and the room. Others connect to your address.')}
			</div>

			<app-scroll class="min-h-0 flex-1 text-[1.05rem]">
				<app-select
					name="role"
					label=${t('You will')}
					help=${t2('Host and play: your room, and the server stops when you leave it. Server only: you join nothing, and the server keeps running for others until you stop it.')}
					?lock=${busy}
					options=${[t('Host and play'), t('Server only')].join(',')}
					value=${serverOnly ? t('Server only') : t('Host and play')}
					@callback=${() => this.requestUpdate()}
				></app-select>
				${
					serverOnly
						? ''
						: html`<app-textfield
								name="userName"
								label=${t('Name')}
								value=${online.userName || t('Host')}
								maxlength="24"
								?lock=${busy}
								help=${t2('The name other players see. Press %confirm% to type.')}
							></app-textfield>`
				}
				<app-textfield
					name="name"
					label=${serverOnly ? t('Server name') : t('Room name')}
					value=${t('{{name}}’s room', { name: online.userName || t('Host') })}
					maxlength="40"
					?lock=${busy}
					help=${t2('What other players see. Press %confirm% to type.')}
				></app-textfield>
				<app-select
					name="size"
					label=${t('Max players')}
					help=${t2('How many seats the room has. Eight is the hard limit.')}
					options=${SIZES.join(',')}
					value="4"
				></app-select>
				${
					serverOnly
						? ''
						: html`<app-check
									name="allowMidgameJoin"
									label=${t('Allow joining between games')}
									help=${t2('Players who join during a match wait until character select. This also lets you start alone.')}
								></app-check>

								${
					/* Checkbox and field share one row: ticking it is what makes the field appear,
					  right beside the tick rather than as a separate row below it. Left/right
					  crosses between the two while the row holds the cursor; up/down leaves the
					  row for the next one, same as any other app-hori inside a vertical list. */ ''
				}
								<app-hori name="pwrow" .loopCursor=${false} class="block">
									<app-check
										name="usePw"
										label=${t('Password')}
										help=${t2('Ask for a password before letting anyone into your room.')}
										@callback=${() => this.requestUpdate()}
									></app-check>
									${
						this.usePassword
							? html`<app-textfield
									name="pw"
									placeholder=${t('Password')}
									password
									maxlength="32"
									?lock=${busy}
									help=${t2('Typed once, never saved. It keeps strangers out; it is not security.')}
								></app-textfield>`
							: ''
					}
								</app-hori>

								<app-select
									name="mode"
									label=${t('Mode')}
									help=${t2('Which ruleset the match runs.')}
									options=${MODES.map(modeLabel).join(',')}
									value=${modeLabel(online.lastMode || MODES[0])}
								></app-select>
								<app-select
									name="level"
									label=${t('Level')}
									help=${t2('Which table the match is played on.')}
									options=${LEVELS.map(levelLabel).join(',')}
									value=${levelLabel(online.lastLevel || LEVELS[0])}
								></app-select>`
				}

				<app-check
					name="lan"
					label=${t('Let other machines connect')}
					?lock=${busy || this.useDirectory}
					help=${t2('Off keeps the room on this machine only — useful for testing two windows side by side.')}
					lockhelp=${t2('Required while the room is listed on a directory.')}
					@callback=${() => this.requestUpdate()}
				></app-check>

				${
					/* The one genuinely new decision on this panel, so it gets a sentence of its own
					   rather than only a help hint: not listing means the address never leaves this
					   machine and only the people you hand it to can find the room. */ ''
				}
				<app-hori name="dirrow" .loopCursor=${false} class="block">
					<app-check
						name="useDir"
						label=${t('List on a room directory')}
						help=${t2('Put this room on a directory so anyone using it can find and join you.')}
						@callback=${() => this.requestUpdate()}
					></app-check>
					${
						this.useDirectory
							? html`<app-textfield
									name="dir"
									value=${online.directoryUrl}
									placeholder=${t('rooms.example.com:9000')}
									maxlength="120"
									?lock=${busy}
									help=${t2('The directory’s address. It only holds your room’s address — no game traffic goes through it.')}
								></app-textfield>`
							: ''
					}
				</app-hori>
				<div class="mt-1 text-[0.9rem] text-white/45">
					${
						this.useDirectory
							? t('Anyone using that directory will see this room and its address.')
							: t('Nobody is told about this room. Send your address to the players you want.')
					}
				</div>

				<div class="mt-4 flex gap-3">
					<app-btn
						name="start"
						?lock=${busy}
						help=${
							serverOnly
								? t2('Start the server and leave it running for other players.')
								: t2('Start the server, open the room, and wait for players.')
						}
						lockhelp=${t2('Starting the server…')}
						@callback=${this.start}
						>${busy ? t('Starting…') : serverOnly ? t('Start server') : t('Start hosting')}</app-btn
					>
					<app-btn ?lock=${busy} help=${t2('Back to the connection methods.')} @callback=${this.cancel}
						>${t('Cancel')}</app-btn
					>
				</div>
			</app-scroll>`;
	}
}
register(HostDetailPanel);
