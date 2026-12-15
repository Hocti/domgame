// **A seat is not a member.** One machine, one connection, one member — up to four seats.
//
// Room membership and participation are separate types. Three people on one PC and one on
// another is four players in a room with two members, and no amount of member-shaped state
// expresses that.
//
// So a seat lives inside its own machine's member data, under one key:
//
//     member.data.seats = '[{"pad":0,"team":"left",…},{"pad":2,…}]'
//
// which buys three things, none of them incidental:
//
//  1. **The server already enforces it.** `setSelfData` writes the caller's own member data and
//     nobody else's, so "only my machine may seat, unseat or edit my players" is not a convention
//     the screens have to remember — it is the transport's rule (see `viewModel.ts`).
//  2. **One code path.** Single player is one member with one seat, the couch is one member with
//     four, online is N members with one or more each. Character select renders *seats* and never
//     asks which of those it is looking at.
//  3. **Nothing new on the wire.** It is member data, which every peer already receives and every
//     adapter (dev server today, Steam later) already replicates.
//
// The cost is that a seat list is read-modify-written as a whole, and that is what {@link mySeats}
// is for — see its own comment.
import { ControlWrap } from 'controlwrap';
import type { Team } from '../game/types';
import type { MemberRow } from './viewModel';

/**
 * Seats in one match, humans and CPUs together. Four paddles is what the field has room for —
 * a game-rule limit, not a transport one, and deliberately not `room.maxMembers` (which counts
 * *machines*, and is the server's).
 */
export const MAX_SEATS = 4;

/** One seat, exactly as it travels in member data. Short keys: this is sent, not read. */
export type SeatData = {
	/**
	 * Which controller drives it — an index into `InputGroup.player` **on its own machine**, and
	 * meaningless on any other. A remote seat's `pad` is never read; it rides along only because
	 * it costs nothing and makes a captured member-data dump self-explanatory.
	 */
	pad: number;
	team: Team;
	/** Paddle length, 1–5. */
	len: number;
	/** The chosen character/colour. Absent = still choosing, which is a state the screens render. */
	color?: number;
	/** The swatch this seat's cursor is resting on while still choosing — everyone watches it. */
	hover?: number;
	edge?: number;
	ready: boolean;
};

/** A seat with everything the screens need to draw it and route to it. */
export type SeatRow = SeatData & {
	/**
	 * `${memberId}#${pad}` — unique in the room and stable for as long as the seat exists.
	 *
	 * Keyed on the controller rather than on the position deliberately: a seat's index shifts when
	 * someone earlier in the list stands up, and this id is the key of a rendered list a cursor is
	 * standing in. One controller drives at most one seat on its own machine (`parseSeats` drops
	 * any duplicate), so it identifies a seat exactly.
	 */
	id: string;
	memberId: string;
	/** Position in its own member's list. `0` is the machine's first seat. */
	index: number;
	/** On this machine, i.e. mine to edit. */
	isLocal: boolean;
	/** What to print above the column. */
	name: string;
	/** Its member is the room's host — the crown, and who may write room data. */
	isHostMember: boolean;
};

const isTeam = (v: unknown): v is Team => v === 'left' || v === 'right';

/** Tolerant on purpose: a member whose `seats` is missing or malformed has no seats, not an error. */
export function parseSeats(m: MemberRow): SeatData[] {
	let raw: unknown;
	try {
		raw = JSON.parse(m.data.seats ?? '[]');
	} catch {
		return [];
	}
	if (!Array.isArray(raw)) return [];
	const out: SeatData[] = [];
	for (const s of raw) {
		const seat = normalize(s as Partial<SeatData>);
		// One controller, one seat — {@link SeatRow.id} depends on it, and a list that says
		// otherwise is corrupt rather than interesting.
		if (out.some((o) => o.pad === seat.pad)) continue;
		if (out.push(seat) >= MAX_SEATS) break;
	}
	return out;
}

function normalize(s: Partial<SeatData>): SeatData {
	const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
	return {
		pad: num(s.pad) ?? -1,
		team: isTeam(s.team) ? s.team : 'left',
		len: num(s.len) ?? 2,
		color: num(s.color),
		hover: num(s.hover),
		edge: num(s.edge),
		ready: s.ready === true,
	};
}

export const encodeSeats = (list: readonly SeatData[]): string => JSON.stringify(list);

/**
 * Every seat in the room, in member order and then in each member's own order.
 *
 * Stable, which the seat row depends on: the columns are a keyed list a cursor stands in, so a
 * seat that changed position on every render would drag someone's cursor with it.
 */
export function roomSeats(
	members: readonly MemberRow[],
	override?: (m: MemberRow) => SeatData[] | undefined
): SeatRow[] {
	const out: SeatRow[] = [];
	for (const m of members) {
		const list = override?.(m) ?? parseSeats(m);
		list.forEach((s, index) => {
			out.push({
				...s,
				id: `${m.id}#${s.pad}`,
				memberId: m.id,
				index,
				isLocal: m.isSelf,
				name: seatName(m.name, index),
				isHostMember: m.isHost,
			});
		});
	}
	return out;
}

/**
 * A machine's second player is "Ann 2", not the controller's name.
 *
 * The couch used to print the device ("Xbox Controller"), which reads fine with everyone in one
 * room and not at all once the list is shared: three columns of hardware names on a remote machine
 * say nothing about who is holding them. The device is still shown, underneath, for local seats
 * only — there it answers the question it is actually good for, "which pad is this column".
 */
export const seatName = (memberName: string, index: number): string =>
	index === 0 ? memberName : `${memberName} ${index + 1}`;

/** The device driving a local seat, for the line under its name. '' when there is nothing to say. */
export const padName = (pad: number): string => {
	if (pad < 0) return '';
	try {
		return ControlWrap.getInstance().getName(pad) ?? '';
	} catch {
		// A controller that has since been unplugged is not worth taking a render down for.
		return '';
	}
};

/**
 * This machine's own seat list, held locally and written through.
 *
 * Why a local copy at all, when the room already replicates one: a seat list is read-modify-write
 * (one key holds the whole array), and online the write does not come back for a round trip. Two
 * people on one sofa moving at once — which is the entire point of having more than one seat —
 * would each read the array as it was *before* the other's change and write their own edit over
 * it. That is a lost update, and it is not a rare race: 100 ms of latency is dozens of frames.
 *
 * Local-first is sound precisely because of the rule this whole file rests on: **only this machine
 * ever writes this machine's seats**, so there is no remote edit to reconcile with and no conflict
 * a merge could resolve differently. The replicated copy is an echo, and everyone else's view of
 * us is one round trip behind — which is exactly as true of every other thing we send.
 *
 * Reset on connect/disconnect (`net/transport.ts`), because "my seats" belongs to a session.
 */
class MySeats {
	private list: SeatData[] | null = null;
	private roomId: string | null = null;

	/**
	 * Take up the seats this machine holds in `roomId`.
	 *
	 * Keyed on the room, so the list cannot outlive the thing it describes: leaving one room and
	 * joining another would otherwise carry the old roster into the new room's first render (and
	 * from there onto the wire). Re-entering the *same* room — the host's [Back] from the venue
	 * screen — keeps the local list, which is by then identical to its own echo anyway.
	 */
	enter(roomId: string, m: MemberRow | undefined): void {
		if (this.roomId === roomId && this.list) return;
		this.roomId = roomId;
		this.list = m ? parseSeats(m) : [];
	}

	get(): SeatData[] {
		return this.list ?? [];
	}

	/** Read the current list, or `undefined` when this machine has no local copy (i.e. a test). */
	peek(): SeatData[] | undefined {
		return this.list ?? undefined;
	}

	set(next: SeatData[]): SeatData[] {
		this.list = next.slice(0, MAX_SEATS);
		return this.list;
	}

	reset(): void {
		this.list = null;
		this.roomId = null;
	}
}

export const mySeats = new MySeats();
