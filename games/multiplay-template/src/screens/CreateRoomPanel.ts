// Open a room of your own. The basics are enough (§9) — and region is not one of them: it is
// a network property, not a preference, and belongs wherever the connection's own identity
// comes from (Steam's lobby region today would be `guessRegion()` reading Steam data; the mock
// transport has only the machine's own time zone to guess from). Either way, a player does not
// pick it.
//
// The password field is the one that carries a rule with it: it is typed here and *never*
// stored. Username and server address are remembered because retyping them is friction with
// nothing behind it; a password that a stolen machine can read back is a hole, and the room
// password's whole job (keeping strangers from wandering in) is not worth one.
import { register, html, AlertPanel } from 'domgameui';
import { NO, type Input } from 'controlwrap';
import { isElectron } from 'platform_env';
import { t, t2 } from '../i18n';
import { nav } from '../app';
import { netSource } from '../net/transport';
import { MODES, LEVELS, modeLabel, levelLabel, guessRegion } from '../net/catalog';
import { settings } from '../store/settings';
import { AnimPanel } from './transitions';
import type { TextField } from '../components/TextField';
import type { Check } from '../components/Check';
import type { CreateOpts } from '../net/viewModel';
import '../components';

/** ≤ 8 seats per match is settled in the netplay plan; the room cannot be opened bigger. */
const SIZES = ['2', '4', '6', '8'];

export class CreateRoomPanel extends AnimPanel {
	static readonly tag = 'app-createroom-panel';
	static suspendOnExit = false;

	onContext = 'cancel' as const;
	contextByInfo = true;

	private busy = false;

	captureInput(ip: Input): boolean {
		if (this.handleContextInput(ip)) return true;
		if (NO(ip)) {
			this.cancel();
			return true;
		}
		return super.captureInput(ip);
	}

	/** Back out — with a confirm, since a filled-in form is the one thing on this panel that
	 *  a stray cancel press would silently throw away. */
	private cancel = (): void => {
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

	/** Who could find the room, where this connection gives a choice at all. */
	private get visibilities(): string[] {
		const caps = netSource()?.caps();
		if (caps?.topology === 'mesh') return [t('Public'), t('Friends'), t('Private')];
		return caps?.roomCodes ? [t('Public'), t('Private')] : [];
	}

	private get visibility(): CreateOpts['visibility'] {
		const chosen = this.val('app-radio', 'visibility');
		return chosen === t('Private') ? 'private' : chosen === t('Friends') ? 'friends' : 'public';
	}

	/** A room nobody can find has no strangers to keep out. */
	private get takesPassword(): boolean {
		return netSource()?.caps().listRooms === true && this.visibility !== 'private';
	}

	private get usePassword(): boolean {
		return this.takesPassword && (this.querySelector('app-check[name=usePw]') as Check | null)?.value === true;
	}

	private create = async (): Promise<void> => {
		const src = netSource();
		if (!src || this.busy) return;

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

		const mode = MODES.find((m) => modeLabel(m) === this.val('app-select', 'mode')) ?? MODES[0];
		const level = LEVELS.find((l) => levelLabel(l) === this.val('app-select', 'level')) ?? LEVELS[0];

		this.busy = true;
		this.requestUpdate();
		try {
			await src.createRoom({
				name,
				maxMembers: Number(this.val('app-select', 'size')) || 4,
				visibility: this.visibility,
				password,
				mode,
				level,
				region: guessRegion(),
			});
		} catch (err) {
			this.busy = false;
			this.requestUpdate();
			// Stay on the panel with everything still filled in — a failed create is nearly
			// always something the player can fix in the field they just left.
			void AlertPanel.alert(html`${t((err as Error).message)}`);
			return;
		}
		// Remember what was picked, so the next room opens on the same settings.
		settings.set({ online: { lastMode: mode, lastLevel: level } });
		this.busy = false;
		await this.close();
		nav.toWaitingRoom();
	};

	/**
	 * Checkbox and field share one row: ticking it is what makes the field appear, right beside the
	 * tick. Left/right crosses between the two while the row holds the cursor; up/down leaves it.
	 */
	private renderPassword(busy: boolean) {
		return html`<app-hori name="pw" .loopCursor=${false} class="block">
			<app-check
				name="usePw"
				label=${t('Password')}
				help=${t2('Ask for a password before letting anyone in.')}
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
							help=${t2('Typed once, never saved. It keeps strangers out.')}
						></app-textfield>`
					: ''
			}
		</app-hori>`;
	}

	render() {
		const online = settings.get().online;
		const me = netSource()?.self()?.name ?? 'Player';
		const busy = this.busy;
		return html`<dgu-mouse-close
				title=${t('Close')}
				style="position:absolute;top:.5rem;right:.7rem;z-index:10;width:2rem;height:2rem;display:flex;align-items:center;justify-content:center;border-radius:.5rem;font-size:1.2rem;line-height:1;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18)"
				>✕</dgu-mouse-close
			>
			<h2 class="mb-4 shrink-0 text-[1.4rem] font-black uppercase tracking-[0.12em]">${t('Create room')}</h2>

			<app-scroll class="min-h-0 flex-1 text-[1.05rem]">
				<app-textfield
					name="name"
					label=${t('Room name')}
					value=${t('{{name}}’s room', { name: me })}
					maxlength="40"
					?lock=${busy}
					help=${t2('What other players see in the room list. Press %confirm% to type.')}
				></app-textfield>
				<app-select
					name="size"
					label=${t('Max players')}
					help=${t2('How many seats the room has. Eight is the hard limit.')}
					options=${SIZES.join(',')}
					value="4"
				></app-select>
				${
					this.visibilities.length
						? html`<app-radio
								name="visibility"
								label=${t('Visibility')}
								help=${t2('Who can find this room in the list.')}
								options=${this.visibilities.join(',')}
								value=${t('Public')}
								@callback=${() => this.requestUpdate()}
							></app-radio>`
						: ''
				}
				${
					this.visibility === 'private' && netSource()?.caps().roomCodes
						? html`<p class="px-1 pb-2 text-[0.95rem] text-white/60">
								${
									isElectron()
										? t('Not in the room list. Only players you give the room code to can come in.')
										: t('Not in the room list. Only players you give the link to can come in.')
								}
							</p>`
						: ''
				}
				${this.takesPassword ? this.renderPassword(busy) : ''}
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
				></app-select>
			</app-scroll>
			<app-hori class="mt-2 block shrink-0">
				<app-btn
					name="create"
					?lock=${busy}
					help=${t2('Open the room and wait for players.')}
					lockhelp=${t2('Creating the room…')}
					@callback=${this.create}
					>${busy ? t('Creating…') : t('Create')}</app-btn
				>
				<app-btn help=${t2('Back to the room list.')} @callback=${this.cancel}>${t('Cancel')}</app-btn>
			</app-hori>`;
	}
}
register(CreateRoomPanel);
