// Owned component. Edit freely.
//
// The room list's two halves: the scrollable body (`app-roomtable`) and one row of it
// (`app-roomrow`).
//
// This is §13.2 option **B** — the table lives in the game, not in domgameui. The navigation it
// needs is a scroll container plus an `app-hori` header, and the cross-group routing is the
// same `moveBetweenGroups` pattern the main menu already proved out; a `DguTableContainer` in
// the library would be a second implementation of that with exactly one user. If a second game
// grows a table, promote this then.
//
// The cursor landing on a row (by gamepad *or* mouse hover — `DguControl` treats the two the
// same) is deliberately inert: it only highlights, the way any other list does. Both "show this
// room's detail" and "join it" are presses, not hovers, and they are two *different* presses —
// see RoomListScreen: a row press previews, the detail pane's own [Join] button joins.
import { DguScrollContainer, DguButton, register, html } from 'domgameui';
import { audio } from '../audio/AudioBus';
import { t } from '../i18n';
import { modeLabel, regionLabel } from '../net/catalog';
import type { RoomRow } from '../net/viewModel';
import { reactive } from './reactive';

/** Which column the list is sorted by. `'name'` is the resting state. */
export type SortKey = 'name' | 'host' | 'mode' | 'members' | 'region' | 'lock' | 'state';

export class RoomTable extends DguScrollContainer {
	static readonly tag = 'app-roomtable';

	connectedCallback(): void {
		this.style.display = 'flex';
		this.style.flexDirection = 'column';
		this.style.height = '100%';
		this.style.minHeight = '0';
		super.connectedCallback();
	}

	/** The room id under the cursor, or undefined when the list is empty. */
	get selectedId(): string | undefined {
		return (this.cursorChild as HTMLElement | undefined)?.dataset?.key;
	}

	/**
	 * Like {@link selectedId}, but only when the master cursor is *actually* sitting on that row
	 * right now — not merely a row this table remembers from an earlier visit. `cursorChild` is
	 * remembered structurally even while the real focus has moved to the filters, the header or
	 * the actions row, and reseating a merely-remembered row (`selectById`, below) reactivates
	 * it globally. A background refresh must never use that on a row nobody is actually looking
	 * at — that is the table reaching out and stealing the cursor back on its own initiative.
	 */
	get activeId(): string | undefined {
		const c = this.cursorChild as (HTMLElement & { activeAny?: boolean }) | undefined;
		return c?.activeAny ? c.dataset?.key : undefined;
	}

	/** Put the cursor back on a room by id — used after a re-fetch reorders or rebuilds rows. */
	selectById(id: string): boolean {
		const row = this.getChildren(true).find((c) => (c as HTMLElement).dataset?.key === id);
		if (!row) return false;
		this.setCursor(row, true);
		return true;
	}

	render() {
		return html`<div
			class="dgu-scroll-wrapper"
			style="flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;padding:.35rem .5rem"
		>
			<div class="flex flex-col gap-1">${this.content}</div>
		</div>`;
	}
}
register(RoomTable);

/**
 * One room, as a row of columns. The column widths are shared with the header by both using the
 * same grid template — a header that drifts out of step with its body is the classic failure
 * here, and one constant is cheaper than keeping two lists of widths honest.
 */
export const ROOM_COLS = 'minmax(0,1fr) 8rem 7rem 4.5rem 6rem 2.5rem 5.5rem';

export class RoomRowBtn extends DguButton {
	static readonly tag = 'app-roomrow';
	private _wasActive = false;

	/** The row's data. Set as a property (`.room=`), never as an attribute — and therefore
	 *  registered with `reactive` below, or a row whose player count moves under a cursor that is
	 *  somewhere else would keep painting the count it had when the cursor last left it. */
	declare room?: RoomRow;

	render() {
		const r = this.room;
		if (!r) return html``;
		const closed = !r.joinable;
		const lockIcon = r.lock === 'none' ? '' : r.lock === 'pw' ? '🔒' : r.lock === 'friend' ? '👥' : '🔒👥';
		return html`<div
			class="grid items-center gap-2 rounded-lg border px-3 py-2 text-[0.95rem] transition-all duration-150
				${
					this.activeAny
						? 'dgu-selected border-accent/70 bg-accent/15'
						: 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07]'
				}
				${closed ? 'opacity-45' : ''}"
			style=${`grid-template-columns:${ROOM_COLS}`}
		>
			${
				/* min-w-0 + truncate is the pair that actually clips: a grid item's default
				  min-width is auto, so a long name would push every other column off screen. */ ''
			}
			<span class="min-w-0 truncate text-left font-semibold" title=${r.name}>${r.name}</span>
			<span class="min-w-0 truncate text-left text-white/70" title=${r.hostName}>${r.hostName}</span>
			<span class="truncate text-left text-white/70">${modeLabel(r.mode)}</span>
			<span class="text-right tabular-nums ${r.members >= r.maxMembers ? 'text-white/40' : ''}"
				>${r.members}/${r.maxMembers}</span
			>
			<span class="truncate text-left text-white/60">${regionLabel(r.region)}</span>
			<span class="text-center" title=${lockIcon ? t('Locked') : ''}>${lockIcon}</span>
			<span class="truncate text-right text-white/60"
				>${r.state === 'playing' ? t('In match') : closed ? t('Full') : t('Waiting')}</span
			>
		</div>`;
	}

	protected updated() {
		if (this.activeAny && !this._wasActive) audio.se('select');
		this._wasActive = this.activeAny;
	}
}
reactive(RoomRowBtn, { room: undefined });
register(RoomRowBtn);
