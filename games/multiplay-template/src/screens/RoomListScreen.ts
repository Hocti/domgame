// The room list: filters, a sortable table, and a detail pane.
//
// Four decisions here are load-bearing and easy to undo by accident:
//
//  1. **Sorting and filtering are entirely local** (§7.3). `listRooms()` is asked for everything
//     the transport is willing to hand over and every ordering decision is made here. Steam's
//     lobby search takes a handful of key/value filters set *before* the query, the dev server's
//     RoomDirectory is no richer, and splitting the work would make two adapters produce two
//     different orders for the same rooms.
//  2. **Re-fetch must not move the cursor** (§7.5). The list re-reads every 5 s, automatically —
//     there is no manual refresh button, because "did I actually fetch, or is this stale" is not
//     a decision a player should have to make. Rows are keyed by room id through `repeat()` so
//     unchanged rows keep their elements, and the cursor is re-seated by id afterwards for the
//     cases where they do not.
//  3. **This screen is single-cursor, forever** (§16.2 rule 1). It is rendered from a *locally*
//     sorted list, so "my cursor is on row 3" means different rooms on different machines. Multi
//     cursor belongs on screens where everyone is looking at one shared list — character select,
//     the rules screen, the waiting room.
//  4. **Landing on a row (cursor move *or* mouse hover) does nothing but highlight it.** Showing
//     a room's detail and joining it are two separate presses: press a row to preview it, press
//     [Join] in the detail pane to actually join. A row's own press never joins — that used to
//     mean an idle cursor sitting on a room could not be told apart from someone about to join
//     it, and a mouse passing *over* a row on its way somewhere else looked identical to
//     browsing it.
import { register, html, repeat, AlertPanel } from 'domgameui';
import { NO, UDLR, type Input } from 'controlwrap';
import { isDevShell } from 'platform_env';
import { t, t2 } from '../i18n';
import { nav } from '../app';
import { netSource, disconnect } from '../net/transport';
import { modeLabel, levelLabel, regionLabel, MODES, REGIONS } from '../net/catalog';
import type { FakeNetSource, Scenario } from '../net/fakeSource';
import type { MemberRow, RoomRow } from '../net/viewModel';
import { BLOCK_TEXT, joinRoom } from './joinRoom';
import { enterFromLink, joinByCode } from './roomLink';
import { ROOM_COLS, type RoomTable, type SortKey } from '../components/RoomTable';
import { AnimScreen } from './transitions';
import '../components';

const REFRESH_MS = 5000;

type Col = { key: SortKey; label: string; numeric?: boolean };

const COLUMNS: Col[] = [
	{ key: 'name', label: t2('Room') },
	{ key: 'host', label: t2('Host') },
	{ key: 'mode', label: t2('Mode') },
	{ key: 'members', label: t2('Players'), numeric: true },
	{ key: 'region', label: t2('Region') },
	{ key: 'lock', label: t2('Lock') },
	{ key: 'state', label: t2('Status') },
];

export class RoomListScreen extends AnimScreen {
	static readonly tag = 'app-roomlist';
	static suspendOnExit = false; // the list is stale the moment we leave; rebuild on return

	/** The room this page's link leads to: entered as soon as the list is up. */
	room = '';

	private rooms: RoomRow[] = [];
	/** On the way into a room: one at a time. */
	private joining = false;
	private detail: { room: RoomRow; members: MemberRow[] } | null = null;
	/** The room the detail pane is showing (or loading) — set only by an explicit row press,
	 *  never by the cursor passing over a row. Also the staleness guard: a slow answer for a
	 *  room the player has since pressed past must not clobber a newer one. */
	private detailFor: string | undefined;
	private error = '';
	private loading = true;
	private timer: ReturnType<typeof setInterval> | undefined;
	private offRooms: (() => void) | undefined;

	private sortKey: SortKey = 'name';
	private sortAsc = true;
	private fMode = '';
	private fRegion = '';
	private fOpenOnly = false;
	private fNoLock = false;

	//lifecycle================================================================

	connectedCallback(): void {
		super.connectedCallback();
		void this.refresh();
		this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
		// The source pushes when *it* knows something changed (a member joined, a ping moved);
		// the interval is only the backstop for a transport that cannot push at all.
		this.offRooms = netSource()?.on('rooms', () => this.requestUpdate());
	}

	async enterAni(): Promise<void> {
		await super.enterAni();
		const id = this.room;
		this.room = '';
		const src = netSource();
		if (id && src && this.isConnected) await this.enter(() => enterFromLink(src, id));
	}

	disconnectedCallback(): void {
		if (this.timer) clearInterval(this.timer);
		this.timer = undefined;
		this.offRooms?.();
		super.disconnectedCallback();
	}

	//data=====================================================================

	private async refresh(): Promise<void> {
		const src = netSource();
		if (!src) return;
		// Only a row the cursor is actually *on* survives a background refresh — see
		// RoomTable.activeId. A row merely remembered from an earlier visit must not reach out
		// and pull the cursor back into the table while the player is on the filters, the
		// header or the actions row.
		const keep = this.table?.activeId;
		try {
			this.rooms = await src.listRooms();
			this.error = '';
		} catch (err) {
			this.error = (err as Error).message;
		}
		this.loading = false;
		this.requestUpdate();
		// After the render that rebuilt the rows: keyed rows usually survive untouched, but a
		// room that appeared above the cursor changes the array and DguParent drops the cursor.
		// The detail pane is untouched either way — a re-fetch is not a press.
		queueMicrotask(() => {
			if (keep) this.table?.selectById(keep);
		});
	}

	/** The rows as displayed: filtered, then sorted. Never mutates `this.rooms`. */
	private get visible(): RoomRow[] {
		const out = this.rooms.filter((r) => {
			if (this.fMode && r.mode !== this.fMode) return false;
			if (this.fRegion && r.region !== this.fRegion) return false;
			if (this.fOpenOnly && (!r.joinable || r.members >= r.maxMembers)) return false;
			if (this.fNoLock && r.lock !== 'none') return false;
			return true;
		});
		const dir = this.sortAsc ? 1 : -1;
		out.sort((a, b) => {
			switch (this.sortKey) {
				case 'members':
					return dir * (a.members - b.members);
				case 'host':
					return dir * a.hostName.localeCompare(b.hostName);
				// Sorting on the *key*, not the label: an English client and a Chinese one must
				// agree on the order, and a translated label would sort by its translation.
				case 'mode':
					return dir * a.mode.localeCompare(b.mode);
				case 'region':
					return dir * a.region.localeCompare(b.region);
				case 'lock':
					return dir * a.lock.localeCompare(b.lock);
				case 'state':
					return dir * a.state.localeCompare(b.state);
				default:
					return dir * a.name.localeCompare(b.name);
			}
		});
		return out;
	}

	private get table(): RoomTable | null {
		return this.querySelector('app-roomtable') as RoomTable | null;
	}

	/** A row was pressed (confirm or click) — preview it. This is the *only* thing that changes
	 *  the detail pane; the cursor moving past a row on the way somewhere else does nothing. */
	private selectRoom = (id: string): void => {
		const src = netSource();
		if (!src) return;
		this.detailFor = id;
		void src
			.roomDetail(id)
			.then((d) => {
				if (this.detailFor !== id) return; // superseded by a later press
				this.detail = d;
				this.requestUpdate();
			})
			.catch(() => {
				if (this.detailFor !== id) return;
				this.detail = null;
				this.requestUpdate();
			});
	};

	//actions==================================================================

	/** The room in the detail pane, as the latest list has it: the list is asked for again, a detail once. */
	private get shown(): typeof this.detail {
		const d = this.detail;
		return d && { ...d, room: this.rooms.find((r) => r.id === d.room.id) ?? d.room };
	}

	/**
	 * Press [Join]. The password prompt, the retries and every refusal message live in
	 * `screens/joinRoom.ts` — shared with the two paths that have no room list to press a row on
	 * (a host's single-room server, and a directory listing), so all three behave identically.
	 *
	 * Note what this does *not* assume: with a directory, `src.joinRoom()` connects to a different
	 * machine and replaces the live source underneath us (see `net/dirSource.ts`). Reading
	 * `netSource()` again afterwards would give the new one; this screen is leaving either way.
	 */
	private join = async (): Promise<void> => {
		const src = netSource();
		const room = this.shown?.room;
		if (!src || !room) return;
		await this.enter(() => joinRoom(src, room));
	};

	private async enter(go: () => Promise<boolean>): Promise<void> {
		if (this.joining) return;
		this.joining = true;
		this.requestUpdate();
		const inside = await go();
		this.joining = false;
		if (!this.isConnected) return;
		this.requestUpdate();
		if (!inside) return;
		// A directory row can name a whole server rather than a room (a host running in `server`
		// mode). That join connects without entering anything, and the right next screen is the
		// list again — the *new* server's, so it is rebuilt rather than kept.
		if (netSource()?.currentRoom()) nav.toWaitingRoom();
		else nav.toRoomList({ fresh: true });
	}

	private back = (): void => {
		AlertPanel.confirm(html`${t('Disconnect and return to the main menu?')}`).then(
			(ok) => {
				if (ok) {
					disconnect();
					nav.toMenu();
				}
			},
			() => {}
		);
	};

	captureInput(ip: Input): boolean {
		if (NO(ip)) {
			this.back();
			return true;
		}
		return this.moveBetweenGroups(ip);
	}

	/**
	 * `next-*` only resolves siblings inside one container, so crossing between the filter row,
	 * the header, the table, the detail pane and the actions is the screen's job — same
	 * arrangement as MainMenu, which is why the shape is copied rather than invented.
	 */
	private moveBetweenGroups(ip: Input): boolean {
		const { x, y } = UDLR(ip);
		const from = this.cursorChild?.getAttribute('name');
		let to: string | undefined;
		// Top to bottom: actions, filters, header, then rows/detail — the table is always last,
		// so reaching [Create room]/[Back] never means falling off the bottom of a long list.
		if (from === 'actions' && y > 0) to = 'filters';
		else if (from === 'filters' && y < 0) to = 'actions';
		else if (from === 'filters' && y > 0) to = 'header';
		else if (from === 'header' && y < 0) to = 'filters';
		else if (from === 'header' && y > 0) to = 'rows';
		else if (from === 'rows' && y < 0) to = 'header';
		else if (from === 'rows' && x > 0) to = 'detail';
		else if (from === 'detail' && x < 0) to = 'rows';
		if (!to) return false;
		const group = this.getChildren(true).find((c) => c.getAttribute('name') === to);
		if (!group) return false;
		this.setCursor(group, true);
		return true;
	}

	//render===================================================================

	private sortBy(key: SortKey): void {
		if (this.sortKey === key) this.sortAsc = !this.sortAsc;
		else {
			this.sortKey = key;
			this.sortAsc = true;
		}
		const keep = this.table?.activeId;
		this.requestUpdate();
		queueMicrotask(() => {
			if (keep) this.table?.selectById(keep);
		});
	}

	render() {
		const src = netSource();
		const rows = this.visible;

		return html`<div class="absolute inset-0 flex flex-col gap-4 px-10 py-8">
			<div class="flex shrink-0 items-baseline justify-between">
				<h1 class="text-[2.2rem] font-black tracking-wide">${t('Rooms')}</h1>
				<div class="text-[0.95rem] text-white/50">
					${t('Signed in as {{name}}', { name: src?.self()?.name ?? '—' })}
				</div>
			</div>

			${
				/* Above the table, on purpose: the table is always the last (and often longest) group,
				  so [Create room]/[Back] must never sit past a scroll-through of every row to reach. */ ''
			}
			<app-hori name="actions" .loopCursor=${false} class="block shrink-0">
				${
					/* A room directory lists rooms hosted on other machines and has nowhere to put a
					   new one — `caps.createRoom` is how a screen asks that rather than asking which
					   transport it is on. Locked rather than hidden: the row stays where the cursor
					   expects it and says why (§5, "lock, don't hide"). */ ''
				}
				<app-btn
					name="create"
					?lock=${!src?.caps().createRoom}
					help=${t2('Open a room of your own and wait for others.')}
					lockhelp=${t2('This is a directory of rooms hosted elsewhere — use Host a game to open one.')}
					@callback=${() => nav.toCreateRoom()}
					>${t('Create room')}</app-btn
				>
				${
					src?.caps().roomCodes
						? html`<app-btn
								name="code"
								?lock=${this.joining}
								lockhelp=${t2('Connecting to the room…')}
								help=${t2('Into a friend’s room, by the room code or the link they sent you.')}
								@callback=${() => !this.joining && joinByCode()}
								>${t('Join by room code')}</app-btn
							>`
						: ''
				}
				<app-btn help=${t2('Disconnect and return to the main menu.')} @callback=${this.back}
					>${t('Back')}</app-btn
				>
			</app-hori>

			${this.renderFilters()} ${this.renderStatus()}

			<div class="flex min-h-0 flex-1 gap-4">
				<div class="flex min-h-0 flex-1 flex-col rounded-xl border border-white/10 bg-black/25">
					${this.renderHeader()}
					<div class="min-h-0 flex-1">${this.renderBody(rows)}</div>
				</div>
				${this.renderDetail()}
			</div>
		</div>`;
	}

	private renderFilters() {
		// Filters read their value back off the element, so each is a plain uncontrolled control
		// whose `callback` only has to re-render — no parallel copy of the state to keep in step.
		//
		// Mode and region are app-dropdown, not app-select: this row is horizontal, and a
		// left/right-cycling select next to other controls eats the very presses that should
		// move the cursor to its neighbour — a gamepad user landing on "mode" could never reach
		// "region" beside it. Dropdown leaves left/right alone until confirm opens it (domgameui
		// AGENTS.md rule 6). app-select stays correct for a single field in a vertical list
		// (ConnectPanel, CreateRoomPanel) — it is this *row* that ruled it out here.
		const anyMode = t2('Any mode');
		const anyRegion = t2('Any region');
		return html`<app-hori name="filters" .loopCursor=${false} class="block shrink-0 text-[0.95rem]">
			<app-dropdown
				name="fmode"
				label=${t('Mode')}
				help=${t2('Show only rooms playing this mode.')}
				options=${[t(anyMode), ...MODES.map(modeLabel)].join(',')}
				@callback=${(e: CustomEvent) => {
					const v = e.detail.value as string;
					this.fMode = MODES.find((m) => modeLabel(m) === v) ?? '';
					this.requestUpdate();
				}}
			></app-dropdown>
			<app-dropdown
				name="fregion"
				label=${t('Region')}
				help=${t2('Show only rooms in this region.')}
				options=${[t(anyRegion), ...REGIONS.map(regionLabel)].join(',')}
				@callback=${(e: CustomEvent) => {
					const v = e.detail.value as string;
					this.fRegion = REGIONS.find((r) => regionLabel(r) === v) ?? '';
					this.requestUpdate();
				}}
			></app-dropdown>
			<app-check
				name="fopen"
				label=${t('Has room')}
				help=${t2('Hide rooms that are full or already playing.')}
				@callback=${(e: CustomEvent) => {
					this.fOpenOnly = e.detail.value as boolean;
					this.requestUpdate();
				}}
			></app-check>
			<app-check
				name="fnolock"
				label=${t('No lock')}
				help=${t2('Hide rooms that need a password or a friend.')}
				@callback=${(e: CustomEvent) => {
					this.fNoLock = e.detail.value as boolean;
					this.requestUpdate();
				}}
			></app-check>
			${this.renderDevScenario()}
		</app-hori>`;
	}

	/**
	 * M0 scaffolding: the three list states that cannot be *generated* — one room, no rooms, and
	 * the fetch failing — are the ones whose layouts are never seen until a player hits them, so
	 * they need a way to be looked at on purpose. Dev shells only; deleted with the fake source.
	 */
	private renderDevScenario() {
		const src = netSource() as FakeNetSource | null;
		if (!isDevShell() || !src || typeof (src as FakeNetSource).scenario !== 'string') return html``;
		const NAMES: Record<string, Scenario> = { Normal: 'normal', One: 'single', Empty: 'empty', Error: 'error' };
		return html`<app-dropdown
			name="fake"
			label="fake"
			help=${t2('Dev only: pretend the list is empty, has one room, or failed.')}
			options=${Object.keys(NAMES).join(',')}
			@callback=${(e: CustomEvent) => {
				src.scenario = NAMES[e.detail.value as string] ?? 'normal';
				void this.refresh();
			}}
		></app-dropdown>`;
	}

	private renderHeader() {
		// Same track list as a row (ROOM_COLS), so a heading always sits over its column.
		return html`<app-hori
			name="header"
			.loopCursor=${false}
			.template=${ROOM_COLS}
			class="block shrink-0 border-b border-white/10 px-3 py-2"
		>
			${COLUMNS.map(
				(c) =>
					html`<app-btn
						name=${c.key}
						variant="col"
						class="min-w-0"
						help=${t2('Sort by this column; press again to reverse.')}
						@callback=${() => this.sortBy(c.key)}
						>${t(c.label)}${this.sortKey === c.key ? (this.sortAsc ? ' ▲' : ' ▼') : ''}</app-btn
					>`
			)}
		</app-hori>`;
	}

	private renderBody(rows: RoomRow[]) {
		if (this.loading) return this.placeholder(t('Loading…'));
		if (this.error && this.rooms.length === 0) return this.placeholder(t(this.error), true);
		if (rows.length === 0)
			return this.placeholder(
				this.rooms.length === 0 ? t('No rooms yet — create one.') : t('No rooms match these filters.')
			);
		return html`<app-roomtable name="rows">
			${
				/* Keyed by room id: without this the 5-second re-fetch would hand DguParent a
				  brand-new set of elements and reset the cursor to the top every time. */ ''
			}
			${repeat(
				rows,
				(r) => r.id,
				(r) =>
					html`<app-roomrow
						data-key=${r.id}
						.room=${r}
						help=${t2('Press %confirm% to see this room’s details.')}
						@callback=${() => this.selectRoom(r.id)}
					></app-roomrow>`
			)}
		</app-roomtable>`;
	}

	/** What the list itself cannot say: that a room is being entered, or that the list is an old one. */
	private renderStatus() {
		if (this.joining)
			return html`<p class="shrink-0 animate-pulse text-[1rem] text-accent">${t('Connecting to the room…')}</p>`;
		if (this.error && this.rooms.length)
			return html`<p class="shrink-0 text-[1rem] text-amber-300">${t(this.error)}</p>`;
		return '';
	}

	private placeholder(text: string, bad = false) {
		return html`<div
			class="grid h-full place-items-center px-6 text-center text-[1.1rem] ${
				bad ? 'text-red-300' : 'text-white/40'
			}"
		>
			${text}
		</div>`;
	}

	private renderDetail() {
		const d = this.shown;
		const src = netSource();
		const check = d && src ? src.canJoin(d.room) : null;
		const blocked = check && !check.ok ? check.reason : null;
		// A password is not really a block — it is a question we can ask — so [Join] stays live
		// for it and locks for everything else.
		const lockhelp = this.joining ? t2('Connecting to the room…') : blocked ? BLOCK_TEXT[blocked] : '';
		const canPress = !this.joining && (!blocked || blocked === 'needPassword');

		return html`<div
			class="flex w-[24rem] shrink-0 flex-col gap-3 rounded-xl border border-white/10 bg-black/25 p-4"
		>
			${
				d
					? html`
							<div class="text-[1.25rem] font-bold leading-tight">${d.room.name}</div>
							<div class="text-[0.95rem] text-white/60">
								${t('Host')}: ${d.room.hostName} · ${regionLabel(d.room.region)}
							</div>
							<div class="grid grid-cols-2 gap-x-3 gap-y-1 text-[0.95rem] text-white/70">
								<span>${t('Mode')}</span><span class="text-right">${modeLabel(d.room.mode)}</span>
								<span>${t('Level')}</span><span class="text-right">${levelLabel(d.room.level)}</span>
								<span>${t('Players')}</span
								><span class="text-right tabular-nums">${d.room.members}/${d.room.maxMembers}</span>
							</div>
							<div class="min-h-0 flex-1 overflow-y-auto text-[0.95rem]">
								${
									/* No ping here — a round trip needs a connection, and browsing a room's
								  detail is not one. It appears in the waiting room once you have joined. */ ''
								}
								${d.members.length ? html`<div class="mb-1 text-white/40">${t('In this room')}</div>` : ''}
								${d.members.map(
									(m) => html`<div class="truncate py-0.5">${m.isHost ? '👑 ' : ''}${m.name}</div>`
								)}
							</div>
							<div class="text-[0.9rem] ${blocked ? 'text-amber-300' : 'text-white/40'}">
								${blocked ? t(BLOCK_TEXT[blocked]) : t('You can join this room.')}
							</div>
						`
					: html`<div class="grid flex-1 place-items-center text-white/35">${t('Select a room.')}</div>`
			}
			${
				d
					? html`<app-hori name="detail" .loopCursor=${false} class="block shrink-0">
							<app-btn
								name="join"
								?lock=${!canPress}
								help=${t2('Enter this room and wait for the host to start.')}
								lockhelp=${lockhelp}
								@callback=${this.join}
								>${t('Join')}</app-btn
							>
						</app-hori>`
					: ''
			}
		</div>`;
	}
}
register(RoomListScreen);
