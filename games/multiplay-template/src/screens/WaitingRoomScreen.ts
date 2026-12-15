// The waiting room: who is here, and (host only) start. It is where a room begins, where everybody
// comes back to when the host ends a match, and where whoever arrives during one waits for the next.
//
// [Start game] needs nobody to be ready and no company: who plays is settled in character select,
// where a machine that nobody joins from watches. Every client — the host included — goes there by
// reacting to the same `phase` write (`checkPhase`).
import { register, html, AlertPanel } from 'domgameui';
import { NO, type Input } from 'controlwrap';
import { t, t2 } from '../i18n';
import { nav, routeRoomPhase } from '../app';
import { netSource, p2pLobby, shareableServerUrl } from '../net/transport';
import { listedRoom, listingError } from '../net/roomDirectory';
import { rulesFromRoom, rulesToRoom } from '../net/matchSetup';
import { atPatch } from '../net/roster';
import { askToLeaveRoom, openRoomPanel } from '../net/roomPanel';
import { modeLabel, levelLabel, regionLabel } from '../net/catalog';
import type { MemberRow } from '../net/viewModel';
import { inviteFriend } from './manualConnect';
import { copyInviteLabel, copyRoomInvite, roomInvite } from './roomLink';
import { AnimScreen } from './transitions';
import { wireNetLifecycle } from './netLifecycle';
import { roomPanelLabel } from './roomPanelLabel';
import '../components';

/** The colour a member's row takes from their link quality. Green is silent (= no colour). */
const LINK_TONE: Record<MemberRow['link'], string> = {
	connecting: 'text-white/40',
	connected: '',
	unstable: 'text-amber-300',
};

/** How long the copy button says that it did. */
const COPIED_MS = 2000;

export class WaitingRoomScreen extends AnimScreen {
	static readonly tag = 'app-waitingroom';
	static suspendOnExit = false;

	private off: (() => void)[] = [];
	/** See `checkPhase` — phase is replicated again with every later room-data write. */
	private handedOff = false;
	/** [Start game] is two round trips; it locks while they are in flight. */
	private starting = false;
	private pingTimer: ReturnType<typeof setInterval> | undefined;
	private copied: ReturnType<typeof setTimeout> | undefined;

	connectedCallback(): void {
		super.connectedCallback();
		const src = netSource();
		if (!src) return;
		// Members change without us doing anything — someone joins, someone readies up, a ping
		// moves. Re-render on the source's own events rather than polling.
		this.off.push(src.on('members', () => this.requestUpdate()));
		this.off.push(
			src.on('room', () => {
				this.checkPhase();
				this.requestUpdate();
			})
		);
		this.off.push(...wireNetLifecycle(src));
		this.pingTimer = setInterval(() => this.requestUpdate(), 1000);
		void src.setSelfData(atPatch('room')).catch(() => {});
		// A new room plays by the host's last rules; from here on they are the room's own.
		const room = this.room?.room;
		if (this.isHost && room && room.data.targetScore === undefined)
			void src.setRoomData(rulesToRoom(rulesFromRoom(room))).catch(() => {});
		this.checkPhase();
	}

	async enterAni(): Promise<void> {
		await super.enterAni();
		if (!this.isConnected || !this.isHost || !p2pLobby()) return;
		// Listed nowhere: an invite is the only way anyone can come.
		if (!netSource()?.caps().listRooms && this.room!.members.length < 2) inviteFriend();
	}

	/**
	 * `playing` says a match may be running, but only `phase: 'charselect'` is the admission point.
	 * It fires for the host, the existing members and whoever came during the preceding match: one
	 * room event routes every client to the shared selection UI.
	 */
	private checkPhase(): void {
		if (this.handedOff) return;
		if (this.room?.room.data.phase !== 'charselect') return;
		this.handedOff = true;
		routeRoomPhase('waiting', 'charselect', undefined, nav);
	}

	disconnectedCallback(): void {
		clearInterval(this.pingTimer);
		clearTimeout(this.copied);
		for (const f of this.off) f();
		this.off = [];
		super.disconnectedCallback();
	}

	//state====================================================================

	private get room() {
		return netSource()?.currentRoom() ?? null;
	}

	private get me(): MemberRow | undefined {
		return this.room?.members.find((m) => m.isSelf);
	}

	private get isHost(): boolean {
		return this.me?.isHost === true;
	}

	/** What is missing before the match can start, or '' when nothing is. */
	private get blocker(): string {
		const r = this.room;
		if (!r) return t2('Not in a room.');
		return '';
	}

	//actions==================================================================

	/**
	 * [Start game] — straight into character select. **No rules form on the way.**
	 *
	 * It used to open one, and that was one modal too many: the rules are the same for nine matches
	 * out of ten, and asking about them before anybody has even picked a character puts the least
	 * interesting decision first. They are still fully editable — start/escape opens the same panel
	 * from character *and* venue select (`screens/startHold.ts`), where you can see the roster you
	 * are setting them for, and from [Match rules] here.
	 */
	private start = async (): Promise<void> => {
		if (this.blocker || this.starting) return;
		const src = netSource();
		if (!src) return;
		this.starting = true;
		this.requestUpdate();
		try {
			// `phase` is not `RoomRow.state`: `state` answers "can I still join", `phase` answers
			// "which of the post-join screens is this room on right now".
			await src.setRoomData({ phase: 'charselect' });
			await src.begin();
		} catch (err) {
			this.starting = false;
			this.requestUpdate();
			void AlertPanel.alert(html`${t((err as Error).message)}`);
			return;
		}
		this.starting = false;
		// Everybody, including the host, reacts to phase: 'charselect' through checkPhase().
	};

	captureInput(ip: Input): boolean {
		if (NO(ip)) {
			askToLeaveRoom();
			return true;
		}
		return false;
	}

	//render===================================================================

	render() {
		const r = this.room;
		if (!r) return html`<div class="grid h-full place-items-center text-white/50">${t('Not in a room.')}</div>`;

		const blocker = this.blocker;
		const blockerText = blocker ? t(blocker) : '';
		const empties = Math.max(0, r.room.maxMembers - r.members.length);
		const waitingForMatch = r.room.state === 'playing' && r.room.data.phase !== 'charselect';

		return html`<div class="absolute inset-0 grid place-items-center">
			<div
				class="flex max-h-[calc(92*var(--rootH))] w-[52rem] flex-col rounded-2xl border border-white/10 bg-[#0d0f18]/95 p-8 shadow-2xl backdrop-blur"
			>
				<div class="mb-5 flex shrink-0 items-baseline justify-between gap-6">
					<h1 class="truncate text-[2rem] font-black tracking-wide" title=${r.room.name}>${r.room.name}</h1>
					<div class="shrink-0 text-[0.95rem] text-white/55">
						${modeLabel(r.room.mode)} · ${levelLabel(r.room.level)} · ${regionLabel(r.room.region)} ·
						${r.members.length}/${r.room.maxMembers}
					</div>
				</div>

				${this.renderHostAddress()}

				<div class="min-h-0 flex-1 overflow-y-auto rounded-xl border border-white/10 bg-black/25 p-3">
					${r.members.map((m) => this.renderMember(m))}
					${Array.from(
						{ length: empties },
						() =>
							html`<div class="flex items-center gap-3 px-3 py-2 text-white/25">
								<span class="h-8 w-8 rounded-full border border-dashed border-white/20"></span>
								<span>${t('(empty)')}</span>
							</div>`
					)}
				</div>
				${
					p2pLobby()?.listed === false
						? html`<p class="mt-3 shrink-0 text-[0.95rem] text-amber-300">
								${t('The room list server is not answering, so new players cannot come in. Everyone here plays on.')}
							</p>`
						: ''
				}
				${this.isHost && r.room.private ? this.renderPrivate() : ''}
				${
					blockerText
						? html`<div class="mt-3 shrink-0 text-[0.95rem] text-amber-300">${blockerText}</div>`
						: waitingForMatch
							? html`<div class="mt-3 shrink-0 text-[0.95rem] text-white/60">
									${t('Match in progress — you will join at character select.')}
								</div>`
							: ''
				}

				<app-hori name="actions" .loopCursor=${false} class="mt-5 block shrink-0">
					${
						this.isHost
							? html`<app-btn
									name="start"
									?lock=${!!blocker || this.starting}
									help=${t2('Take everyone to character select. No one needs to be ready. Rules can be changed there.')}
									lockhelp=${blocker || t2('Starting…')}
									@callback=${this.start}
									>${this.starting ? t('Starting…') : t('Start game')}</app-btn
								>`
							: html`<div class="px-4 text-[0.95rem] text-white/50">
									${waitingForMatch ? t('Waiting for the current match to end…') : t('Waiting for the host to start…')}
								</div>`
					}
					${this.isHost ? this.renderInvite(empties) : ''}
					<app-btn
						name="rules"
						help=${t2('See the match rules. The host sets them.')}
						@callback=${() => nav.toRulesModal()}
						>${t('Match rules')}</app-btn
					>
					<app-btn
						name="players"
						help=${t2('Who is here and how far away, voice chat, and leaving the room.')}
						@callback=${openRoomPanel}
						>${roomPanelLabel()}</app-btn
					>
					<app-btn name="leave" help=${t2('Leave this room.')} @callback=${askToLeaveRoom}
						>${t('Leave')}</app-btn
					>
				</app-hori>
			</div>
		</div>`;
	}

	/**
	 * The address to give the other players — shown only when *this* machine is the server.
	 *
	 * Without a directory, this line **is** the invitation: hosting privately means telling people
	 * the address yourself, and there is nowhere else in the game it appears. So it sits on the
	 * screen the host is already sitting on while they wait, rather than in a dialog they dismissed
	 * before anyone needed it.
	 *
	 * Not a control, and deliberately not selectable — a cursor stop that does nothing is a cursor
	 * stop in the way of the ones that do (games/AGENTS.md, "no element is an island" cuts both
	 * ways). It is text; a mouse can still select and copy it.
	 */
	private renderHostAddress() {
		const address = shareableServerUrl();
		if (!address) return '';
		const listed = listedRoom();
		const failing = listingError();
		return html`<div class="mb-3 shrink-0 rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-[0.95rem]">
			<div class="text-white/50">${t('Others join you at')}</div>
			<div class="select-text font-mono text-[1.05rem] text-sky-300">${address}</div>
			<div class="mt-1 text-white/45">
				${
					failing
						? t('Listed on a directory — but it is not answering right now.')
						: listed
							? t('Listed on a directory, so anyone using it can find this room.')
							: t('Not listed anywhere — send this address to the players you want.')
				}
			</div>
		</div>`;
	}

	/** Whether what `m` and this machine say to each other goes through the server. */
	private relayed(m: MemberRow): boolean {
		const src = netSource();
		const link = src?.peerLink?.(m.id) ?? 'unknown';
		return link === 'unknown' ? src?.caps().topology === 'relay' : link === 'relay';
	}

	/** A room on the list is shared by a link or a code, good for everybody; an unlisted one by one invite a friend. */
	private renderInvite(empties: number) {
		if (netSource()?.caps().roomCodes)
			return html`<app-btn
				name="invite"
				help=${t2('Send it to as many friends as you like. It brings them straight into this room.')}
				@callback=${() => void this.copyInvite()}
				>${this.copied ? t('Copied') : copyInviteLabel()}</app-btn
			>`;
		if (!p2pLobby()) return '';
		return html`<app-btn
			name="invite"
			?lock=${empties === 0}
			lockhelp=${t2('The room is full.')}
			help=${t2('A link, QR code or text for one friend, who sends you a reply to paste here.')}
			@callback=${inviteFriend}
			>${t('Invite a friend')}</app-btn
		>`;
	}

	private copyInvite = async (): Promise<void> => {
		if (!(await copyRoomInvite()) || !this.isConnected) return;
		clearTimeout(this.copied);
		this.copied = setTimeout(() => {
			this.copied = undefined;
			this.requestUpdate();
		}, COPIED_MS);
		this.requestUpdate();
	};

	private renderPrivate() {
		return html`<div
			class="mt-3 flex shrink-0 items-center gap-3 rounded-xl border border-white/10 bg-black/25 px-4 py-2"
		>
			<span class="shrink-0 text-white/60">${t('Private room')}</span>
			<span
				class="min-w-0 flex-1 cursor-pointer truncate text-center font-mono text-accent select-text"
				@click=${() => void this.copyInvite()}
				>${roomInvite()}</span
			>
		</div>`;
	}

	private renderMember(m: MemberRow) {
		// No avatar service behind the fake source, so a colour block keyed off the name — which
		// is also what a real member without a Steam avatar falls back to.
		const hue = [...m.name].reduce((a, c) => (a + c.charCodeAt(0)) % 360, 0);
		return html`<div
			class="flex items-center gap-3 rounded-lg px-3 py-2 ${m.isSelf ? 'bg-accent/10' : ''} ${LINK_TONE[m.link]}"
		>
			<span
				class="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[0.9rem] font-bold text-black"
				style=${`background:hsl(${hue} 65% 62%)`}
				>${[...m.name][0] ?? '?'}</span
			>
			<span class="min-w-0 flex-1 truncate" title=${m.name}>${m.name}</span>
			${m.isHost ? html`<span title=${t('Host')}>👑</span>` : ''}
			<span class="w-20 shrink-0 text-right tabular-nums text-white/60">
				${/* Your own row has no round trip to show — you are not a hop away from yourself. */ ''}
				${m.isSelf ? '—' : m.pingMs === undefined ? '…' : `${m.pingMs}${this.relayed(m) ? '⟲' : ''} ms`}
			</span>
			<span class="w-28 shrink-0 text-right text-[0.9rem]">
				${m.link === 'connecting' ? t('connecting…') : m.link === 'unstable' ? t('Reconnecting…') : ''}
			</span>
		</div>`;
	}
}
register(WaitingRoomScreen);
