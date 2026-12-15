// Character select. **The only one** — online rooms, single player and four controllers on one
// sofa all land here, because "who is in this match, what have they picked, are they ready" is
// one question with one answer.
//
// **The unit here is a seat, not a machine.** Three people on one PC and one on another is four
// players in a room with two members; a screen that drew one column per member could not show
// that, and until `net/seats.ts` existed the couch faked it by inventing extra *members* of a
// local-only room — something no remote transport can do. Now every column is a seat, seats live
// in their own machine's member data, and the three cases differ only in how many of them are
// local:
//
//   * **Single player** — one member, one seat, no server.
//   * **Couch** — one member, up to four seats, all local.
//   * **Online** — N members, each with one or more seats; the local ones are mine to edit and
//     every other is state to render, exactly as the waiting room renders a roster.
//
// Input routing follows from that and from nothing else: one local seat is one cursor (domgameui's
// ordinary single-participant path), two or more are two or more independent cursors, each in its
// own `app-partition` so nobody can wander into someone else's column. An unseated controller —
// a second pad, a second keyboard cluster — joins by pressing confirm, on the couch and online
// alike. That is the whole of "one PC can send more than one player into an online match".
//
// What's replicated, and by whom (server-enforced, not just convention — `setSelfData` only ever
// writes the caller's own member data, `setRoomData` rejects a non-host):
//   member data (each peer, own only): seats (JSON array — see net/seats.ts for the shape),
//                                        at (see net/roster.ts)
//   room data   (host only):           cpus (JSON array), countdownStart (epoch ms or absent),
//                                        phase ('charselect' → 'stageselect')
//
// Offline the last Ready starts the match. Online the host starts it, once everybody who joined is
// ready; a machine nobody joined from watches. The countdown that follows is host-authoritative:
// only the host's screen arms, cancels or commits it (a room with no other machine in it has none,
// and goes straight to venue select) by writing
// `countdownStart`/`phase`; every client, host included, only ever *reads* those two keys back
// and renders off them (see `tick()` and the `'room'` listener below). That keeps the number on
// screen identical everywhere modulo network latency, instead of N independently running timers
// drifting apart.
//
// **Every column is somewhere a cursor can go.** The seat row is one `app-hori` whose children
// are exactly the columns this participant may enter — their own seat, every CPU seat, every
// empty slot — and LB/RB (`prevTab`/`nextTab`, two keys of each keyboard seat) walk between
// them, wrapping. That is what makes the CPU roster reachable with nothing but a pad: adding a
// CPU is confirm on an empty column and removing one is cancel on its column, both of them
// ordinary cursor targets rather than hidden shoulder-button shortcuts. The shortcuts are gone —
// they were never wired to anything a player could discover, and a control nobody can find is not
// a control (see `input.ts`, which no longer maps them).
import {
	register,
	html,
	repeat,
	nowSelectable,
	UIMaster,
	withParticipant,
	currentParticipant,
	PRIMARY,
	type ParticipantId,
	type TemplateResult,
} from 'domgameui';
import { CANCEL, ControlWrap, L1R1, NO, YES, UDLR, type Input, type InputGroup } from 'controlwrap';
import type { Team } from '../game/types';
import { PALETTE, PALETTE_NAMES } from '../game/palette';
import { t, t2 } from '../i18n';
import { logLabel } from '../identity';
import { nav, routeRoomPhase } from '../app';
import { disconnect, isLocalSource, netSource } from '../net/transport';
import { audio } from '../audio/AudioBus';
// The CPU roster's shape and its one JSON room-data key live with the code that turns them into
// a match — this screen writes exactly what `matchConfigFrom` reads back.
import { parseCpus, type CpuSeat } from '../net/matchSetup';
import { MAX_SEATS, encodeSeats, mySeats, padName, roomSeats, type SeatData, type SeatRow } from '../net/seats';
import type { MemberRow, RoomRow } from '../net/viewModel';
import { AnimScreen } from './transitions';
import { atPatch, inMatch } from '../net/roster';
import { askToLeaveRoom, openRoomPanel } from '../net/roomPanel';
import { wireNetLifecycle, wireHostHandover } from './netLifecycle';
import { roomPanelLabel } from './roomPanelLabel';
import { StartHold } from './startHold';
import { shownCharacter } from '../components/CharStats';
import '../components';

const COUNTDOWN_SEC = 3;
const LEVELS = ['1', '2', '3', '4', '5'];
const EDGE_NONE = t2('None');

const asOptions = (keys: readonly string[]) => keys.map((k) => t(k)).join(',');
const fromOption = (keys: readonly string[], shown: string) => keys.find((k) => t(k) === shown) ?? keys[0];

/** The seat row, as much of a cursor parent as this screen needs to talk to. */
type SeatsRow = {
	getChildren(renew?: boolean): Element[];
	renewSelectable(): boolean;
	cursorChildFor(pid: ParticipantId): Element | undefined;
	setCursor(child: Element, autoActive?: boolean): void;
};

export class OnlineCharSelectScreen extends AnimScreen {
	static readonly tag = 'app-online-charselect';
	/**
	 * Rebuilt per visit, and — far more importantly — *destroyed* on the way out.
	 *
	 * `DguScreen` keeps screens mounted by default so a menu resumes cheaply, but this one holds a
	 * 150ms tick and four `NetSource` subscriptions. Kept mounted, it is never disconnected, so
	 * none of that is ever torn down: a second visit leaves the first screen's host tick still
	 * writing room data for a room nobody is looking at, and its lifecycle listeners still ready
	 * to open their own alert. Every visit would add another. There is also nothing here worth
	 * resuming — the whole screen is a render of `currentRoom()`.
	 */
	static suspendOnExit = false;

	private off: (() => void)[] = [];
	private nextCpuId = 1;
	/** Host only: which CPU seat my next colour-grid confirm writes to, instead of my own seat. */
	private pickingColorForCpu: number | null = null;
	private tickTimer: ReturnType<typeof setInterval> | undefined;
	private lastCountShown = -1;
	/** Set the moment the phase moves on, so nothing here acts on a screen already on its way out. */
	private leaving = false;
	/** Has `phase: 'charselect'` been observed at least once — see {@link checkPhase}. */
	private sawPhase = false;
	/** A host room-data write that has been sent but not yet echoed back — see {@link writeRoom}. */
	private roomWritePending = false;
	/** Has this visit's {@link arrive} run. */
	private arrived = false;
	/**
	 * Offline: has a roster of nothing but CPUs been sent off to the venue screen — the stand-in for
	 * the Ready nobody is there to press. Per visit, so that walking [Back] into this screen arrives
	 * un-armed rather than immediately bouncing out again. See {@link canStart}.
	 */
	private cpuOnlyArmed = false;
	/** start/escape: a tap opens the rules, a hold leaves the room. See `screens/startHold.ts`. */
	private readonly startHold = new StartHold();

	connectedCallback(): void {
		super.connectedCallback();
		const src = netSource();
		if (src) {
			this.off.push(
				src.on('members', () => {
					this.syncParticipants();
					this.requestUpdate();
				})
			);
			this.off.push(
				src.on('room', () => {
					this.checkPhase();
					this.requestUpdate();
				})
			);
			this.off.push(...wireNetLifecycle(src));
			this.off.push(...wireHostHandover(src));
		}
		const room = this.room?.room;
		// **Seeded from the room, not only from a later event** — see {@link checkPhase}. This screen
		// is reached *because* `phase` turned `'charselect'`, and that room event was handled by the
		// screen before it; this one subscribes afterwards and so never hears the write that created
		// it. Left to the subscription alone, `sawPhase` stayed false until the host happened to write
		// something else — and if the host left before it did, the rollback to the waiting room was
		// ignored and this machine sat in character select as the new host of a room whose phase had
		// been cleared, with everybody else waiting for it in a waiting room it never came back to.
		if (room?.data.phase === 'charselect') this.sawPhase = true;
	}

	protected firstUpdated(): void {
		this.arrive();
		this.syncParticipants();
		this.tickTimer = setInterval(() => this.tick(), 150);
	}

	async enterAni(): Promise<void> {
		await super.enterAni();
		if (this.isConnected && !this.leaving && this.localSeats.length === 0) this.focusOwnSlot();
	}

	disconnectedCallback(): void {
		if (this.tickTimer) clearInterval(this.tickTimer);
		this.tickTimer = undefined;
		for (const f of this.off) f();
		this.off = [];
		// Leave no cursors behind: a participant that outlives the screen that created it keeps a
		// slot in every later screen's multi-seat routing.
		for (const pid of this.seated) if (pid !== PRIMARY) UIMaster.instance.removeParticipant(pid);
		this.seated.clear();
		super.disconnectedCallback();
	}

	//state======================================================================

	private get room(): { room: RoomRow; members: MemberRow[] } | null {
		return netSource()?.currentRoom() ?? null;
	}

	/** My machine's member — one per machine, however many people are sitting at it. */
	private get me(): MemberRow | undefined {
		return this.room?.members.find((m) => m.isSelf);
	}

	private get isHost(): boolean {
		return this.me?.isHost === true;
	}

	/**
	 * Every seat on this screen, mine drawn from the local copy rather than from its echo. A machine
	 * still in the waiting room may carry the seats of the match it left; they are not here.
	 *
	 * That override is the whole of `mySeats`' reason to exist — see its comment in `net/seats.ts`:
	 * my own edits are visible the frame I make them, and two of my seats editing at once cannot
	 * lose each other's change to a round trip.
	 */
	private get seats(): SeatRow[] {
		const r = this.room;
		return r ? roomSeats(inMatch(r.members), (m) => (m.isSelf ? mySeats.peek() : undefined)) : [];
	}

	/** Its machine dropped off the network and is being waited for. */
	private isAway(seat: SeatRow): boolean {
		return this.room?.members.find((m) => m.id === seat.memberId)?.link === 'unstable';
	}

	private get localSeats(): SeatRow[] {
		return this.seats.filter((s) => s.isLocal);
	}

	private get cpus(): CpuSeat[] {
		return this.room ? parseCpus(this.room.room) : [];
	}

	/** Seats the field still has room for — the game's four paddles, minus humans and CPUs. */
	private freeSlots(): number {
		return Math.max(0, MAX_SEATS - this.seats.length - this.cpus.length);
	}

	//inviting a friend==========================================================

	/**
	 * May this machine pull up Steam's friend picker right now?
	 *
	 * **Not host-only.** A Steam lobby invite is `activateGameOverlayInviteDialog(lobbyId)`, which
	 * any *member* of the lobby may send — the lobby id is the whole of it, and every peer has it.
	 * Restricting the button to the host would only mean the three other people in the room have to
	 * ask them to press it.
	 *
	 * `topology === 'mesh'` is Steam: the relay's `invite()` hands back a room code rather than opening an overlay, so a
	 * button promising the friend picker must not appear there.
	 *
	 * Hidden rather than locked in the two cases where it would be a lie — a field with no seat
	 * left (or a lobby at its member cap) has nobody to invite, and during the countdown the roster
	 * is settled. This is the one control on the screen that is not a cursor stop, so there is no
	 * "you can see it and read why not" to preserve: a locked row nobody can select says nothing.
	 */
	private canInvite(): boolean {
		const caps = netSource()?.caps();
		if (!caps?.invite || caps.topology !== 'mesh') return false;
		const r = this.room;
		if (!r || this.leaving || this.countingDown()) return false;
		return this.freeSlots() > 0 && r.members.length < r.room.maxMembers;
	}

	/**
	 * The room's own controls, top right. Bare buttons: one opens Steam's overlay, which only a mouse
	 * can drive anyway, and the other names the key that does the same from any controller.
	 */
	private roomButtons() {
		if (isLocalSource()) return '';
		const button = (label: unknown, title: string, act: () => void) =>
			html`<button
				type="button"
				class="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-[0.9rem] text-white/80 transition-colors hover:bg-white/20 hover:text-white"
				title=${title}
				@click=${(e: Event) => {
					e.stopPropagation();
					act();
				}}
			>
				${label}
			</button>`;
		return html`<div class="absolute right-6 top-6 z-20 flex gap-2">
			${
				this.canInvite()
					? button(t('Invite friends'), t('Open the Steam overlay to invite a friend into this room.'), () =>
							this.openInvite()
						)
					: ''
			}
			${button(
				roomPanelLabel(),
				t('Who is here and how far away, voice chat, and leaving the room.'),
				openRoomPanel
			)}
		</div>`;
	}

	/** Open the transport's own invite surface. On Steam that is the overlay's friend list. */
	private openInvite(): void {
		audio.se('select');
		void netSource()
			?.invite()
			.catch((err: unknown) => console.error(`[${logLabel()}] could not open the Steam invite overlay:`, err));
	}

	/**
	 * More than one cursor on this machine, i.e. domgameui is routing per participant.
	 *
	 * Read from the registry rather than tracked separately, because it is *the* condition
	 * `UIMaster.frameUpdate` itself branches on: derive it from anything else and the two can
	 * disagree for a frame, which shows up as a press handled twice or not at all.
	 */
	private get multi(): boolean {
		return UIMaster.instance.participants.size > 1;
	}

	//my seats (setSelfData — the server enforces "own data only")================

	/** Write the whole list: local copy first (so the screen is never a round trip behind), then out. */
	private writeSeats(next: SeatData[]): void {
		mySeats.set(next);
		void netSource()?.setSelfData({ seats: encodeSeats(next) });
		this.requestUpdate();
	}

	/**
	 * Patch one of my seats, found by its controller — `pad` is the one field that identifies a
	 * seat without depending on its position, and positions shift when a seat in the middle stands
	 * up. `undefined` in the patch deletes the key, which is what `JSON.stringify` does with it
	 * anyway; that is how "I have no colour yet" is expressed.
	 */
	private updateSeat(seat: SeatRow | undefined, patch: Partial<SeatData>): void {
		if (!seat?.isLocal) return;
		const list = mySeats.get();
		const at = list.findIndex((s) => s.pad === seat.pad);
		if (at < 0) return;
		const next = [...list];
		next[at] = { ...next[at]!, ...patch };
		this.writeSeats(next);
	}

	/**
	 * Seat another controller on this machine — a second pad, another keyboard cluster.
	 *
	 * Identical online and off, which is the point of the whole seat model: it appends to *my*
	 * member's list, and my member is the only one that may write it.
	 */
	private joinSeat(pad: number): void {
		if (pad < 0 || !this.room || this.leaving || this.countingDown()) return;
		if (mySeats.get().some((s) => s.pad === pad)) return;
		if (this.freeSlots() <= 0) {
			audio.se('back'); // the field is full
			return;
		}
		const first = mySeats.get().length === 0;
		this.writeSeats([...mySeats.get(), this.newSeat(pad)]);
		audio.se('select');
		this.syncParticipants();
		// The machine's one cursor was standing on [Join]; its player has a character to pick now.
		if (first) this.afterRender(() => withParticipant(PRIMARY, () => this.focusGroup('colours')));
	}

	private newSeat(pad: number): SeatData {
		return { pad, team: this.balancedTeam(), len: 2, ready: false };
	}

	/**
	 * Stand up — **any** seat, the machine's first one included.
	 *
	 * It used to be that the first seat could not leave: cancel on it meant "leave the *room*",
	 * and once that became a hold (see {@link handleStart}) the press was left doing nothing at
	 * all, so player 1 was the one person in the room who could not un-join. There is nothing
	 * special about the first seat that makes it so — a machine with no seats is a machine
	 * watching, which is a state this screen already had to render (joining a room with no free
	 * slot lands there), and a roster of nothing but CPUs is a match, so the way back out of your
	 * own column is now the same press it is in everyone else's.
	 *
	 * The way back in is `openSlotColumn` — and, as ever, confirm on any controller with no seat.
	 */
	private leaveSeat(seat: SeatRow): void {
		const left = mySeats.get().filter((s) => s.pad !== seat.pad);
		this.writeSeats(left);
		audio.se('back');
		this.syncParticipants();
		if (left.length > 0) return;
		this.focusOwnSlot();
	}

	/**
	 * A machine with nobody seated has one cursor, and [Join] in its own slot is what it is for: in
	 * the colour grid, which a watcher may not use, no key would reach anything.
	 */
	private focusOwnSlot(): void {
		setTimeout(() => {
			if (!this.isConnected || this.leaving || !this.querySelector('[name=myslot]')) return;
			withParticipant(PRIMARY, () => {
				this.focusGroup('seats');
				this.focusColumn('[name=myslot]');
			});
		});
	}

	/**
	 * Tell the room this machine is on this screen now, with the seats it had — **un-ready, always**.
	 *
	 * Every route here is a re-decision (the host's [Back] from the venue screen, a match that
	 * ended), and a seat found as it was left greeted its player with their own finished "✓ Ready".
	 * The character stays as picked: reconsidering a rule or a venue should not cost it.
	 *
	 * Offline the player who opened the match is seated at once. Online nobody is: a machine plays
	 * when somebody at it presses confirm, and watches when nobody does.
	 *
	 * Retried from the tick, because the room may not be known yet when this screen first renders.
	 */
	private arrive(): void {
		const r = this.room;
		const me = this.me;
		if (this.arrived || !r || !me) return;
		this.arrived = true;
		mySeats.enter(r.room.id, me);
		const list = mySeats.get().map((s) => ({ ...s, ready: false }));
		if (list.length === 0 && isLocalSource()) list.push(this.newSeat(nav.localControllerIndex()));
		mySeats.set(list);
		void netSource()?.setSelfData({ ...atPatch('match'), seats: encodeSeats(list) });
		this.requestUpdate();
	}

	//domgameui participants (one per local seat)================================

	/** Participants this screen has registered with domgameui, by participant id. */
	private seated = new Set<ParticipantId>();

	/**
	 * A seat's cursor identity. The machine's first seat *is* the primary cursor, which is what
	 * keeps the one-seat case on domgameui's ordinary single-participant path — no multi-cursor
	 * machinery runs at all until a second person actually sits down.
	 */
	private pidOf(seat: SeatRow): ParticipantId {
		return seat.index === 0 ? PRIMARY : `seat-${seat.pad}`;
	}

	/** One domgameui participant per local seat — added when someone sits, removed when they leave. */
	private syncParticipants(): void {
		const uim = UIMaster.instance;
		const want = new Set<ParticipantId>();
		for (const s of this.localSeats) {
			const pid = this.pidOf(s);
			want.add(pid);
			if (this.seated.has(pid)) continue;
			uim.addParticipant({
				id: pid,
				label: s.name,
				color: s.color !== undefined ? (PALETTE[s.color] ?? '#fff') : '#fff',
				local: true,
				controllerIndex: s.pad,
			});
			this.seated.add(pid);
		}
		for (const pid of [...this.seated]) {
			if (want.has(pid)) continue;
			if (pid !== PRIMARY) uim.removeParticipant(pid);
			this.seated.delete(pid);
		}
		// One seat is served by the shared UI channel, which hears the main controller only.
		const only = this.localSeats.length === 1 ? this.localSeats[0]!.pad : -1;
		if (only >= 0) ControlWrap.getInstance().mainControllerIndex = only;
	}

	/**
	 * Whose input is being handled right now — the seat domgameui is currently routing.
	 *
	 * With one local seat the ambient id is `PRIMARY` and this is that seat; with several it is
	 * whichever one's button was pressed, set by `withParticipant` in {@link captureAllInput}.
	 */
	private acting(): SeatRow | undefined {
		const pid = currentParticipant();
		return this.localSeats.find((s) => this.pidOf(s) === pid);
	}

	//roster questions===========================================================

	/** Has this seat committed to a colour? Each column has two modes and this is the switch. */
	private isCommitted(seat: SeatRow | undefined): boolean {
		return seat?.color !== undefined;
	}

	/**
	 * Ready means **done**: nothing in this seat can be touched again until it is taken back.
	 *
	 * Not a cosmetic dim. Ready is the flag `canStart()` counts and the countdown is already
	 * running against — a player who can still slide their length or walk their cursor into the
	 * CPU roster after saying "I am set" is editing a match that everyone else believes is
	 * settled. So the seat's controls go `lock`, the cursor is pinned to the Ready button itself
	 * (`Btn.trap` — the only place a move can be refused, see that file), and cancel is the single
	 * thing that still does anything. Every write path checks this too, because a mouse never has
	 * to move a cursor to reach a control.
	 */
	private seatFrozen(seat: SeatRow | undefined): boolean {
		return seat?.ready === true;
	}

	private teamCount(team: Team): number {
		let n = 0;
		for (const s of this.seats) if (s.team === team) n++;
		for (const c of this.cpus) if (c.team === team) n++;
		return n;
	}

	private balancedTeam(): Team {
		return this.teamCount('left') <= this.teamCount('right') ? 'left' : 'right';
	}

	/** Both sides manned, by anyone — a human or a CPU. What a match needs to be playable. */
	private teamsFilled(): boolean {
		if (this.seats.length + this.cpus.length < 2) return false;
		return this.teamCount('left') >= 1 && this.teamCount('right') >= 1;
	}

	/** Is this the last seat in the room still to ready up? Everyone before them may still move. */
	private isLastUnready(seat: SeatRow): boolean {
		return !seat.ready && this.seats.every((s) => s.id === seat.id || s.ready);
	}

	/**
	 * Why this seat may not ready up yet, or '' when it may. The text is the lockhelp.
	 *
	 * **A character first.** `canStart()` counts a colour from every seat, so a seat that is ready
	 * without one is a match that can never begin — and this was reachable, because a mouse lands
	 * on any control directly. A pad or a keyboard cannot do it (the cursor is held in the colour
	 * grid until something is committed — see `moveBetweenGroups`), which is exactly why it went
	 * unnoticed: the guard was in the *navigation* rather than in the action. That produced two
	 * separate reports at once — everyone showing `✓ Ready` with no countdown ever arriving, and a
	 * "ready" seat whose character carried on following the mouse around the grid (an uncommitted
	 * seat broadcasts its cursor; see `reportHovers`).
	 *
	 * **Then a playable roster.** Only reachable when there is nobody to be opposite to at all —
	 * one seat, no CPU. With anyone else in the room {@link forcedTeam} has already moved this seat
	 * to the empty side. Refused *visibly* in both cases: the button locks and says which of the
	 * two it is, rather than being pressable and then silently arming nothing.
	 */
	private readyBlock(seat: SeatRow): string {
		if (seat.ready) return ''; // taking it back is always allowed
		if (!this.isCommitted(seat)) return t2('Pick a character first.');
		if (!this.isLastUnready(seat)) return '';
		if (this.teamsFilled() || this.needsOpponent()) return '';
		return t2('Both sides need a player or a CPU before the last seat can be ready.');
	}

	/** One player and nothing else in the field: online, starting fills the other side with a CPU. */
	private needsOpponent(): boolean {
		return !isLocalSource() && this.seats.length === 1 && this.cpus.length === 0;
	}

	private readyBlocked(seat: SeatRow): boolean {
		return this.readyBlock(seat) !== '';
	}

	/**
	 * The team this seat is **required** to take, or `undefined` when it may pick freely.
	 *
	 * A match needs somebody on both sides, and the seat that has to provide it is the last one
	 * still to ready up — everyone before them can still move themselves. Until now that seat was
	 * merely *refused* (`readyBlocked`): Ready locked, said why, and left the player to work out
	 * that the fix was to walk back up into the team row. Moving them is the better answer, and it
	 * also closes the hole the refusal left open.
	 *
	 * **That hole is the "everyone readied and the countdown never came" bug.** Two machines seat
	 * themselves in the same instant, each running `balancedTeam()` before the other's seat has
	 * crossed the wire, so both land on `'left'`; then both press Ready inside one round trip, so
	 * neither is ever "the last one" and neither is ever refused. The room ends up all-ready with an
	 * empty right side — `canStart()` false forever, no countdown, and nothing on screen saying so.
	 * Forcing the team fixes the ordinary path; {@link stuckSeat} unsticks the raced one.
	 */
	private forcedTeam(seat: SeatRow): Team | undefined {
		if (!this.isLastUnready(seat)) return undefined;
		// The roster *without* this seat. Both sides manned, or neither: nothing to force — the
		// second case is "alone in the room", where no team makes the match playable and Ready is
		// blocked outright instead.
		const left = this.teamCount('left') - (seat.team === 'left' ? 1 : 0);
		const right = this.teamCount('right') - (seat.team === 'right' ? 1 : 0);
		if (left > 0 && right === 0) return 'right';
		if (right > 0 && left === 0) return 'left';
		return undefined;
	}

	/**
	 * The seat that has to give when the roster is *already* stuck — everyone ready, one side empty.
	 *
	 * Only the race above gets here, and getting out of it needs no negotiation: every peer picks
	 * the same seat without asking, because `roomSeats` is one stable order derived from replicated
	 * state, and only that seat's own machine acts on the answer (`setSelfData` cannot do
	 * otherwise). The last seat is as good a choice as any and is the one that most recently
	 * changed the room.
	 */
	private stuckSeat(): SeatRow | undefined {
		if (this.teamsFilled()) return undefined;
		if (this.seats.length + this.cpus.length < 2) return undefined; // not stuck, just empty
		if (!this.seats.every((s) => s.ready)) return undefined; // the ordinary path still applies
		return this.seats[this.seats.length - 1];
	}

	private freeColor(exceptSeatId?: string, exceptCpuId?: number): number {
		for (let i = 0; i < PALETTE.length; i++) if (!this.isTaken(i, exceptSeatId, exceptCpuId)) return i;
		return 0;
	}

	private isTaken(i: number, exceptSeatId?: string, exceptCpuId?: number): boolean {
		for (const s of this.seats) if (s.id !== exceptSeatId && s.color === i) return true;
		for (const c of this.cpus) if (c.id !== exceptCpuId && c.colorIdx === i) return true;
		return false;
	}

	/** Is every seat done, with a match to play? Read from the replicated data, not from the controls. */
	private canStart(): boolean {
		if (!this.teamsFilled()) return false;
		// CPU against CPU: there is no Ready anywhere to count, so it is sent off by hand.
		if (this.seats.length === 0) return !isLocalSource() || this.cpuOnlyArmed;
		return this.seats.every((s) => s.ready && s.color !== undefined && !this.isAway(s));
	}

	//the host's start (online)==================================================
	//
	// Offline the last Ready *is* the start. Online the host decides when: whoever has joined must be
	// ready, and a machine nobody joined from is not waited for — it watches.

	/** What the host is still waiting for, or '' when it may start. Translated. */
	private startProblem(): string {
		const seats = this.seats;
		if (seats.length === 0) return this.teamsFilled() ? '' : t('Nobody has joined yet.');
		const busy = seats.filter((s) => !s.ready || s.color === undefined || this.isAway(s));
		if (busy.length > 0) return t('Waiting for {{who}}…', { who: busy.map((s) => s.name).join(', ') });
		return this.teamsFilled() || this.needsOpponent() ? '' : t('Both sides need a player or a CPU.');
	}

	private mayStart(): boolean {
		return this.isHost && !isLocalSource() && !this.countingDown() && this.startProblem() === '';
	}

	private start(): void {
		const r = this.room;
		if (!r || !this.mayStart()) return;
		const patch: Record<string, string | null> = {};
		if (this.needsOpponent()) patch.cpus = JSON.stringify([this.newCpu()]);
		// The clock is for the other machines: their last moment to take a Ready back.
		if (r.members.length > 1) patch.countdownStart = String(Date.now());
		else patch.phase = 'stageselect';
		audio.se('select');
		this.writeRoom(patch);
	}

	//seat edits=================================================================

	// Every one of these refuses a frozen seat, and every one of them refuses a running countdown.
	// The `lock` in the render is what a player *sees* and the input gate in `seatInput` is what a
	// pad and a keyboard hit; this is what actually holds, because a mouse click reaches a control
	// without the cursor ever having had to walk there — and the countdown sheet that covers those
	// controls is a fact about the page, not about the code (root AGENTS.md rule 15).
	//
	// Withdrawing a Ready is the one edit the countdown still allows, and it does not come through
	// here: `abortCountdown` writes it directly, because it *is* the way to stop the clock.
	private setTeam(seat: SeatRow, team: Team): void {
		if (this.countingDown() || this.seatFrozen(seat)) return;
		this.updateSeat(seat, { team });
	}
	private setLen(seat: SeatRow, v: number): void {
		if (this.countingDown() || this.seatFrozen(seat)) return;
		this.updateSeat(seat, { len: v });
	}
	private setEdge(seat: SeatRow, idx: number | undefined): void {
		if (this.countingDown() || this.seatFrozen(seat)) return;
		this.updateSeat(seat, { edge: idx });
	}
	private toggleReady(seat: SeatRow): void {
		if (this.countingDown() || this.readyBlocked(seat)) return;
		this.updateSeat(seat, { ready: !seat.ready });
	}

	/**
	 * Keep both sides of the field manned — the one roster rule no player may end up on the wrong
	 * side of. Runs on the tick, over my own seats only, because it is a decision recomputed from
	 * replicated state rather than an event: the seat it applies to changes whenever *anyone*
	 * readies, un-readies, joins or leaves, and none of those are my machine's own doing.
	 *
	 * Two rules, in order. First {@link forcedTeam}: the last seat still to ready up moves to the
	 * empty side, and its team row locks there (see `myColumn`) so the move cannot be walked back
	 * into the deadlock it just left. Then {@link stuckSeat}, for a roster that got there anyway —
	 * that seat's ready flag comes off with the move, so its player sees the switch and confirms it
	 * rather than being marched into a match on a side they never chose.
	 */
	private enforceTeams(): void {
		if (!this.room || this.leaving) return;
		for (const s of this.localSeats) {
			const want = this.forcedTeam(s);
			if (want && s.team !== want) {
				this.updateSeat(s, { team: want });
				return; // one write per tick; the next recomputes from what actually landed
			}
		}
		const stuck = this.stuckSeat();
		if (!stuck?.isLocal) return;
		this.updateSeat(stuck, { team: this.teamCount('left') === 0 ? 'left' : 'right', ready: false });
	}

	//host actions (setRoomData — server rejects a non-host)====================

	private writeCpus(list: CpuSeat[]): void {
		if (this.countingDown()) return; // the roster is settled — see the seat edits above
		void netSource()?.setRoomData({ cpus: JSON.stringify(list) });
	}

	/**
	 * Confirm on an empty column. The seat it fills is the one the cursor is standing in, and the
	 * cursor follows the CPU that appears there — so the very next press (cancel) undoes it, which
	 * is the whole of "an empty slot is a toggle".
	 */
	private addCpu(): void {
		if (!this.isHost || this.freeSlots() <= 0) return;
		const cpu = this.newCpu();
		this.writeCpus([...this.cpus, cpu]);
		this.afterRender(() => this.focusColumn(`[data-cpu-id="${cpu.id}"]`));
	}

	private newCpu(): CpuSeat {
		const id = Math.max(this.nextCpuId, ...this.cpus.map((c) => c.id + 1));
		this.nextCpuId = id + 1;
		return { id, team: this.balancedTeam(), colorIdx: this.freeColor(undefined, id), cpuLevel: 3 };
	}

	/** Cancel on a CPU column — it goes back to being the empty slot it was, cursor included. */
	private removeCpu(id: number): void {
		if (!this.isHost) return;
		if (!this.cpus.some((c) => c.id === id)) return;
		const at = this.columnIndex();
		this.writeCpus(this.cpus.filter((c) => c.id !== id));
		if (this.pickingColorForCpu === id) this.pickingColorForCpu = null;
		this.afterRender(() => this.focusColumnAt(at));
	}
	private setCpuLevel(id: number, v: number): void {
		if (!this.isHost) return;
		this.writeCpus(this.cpus.map((c) => (c.id === id ? { ...c, cpuLevel: v } : c)));
	}
	private setCpuTeam(id: number, team: Team): void {
		if (!this.isHost) return;
		this.writeCpus(this.cpus.map((c) => (c.id === id ? { ...c, team } : c)));
	}
	private startPickForCpu(id: number): void {
		if (!this.isHost) return;
		this.pickingColorForCpu = id;
		const grid = this.querySelector('app-grid[name=colours]') as unknown as {
			autoFindCursor(selectFirst?: boolean, autoActive?: boolean): void;
		} | null;
		grid?.autoFindCursor(true, true);
		this.requestUpdate();
	}

	//colour grid (shared — anyone's cursor may land here)=======================

	private pickColor(i: number): void {
		const actor = this.acting();
		if (this.pickingColorForCpu !== null) {
			if (this.countingDown()) return;
			const cpuId = this.pickingColorForCpu;
			if (this.isTaken(i, undefined, cpuId)) return;
			this.writeCpus(this.cpus.map((c) => (c.id === cpuId ? { ...c, colorIdx: i } : c)));
			this.pickingColorForCpu = null;
			this.requestUpdate();
			// Back where the pick started, not left stranded in the grid — the same rule cancel
			// follows (`seatCancel`) and the same one a player's own commit follows below.
			this.focusGroup('seats');
			this.afterRender(() => this.focusColumn(`[data-cpu-id="${cpuId}"]`));
			return;
		}
		if (!actor || this.countingDown() || this.seatFrozen(actor) || this.isTaken(i, actor.id)) return;
		// Committing clears the hover: my cursor is leaving the grid, so the "still choosing"
		// marker other players see must go with it, in the same write.
		this.updateSeat(actor, { color: i, hover: undefined });
		// Decided ⇒ out of the grid. Doing it here rather than letting the player walk down keeps
		// the two modes honest: while I am in the grid I have not chosen, and once I have chosen
		// the grid is not somewhere my cursor can be.
		this.focusGroup('seats');
	}

	/**
	 * Tell everyone which swatch each of my still-choosing seats is resting on.
	 *
	 * Half of what makes this a *shared* screen: the others do not just find out what I picked,
	 * they watch me deliberate, which is the part that makes a lobby feel occupied.
	 *
	 * Asked of the grid rather than reported by a swatch callback, because a swatch only knows
	 * that it is active, not for whom — and with several cursors "someone is on it" is not an
	 * answer. One implementation for one local seat and for four, which is also why it lives on
	 * the tick instead of on a hover event.
	 */
	private reportHovers(): void {
		const local = this.localSeats;
		if (local.length === 0) return;
		const grid = this.querySelector('app-grid[name=colours]') as unknown as {
			cursorChildFor(pid: ParticipantId): Element | undefined;
		} | null;
		if (!grid) return;
		const swatches = [...this.querySelectorAll('app-grid[name=colours] app-colorswatch')];
		for (const s of local) {
			// Two states mean "this seat has stopped choosing", and both must stop the broadcast.
			// `seatFrozen` is not redundant with `isCommitted`: it is the guard that is about the
			// *decision* rather than about the colour, and reading only the colour is what let a
			// "✓ Ready" seat go on advertising a cursor that a mouse was dragging across the grid.
			if (this.isCommitted(s) || this.seatFrozen(s)) continue;
			// The host borrowing the grid to colour a CPU is not deliberating over their own seat.
			if (this.pickingColorForCpu !== null && this.pidOf(s) === PRIMARY) continue;
			const child = grid.cursorChildFor(this.pidOf(s));
			const i = child ? swatches.indexOf(child as Element) : -1;
			const next = i < 0 ? undefined : i;
			if (s.hover !== next) this.updateSeat(s, { hover: next });
		}
	}

	/** Undo the commitment: back to choosing, on the very swatch just given up — landing anywhere
	 *  else would make Cancel read as "and also move my cursor somewhere I did not ask for". */
	private uncommit(seat: SeatRow): void {
		const back = seat.color;
		this.updateSeat(seat, { color: undefined, hover: back });
		if (back !== undefined && this.focusSwatch(back)) return;
		this.focusGroup('colours');
	}

	private focusGroup(name: string): void {
		const group = this.getChildren(true).find((c) => c.getAttribute('name') === name);
		if (group) this.setCursor(group, true);
	}

	//the seat row (one column per cursor stop)=================================
	//
	// `app-hori[name=seats]` is a cursor parent whose children *are* the columns — my own seats,
	// every CPU seat, every empty slot. Nothing else in the row is a `UIChild`: another machine's
	// read-only column is a plain `div`, so it contributes nothing to walk past, and one of my own
	// neighbours' columns is an `app-partition` that `nowSelectable` already refuses for this
	// participant. So "the columns I may stand in" is simply the row's own child list, filtered —
	// no parallel model of the layout to keep in step with the render.

	private seatsRow(): SeatsRow | null {
		return this.querySelector('app-hori[name=seats]') as unknown as SeatsRow | null;
	}

	/**
	 * The columns the *ambient* participant may enter, in the order they are drawn.
	 *
	 * `renewSelectable()` first because a container answers `nowSelectable` with its own
	 * `cursorSelectable` flag, and that flag starts false and is only ever raised by this call —
	 * which normally happens on the way through `DguParent.captureInput`. Reading the row without
	 * it says every column is closed until someone has already navigated inside it once.
	 */
	private openColumns(row: SeatsRow): Element[] {
		const children = row.getChildren(true);
		row.renewSelectable();
		return children.filter((c) => nowSelectable(c));
	}

	/** Where in that list this participant is standing, or -1 when they are not in the row. */
	private columnIndex(): number {
		const row = this.seatsRow();
		const at = this.cursorColumn();
		return row && at ? this.openColumns(row).indexOf(at) : -1;
	}

	/**
	 * The column this participant is standing in *right now*.
	 *
	 * Guarded on the screen's own cursor being in the row, because the row remembers a slot per
	 * participant whether or not they are looking at it — without the guard, cancel in the colour
	 * grid would delete the CPU whose column the player last visited.
	 */
	private cursorColumn(): Element | undefined {
		if (this.cursorChild?.getAttribute('name') !== 'seats') return undefined;
		return this.seatsRow()?.cursorChildFor(currentParticipant());
	}

	/**
	 * LB/RB walk the row — the only way a pad or a keyboard reaches a CPU or empty column.
	 *
	 * Wraps, deliberately: four columns on a line have no "end", and a walk that stopped dead at
	 * the last one would make the far side of the row a two-press journey in one direction and a
	 * three-press one in the other for no reason a player could see.
	 */
	private switchColumn(dir: number): boolean {
		const row = this.seatsRow();
		if (!row || this.cursorChild?.getAttribute('name') !== 'seats') return false;
		const open = this.openColumns(row);
		if (open.length < 2) return false;
		const at = this.columnIndex();
		const next = open[(((at < 0 ? 0 : at + dir) % open.length) + open.length) % open.length]!;
		row.setCursor(next, true);
		return true;
	}

	private focusColumn(selector: string): void {
		const row = this.seatsRow();
		const col = row && this.openColumns(row).find((c) => c.matches(selector));
		if (row && col) row.setCursor(col, true);
	}

	/** Land on the column now sitting at `index` — what removing a CPU wants: the slot it left. */
	private focusColumnAt(index: number): void {
		const row = this.seatsRow();
		if (!row || index < 0) return;
		const open = this.openColumns(row);
		const col = open[Math.min(index, open.length - 1)];
		if (col) row.setCursor(col, true);
	}

	/**
	 * Run `fn` once the room write that just happened has been rendered.
	 *
	 * A timer, because that is what the render is: `requestUpdate` batches into a microtask, so a
	 * `setTimeout(0)` scheduled now runs after it. And re-opened under the *captured* participant —
	 * the ambient id is one module-level variable and cannot be trusted to survive a timer, exactly
	 * as `DguParent.updated()` documents.
	 */
	private afterRender(fn: () => void): void {
		const pid = currentParticipant();
		setTimeout(() => {
			if (this.isConnected && !this.leaving) withParticipant(pid, fn);
		});
	}

	/** Put the cursor on one particular swatch. False when the grid has not rendered it. */
	private focusSwatch(i: number): boolean {
		const swatch = this.querySelectorAll('app-grid[name=colours] app-colorswatch')[i];
		if (!swatch) return false;
		// A registered `app-colorswatch` *is* a UIChild (it extends DguButton); the cast is only
		// because `querySelectorAll` hands back a plain `Element`.
		this.setCursor(swatch as unknown as Parameters<typeof this.setCursor>[0], true);
		return true;
	}

	//host-authoritative countdown===============================================

	private tick(): void {
		if (this.leaving) return;
		this.arrive();
		this.reportHovers();
		this.enforceTeams();
		if (this.isHost) this.hostTick();
		this.checkCountdownDisplay();
	}

	/**
	 * One host room-data write in flight at a time.
	 *
	 * A write is not visible in `currentRoom()` until the server echoes it back, and `hostTick`
	 * runs every 150ms — so on any link slower than that (i.e. any real one) the host would arm
	 * the countdown again on the next tick, and again, each time stamping a fresh `Date.now()`.
	 * A countdown that restarts every 150ms never reaches zero. Dropping the extra writes rather
	 * than queueing them is right: the next tick recomputes the same decision from fresh state.
	 */
	private writeRoom(patch: Record<string, string | null>): void {
		if (this.roomWritePending) return;
		const p = netSource()?.setRoomData(patch);
		if (!p) return;
		this.roomWritePending = true;
		void p.finally(() => {
			this.roomWritePending = false;
		});
	}

	/** Only the host writes `countdownStart`/`phase` — see this file's header. Guarded to
	 *  `phase === 'charselect'`: once the phase has moved on this screen is on its way out, and the
	 *  roster it would judge has not changed. */
	private hostTick(): void {
		const r = this.room;
		if (!r || r.room.data.phase !== 'charselect') return;
		const start = r.room.data.countdownStart;
		const ready = this.canStart();
		if (start === undefined) {
			if (ready && isLocalSource()) this.writeRoom({ phase: 'stageselect' });
		} else if (!ready) this.writeRoom({ countdownStart: null });
		else if (Date.now() - Number(start) >= COUNTDOWN_SEC * 1000)
			this.writeRoom({ phase: 'stageselect', countdownStart: null });
	}

	/**
	 * Is the match counting down right now?
	 *
	 * Read from the replicated key rather than from `lastCountShown`, which is only what the last
	 * 150 ms tick painted: the gate has to close on the *arrival* of `countdownStart`, not up to a
	 * tick later, or a press can still land in the gap.
	 */
	private countingDown(): boolean {
		return this.room?.room.data.countdownStart !== undefined;
	}

	/**
	 * The one thing the countdown still listens to. It un-readies whoever pressed it, which is what
	 * actually stops the clock — the host cancels `countdownStart` the moment `canStart()` goes
	 * false, so this is the same "I am not ready" everybody else already understands. A host that
	 * plays no seat has no Ready to take back, and stops the clock itself.
	 */
	private abortCountdown(seat: SeatRow | undefined): boolean {
		if (!seat) {
			if (this.isHost) this.writeRoom({ countdownStart: null });
			return true;
		}
		this.updateSeat(seat, { ready: false });
		audio.se('back');
		return true;
	}

	/** Every client, including the host, only *renders* off `countdownStart` — see file header. */
	private checkCountdownDisplay(): void {
		const start = this.room?.room.data.countdownStart;
		if (start === undefined) {
			if (this.lastCountShown !== -1) {
				this.lastCountShown = -1;
				this.requestUpdate();
			}
			return;
		}
		const remain = COUNTDOWN_SEC - (Date.now() - Number(start)) / 1000;
		const shown = Math.max(0, Math.ceil(remain));
		if (shown !== this.lastCountShown) {
			this.lastCountShown = shown;
			this.requestUpdate();
		}
	}

	/** Reactive, and therefore once: `'room'` fires again for every later room-data write (the host's
	 *  venue cursor alone sends one per hover), and each of those repeats says "phase is
	 *  stageselect" just as truthfully as the write that actually moved it. */
	private checkPhase(): void {
		if (this.leaving) return;
		const phase = this.room?.room.data.phase;
		if (phase === 'charselect') this.sawPhase = true;
		if (phase === 'stageselect') {
			this.leaving = true;
			routeRoomPhase('characters', phase, undefined, nav);
			return;
		}
		// No phase at all: the room was rolled back to a lobby because its host left mid-selection
		// (`netLifecycle.wireHostHandover`). Guarded on having seen the phase first, because a
		// client can arrive here a beat *before* the write that set it — reacting to that would
		// send everyone straight back out of a match that was starting normally.
		if (phase === undefined && this.sawPhase && !isLocalSource()) {
			this.leaving = true;
			routeRoomPhase('characters', phase, undefined, nav);
		}
	}

	//input======================================================================

	/**
	 * One local seat: the merged UI channel, domgameui's ordinary single-cursor path.
	 *
	 * Silent as soon as there are two, where every press has to be attributed to a *seat* before
	 * it means anything — see {@link captureAllInput}. domgameui calls both entry points on the
	 * single-participant path, so without this guard one seat would act on every press twice.
	 */
	/**
	 * What this screen accepts, in its own words — the rows underneath say `Confirm`, and here
	 * that press means five different things depending on which seat it lands on.
	 *
	 * In `multi` the bar draws one of these per seat, each naming that seat's own keys and
	 * sending clicks as that seat's input. The list this replaced was written at the navigation
	 * site and could only ever show one device's buttons, so it hardcoded a pad's A *and* a
	 * keyboard's F side by side and hoped the reader knew which was theirs.
	 */
	getHints() {
		return [
			{ action: 'confirm' as const, label: t2('Join / Pick / Ready / Add CPU') },
			{ action: 'cancel' as const, label: t2('Undo / Leave seat / Remove CPU') },
			// Not a CPU shortcut any more (see input.ts) — it moves the cursor between the seat
			// columns, which is what makes the CPU and empty ones reachable from a pad.
			{ action: ['prevTab' as const, 'nextTab' as const], label: t2('Move between seats') },
			// One key, two gestures — see `screens/startHold.ts`. Spelled out because a hold is
			// not something a player finds by pressing things.
			{ action: 'escape' as const, label: t2('Match rules · hold to leave') },
		];
	}

	captureInput(ip: Input): boolean {
		if (this.multi) return false;
		return this.seatInput(ip, this.localSeats[0]);
	}

	/**
	 * Every controller on this machine, read from its own channel.
	 *
	 * Two jobs, and the split between them is what lets anyone join at any time: a controller with
	 * no seat can do exactly one thing here — sit down — and a controller with one is evaluated as
	 * the seat that made the press. `withParticipant` is what lets the rest of the screen stay
	 * unchanged: every cursor read, every `setCursor`, every `currentParticipant()` inside the
	 * handler resolves against the seat whose button was pressed.
	 */
	captureAllInput(ips: InputGroup): boolean {
		const r = this.room;
		if (!r || this.leaving) return false;
		if (this.handleStart(ips)) return true;
		const multi = this.multi;
		let used = false;
		for (const key in ips.player) {
			const pad = Number(key);
			const ip = ips.player[pad];
			if (!ip) continue;
			const seat = this.localSeats.find((s) => s.pad === pad);
			if (!seat) {
				// Unseated: joining is the only thing this controller can do, and it is also what
				// creates the participant slot everything else needs. Not during the countdown —
				// a seat appearing there would silently abort a match everyone already agreed to.
				if (YES(ip) && !this.countingDown()) {
					this.joinSeat(pad);
					used = true;
				}
				continue;
			}
			// A seated controller on the single-cursor path is already being served by
			// `captureInput` above, off the merged channel.
			if (!multi) continue;
			withParticipant(this.pidOf(seat), () => this.seatInput(ip, seat));
			used = true;
		}
		return used;
	}

	/**
	 * start / escape: **tap opens the match rules, hold leaves the room.**
	 *
	 * Leaving is a hold because it is the one thing on this screen that cannot be taken back — it
	 * drops you out of a room other people are waiting in — and because the tap had to become
	 * something: the rules are no longer a step on the way here (`RulesModal`'s header), so this is
	 * the only way to reach them. Cancel keeps meaning the small, local undo it always meant (give
	 * back a CPU, un-ready, un-pick), which is why it is no longer also the way out.
	 *
	 * Everyone may open the rules: guests move advisory cursors there, while the host alone can
	 * commit the room data. A host-only entry point would make the shared suggestions impossible.
	 */
	private handleStart(ips: InputGroup): boolean {
		const g = this.startHold.update(ips);
		if (g === 'hold') {
			this.startHold.reset();
			this.leave();
			return true;
		}
		if (g !== 'tap') return false;
		this.startHold.reset();
		audio.se('select');
		nav.toRulesModal();
		return true;
	}

	/**
	 * One seat's frame of input. Shared by both paths; `seat` is whose it is.
	 *
	 * Cancel is read as a stack, innermost first: give the CPU I am standing on back, else take my
	 * own ready back, else take my colour back, and only when I am holding nothing at all does it
	 * mean "leave". Each step is the exact undo of the confirm that got there.
	 */
	private seatInput(ip: Input, seat: SeatRow | undefined): boolean {
		// The countdown is a modal moment and is treated as one: the roster is settled, every seat
		// has committed, and the only thing anybody may still say is "wait, no". Everything else is
		// swallowed here rather than merely locked in the render, because the alternative is a
		// player editing a match that is already three seconds from starting — and because the
		// pressed control would otherwise be a *different* one on each machine, since the countdown
		// arrives at each of them at its own moment.
		if (this.countingDown()) return NO(ip) ? this.abortCountdown(seat) : true;
		// Cancel, and not escape: start/escape is this screen's own gesture ({@link handleStart}),
		// and read as a cancel too, the press that opens the match rules also took back the
		// player's colour — or stood them up from a seat they had not picked one for yet.
		if (CANCEL(ip)) return this.seatCancel(seat);
		// A frozen seat answers to cancel and to nothing else — see `seatFrozen`. Swallowed rather
		// than passed on, so a direction press cannot fall through to the row and move the column.
		if (this.seatFrozen(seat)) return true;
		const tab = L1R1(ip);
		if (tab !== 0 && this.switchColumn(tab)) return true;
		return this.moveBetweenGroups(ip, seat);
	}

	private seatCancel(seat: SeatRow | undefined): boolean {
		// Picking a colour *for a CPU* borrows the grid; cancel hands it back and returns to the
		// column that lent it, rather than being read as "give up my own colour".
		if (this.pickingColorForCpu !== null) {
			const id = this.pickingColorForCpu;
			this.pickingColorForCpu = null;
			this.requestUpdate();
			this.focusGroup('seats');
			this.afterRender(() => this.focusColumn(`[data-cpu-id="${id}"]`));
			audio.se('back');
			return true;
		}
		const cpuId = this.cursorColumn()?.getAttribute('data-cpu-id');
		if (cpuId !== null && cpuId !== undefined) {
			this.removeCpu(Number(cpuId));
			audio.se('back');
			return true;
		}
		if (seat && this.seatFrozen(seat)) {
			this.updateSeat(seat, { ready: false });
			audio.se('back');
			return true;
		}
		// A player who has committed to a colour is holding one piece of shared state, and the way
		// out of it is the same button that got them out of everything else.
		//
		// And then it stops. Cancel used to fall through to leaving the *room* once a seat had
		// nothing left to give back, which put the most destructive thing on this screen at the
		// bottom of a stack of harmless ones — one press too many and you were gone. Leaving is a
		// deliberate gesture now: hold start/escape (see {@link handleStart}).
		if (seat && this.isCommitted(seat)) this.uncommit(seat);
		else if (seat) this.leaveSeat(seat);
		else audio.se('back');
		return true;
	}

	/**
	 * Get out of the colour grid.
	 *
	 * The same manual cross-group routing StageSelectScreen and the room list use, and needed for
	 * the same reason: `next-*` only resolves between siblings *inside* one container, so a
	 * single-row `app-grid` has nowhere to send a cursor that walks off its bottom edge — the
	 * team/length/edge controls in the seat below are a different container entirely. Without
	 * this, picking a colour strands the cursor in the grid with no keyboard or gamepad way back
	 * out (a mouse could still reach the rest, which is what makes it easy to miss).
	 */
	private moveBetweenGroups(ip: Input, seat: SeatRow | undefined): boolean {
		const { y } = UDLR(ip);
		if (!y) return false;
		const committed = this.isCommitted(seat);
		const from = this.cursorChild?.getAttribute('name');
		// The two modes, enforced as the only thing that separates them. Undecided: the grid is
		// where you are, and there is nothing below to walk to yet. Decided: your seat is where you
		// are, and the way back to the grid is Cancel — not a direction, so that walking up through
		// your own settings can never quietly drop a colour everyone else has already seen you take.
		// A cursor with no seat is bound by neither.
		if (from === 'colours' && y > 0) return committed || !seat ? this.jump('seats') : true;
		if (from === 'seats' && y < 0 && this.atTopOfSeat(seat)) return committed ? true : this.jump('colours');
		return false;
	}

	/** Move the cursor to a named group; always consumes the input. */
	private jump(name: string): boolean {
		this.focusGroup(name);
		return true;
	}

	/** True when the cursor is on the first control of this seat's column (or on nothing in it). */
	private atTopOfSeat(seat: SeatRow | undefined): boolean {
		const col = this.querySelector(seat ? `[data-seat="${seat.id}"]` : '[name=myseat]');
		if (!col) return true;
		const active = [...col.querySelectorAll('*')].find((e) => (e as { activeAny?: boolean }).activeAny === true);
		if (!active) return true;
		return active === col.querySelector('app-radio, app-select, app-btn');
	}

	/** Back out. A local match has no room behind it to ask about. */
	private leave(): void {
		if (isLocalSource()) {
			disconnect();
			nav.toMenu();
			return;
		}
		askToLeaveRoom();
	}

	//render=====================================================================

	render() {
		const r = this.room;
		if (!r) return html`<div class="grid h-full place-items-center text-white/50">${t('Not in a room.')}</div>`;
		const count = this.lastCountShown;
		const solo = this.localSeats.length <= 1;

		return html`<div class="absolute inset-0 flex flex-col items-center gap-4 overflow-y-auto p-6 pb-20">
			${this.roomButtons()}
			${
				/* The card is a sibling of the grid, never a child and never selectable: it must not
				  become a left/right neighbour the cursor can walk into out of the last swatch.
				  With more than one local cursor there is no *one* card to show — they are on
				  different swatches — so each seat carries its own, inside its own column. */ ''
			}
			<div class="flex items-start gap-5">
				<div class="flex flex-col items-center">
					<h1 class="text-[2.2rem] font-black tracking-wide">${t('Character Select')}</h1>
					${isLocalSource() ? '' : this.startLine(r.members)}
					<div class="mb-1 mt-2 text-center text-[0.75rem] uppercase tracking-widest text-white/40">
						${t('Character — everyone picks here')}
					</div>
					<app-grid name="colours" each-row="8" .loopCursor=${false} class="block">
						${PALETTE.map((hex, i) => this.swatch(hex, i))}
					</app-grid>
					<p class="mt-1 text-[0.8rem] text-white/40">
						${t('Another controller on this machine: press confirm on it to join the match.')}
					</p>
				</div>
				${solo ? html`<app-charstats class="block w-56 shrink-0" .charId=${this.shownChar(this.localSeats[0])}></app-charstats>` : ''}
			</div>

			${
				/* Keyed, because this list changes shape while a cursor is standing in it: a CPU seat
				  appears where an empty slot was and vice versa. Without a key lit-html reuses
				  elements by position, so adding a CPU would rebuild every column to its right and
				  drop the cursors resting on them. */ ''
			}
			<app-hori name="seats" stretch .loopCursor=${false} class="w-full flex-1">
				${repeat(
					this.columns(r),
					(c) => c.key,
					(c) => c.render()
				)}
			</app-hori>

			${
				/* Deliberately *not* `pointer-events-none`: this sheet is the screen while it is up.
				  A pad and a keyboard are gated in `seatInput`, but a mouse never asks a cursor for
				  permission — it reaches whatever is under it — so the only way to stop a click
				  landing on a swatch mid-countdown is to have the countdown be what is under the
				  pointer. Right-click still works, because UIMaster turns it into an ordinary cancel
				  that walks up to this screen (root AGENTS.md rule 14). */ ''
			}
			${
				count > 0
					? html`<div class="absolute inset-0 grid place-items-center gap-2 bg-black/50">
							<span
								class="text-[18rem] font-black leading-none text-accent drop-shadow-[0_0_50px_rgba(251,191,36,0.5)]"
								>${count}</span
							>
							<span class="text-[1rem] tracking-widest text-white/50 uppercase"
								>${t('Cancel to stop')}</span
							>
						</div>`
					: ''
			}
		</div>`;
	}

	/** Online: what the start is waiting for, and which machines only watch. */
	private startLine(members: readonly MemberRow[]) {
		const playing = new Set(this.seats.map((s) => s.memberId));
		const watchers = inMatch(members).filter((m) => !playing.has(m.id));
		const problem = this.startProblem();
		const next = this.isHost
			? t('Everyone is ready: start whenever you like.')
			: t('Waiting for the host to start…');
		return html`<p name="startline" class="text-[1rem] ${problem ? 'text-amber-300' : 'text-accent'}">
			${problem || next}
			${
				watchers.length > 0
					? html`<span class="ml-4 text-white/50"
							>${t('Watching: {{who}}', { who: watchers.map((m) => m.name).join(', ') })}</span
						>`
					: ''
			}
		</p>`;
	}

	/**
	 * The character a stat card shows: that seat's own pick once committed, and its cursor's
	 * current swatch while still choosing. Both are replicated seat fields, so the card is a pure
	 * read — no new state, one path online and off.
	 */
	private shownChar(seat: SeatRow | undefined): number {
		return shownCharacter(seat?.color, seat?.hover);
	}

	private swatch(hex: string, i: number) {
		const seats = this.seats;
		// Two different populations, deliberately kept apart — see ColorSwatch's own comment.
		const owners = [
			...seats.filter((s) => s.color === i).map((s) => s.name),
			...this.cpus.filter((c) => c.colorIdx === i).map(() => t('CPU')),
		];
		const hovers = seats.filter((s) => s.color === undefined && s.hover === i).map((s) => s.name);
		// `mine` means "one of ours" — with several local seats there is no single one to be the
		// one, and each of them seeing their own pick ringed is the point.
		const mine = seats.some((s) => s.isLocal && s.color === i);
		return html`<app-colorswatch
			.color=${hex}
			.taken=${owners.length > 0}
			.labels=${owners.join(' ')}
			.hovers=${hovers.join(' ')}
			.mine=${mine}
			@callback=${() => this.pickColor(i)}
		></app-colorswatch>`;
	}

	/**
	 * The row as one keyed list — every seat in the room, then the CPUs, then what is left over.
	 * One list because `repeat` needs one, and because "which column am I standing in" is a
	 * question about the row, not about three separate loops that happen to render next to each
	 * other.
	 */
	private columns(r: { room: RoomRow; members: MemberRow[] }): { key: string; render: () => TemplateResult }[] {
		const cpus = this.cpus;
		const seats = this.seats;
		const empties = this.freeSlots();
		// Nobody from this machine is sitting: the first open slot is ours to join from. An online
		// host has one even when the field is full, because its [Start] is there.
		const ownSlot = this.localSeats.length === 0 && (empties > 0 || (this.isHost && !isLocalSource()));
		return [
			...seats.map((s) => ({
				key: `s:${s.id}`,
				render: () => (s.isLocal ? this.myColumn(s) : this.remoteColumn(s)),
			})),
			...cpus.map((c) => ({ key: `c:${c.id}`, render: () => this.cpuColumn(c) })),
			...(ownSlot ? [{ key: 'own', render: () => this.openSlotColumn() }] : []),
			...Array.from({ length: Math.max(0, empties - (ownSlot ? 1 : 0)) }, (_, i) => ({
				key: `e:${i}`,
				render: () => this.emptyColumn(),
			})),
		];
	}

	/**
	 * The slot this machine is *not* sitting in — [Join], and for the host the two things that
	 * only make sense while it is empty.
	 *
	 * Its own column rather than a line of text, because a press had nowhere else to go: confirm on
	 * an unseated controller joins (see `captureAllInput`), but only if nothing on screen consumed
	 * it first — and the cursor is always standing on *something* here, so the one way back in was
	 * unreachable for the very player who had just used it to leave.
	 *
	 * [+ Add CPU] is repeated from {@link emptyColumn} because this column has taken that slot's
	 * place and the host must not lose the roster control that lived there. [Start] is here because a
	 * host that plays no seat has no Ready button to start from (see {@link myColumn}); offline it
	 * exists only once the CPUs make a match.
	 */
	private openSlotColumn() {
		const online = !isLocalSource();
		const free = this.freeSlots() > 0;
		const problem = online ? this.startProblem() : '';
		const startable = this.isHost && (online || (this.seats.length === 0 && this.teamsFilled()));
		return html`<app-partition
			name="myslot"
			.owner=${PRIMARY}
			.loopCursor=${false}
			class="flex flex-1 flex-col justify-center gap-2 rounded-2xl border-2 border-dashed border-white/20 p-3"
		>
			<div class="mb-1 truncate text-center text-sm text-white/50">${free ? t('Your slot') : t('Watching')}</div>
			${
				free
					? html`<app-btn
							name="join"
							help=${t2('Take this seat and pick a character.')}
							@callback=${() => this.joinSeat(nav.localControllerIndex())}
							>${t('Join')}</app-btn
						>`
					: ''
			}
			${
				this.isHost && free
					? html`<app-btn
							name="addcpu"
							help=${t2('Put a CPU in this seat instead.')}
							@callback=${() => this.addCpu()}
							>${t('+ Add CPU')}</app-btn
						>`
					: ''
			}
			${
				startable
					? html`<app-btn
							name="start"
							?lock=${problem !== ''}
							help=${t2('Start the match and watch it from here.')}
							lockhelp=${problem}
							@callback=${() => (online ? this.start() : this.startCpuOnly())}
							>${t('Start')}</app-btn
						>`
					: ''
			}
			${
				online && !this.isHost
					? html`<div class="text-center text-[0.8rem] text-white/40">
							${t('Stay out, and you watch the match.')}
						</div>`
					: ''
			}
		</app-partition>`;
	}

	/** Send a roster of nothing but CPUs off. The tick does the rest — see {@link canStart}. */
	private startCpuOnly(): void {
		if (!this.isHost || this.seats.length > 0 || !this.teamsFilled()) return;
		this.cpuOnlyArmed = true;
		audio.se('select');
	}

	/**
	 * An unfilled slot — and, for whoever owns the roster, a button that fills it with a CPU.
	 *
	 * A real `app-btn` rather than a dashed `div` with a hint printed somewhere else, because that
	 * is the entire fix: a slot the cursor can stand in is a slot a gamepad can use. A guest cannot
	 * write room data, so for them it stays exactly the inert box it always was — locking a control
	 * nobody may ever press would only be a target the cursor has to walk past.
	 */
	private emptyColumn() {
		const box =
			'flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 p-4 text-center';
		if (!this.isHost) return html`<div class="${box} text-white/30">${t('(empty)')}</div>`;
		return html`<app-btn
			name="addcpu"
			variant="seat"
			class="flex-1"
			help=${t2('Put a CPU in this seat.')}
			@callback=${() => this.addCpu()}
			>${t('+ Add CPU')}</app-btn
		>`;
	}

	/**
	 * One of my own seats — an interactive column, gated to its own cursor.
	 *
	 * An `app-partition`, not a `div`: these controls are a vertical run the cursor has to be able
	 * to walk (a plain element is not a container, so the seat row would land the cursor on
	 * whichever one it reached first and up/down inside the column would do nothing), and `owner`
	 * is what stops my neighbour's cursor from editing my seat. With one local seat the owner is
	 * `PRIMARY`, which every cursor read already resolves to — so the partition costs nothing
	 * until a second person sits down.
	 */
	private myColumn(s: SeatRow) {
		const color = s.color !== undefined ? (PALETTE[s.color] ?? '#333') : '#333';
		const edgeNames = [EDGE_NONE, ...PALETTE_NAMES];
		const edgeValue = s.edge === undefined ? t(EDGE_NONE) : t(PALETTE_NAMES[s.edge]!);
		const cls = `flex flex-1 flex-col gap-2 rounded-2xl border-2 p-3 ${s.ready ? 'border-accent/70 bg-accent/5' : 'border-white/15 bg-white/[0.03]'}`;
		// Ready freezes the seat: everything but the Ready button locks, and the button itself holds
		// the cursor so it cannot be walked out of the column either — see `seatFrozen` and `Btn.trap`.
		const frozen = this.seatFrozen(s);
		const readyBlock = this.readyBlock(s);
		// Frozen with the cursor on this button, and everybody done: the same press is the host's start.
		const start = frozen && this.mayStart();
		// The last seat to ready up holds the empty side of the field open — `enforceTeams` has
		// already moved it there, and the row locks so the only remaining option (the side everyone
		// else is on) cannot put the roster back into a match that can never start.
		const teamPinned = this.forcedTeam(s) !== undefined;
		const device = padName(s.pad);
		return html`<app-partition
			name="myseat"
			data-seat=${s.id}
			.owner=${this.pidOf(s)}
			.loopCursor=${false}
			class=${cls}
		>
			<div class="mb-1 flex items-center gap-2">
				<div class="h-6 w-6 shrink-0 rounded-md border border-white/20" style=${`background:${color}`}></div>
				<div class="min-w-0">
					<div class="truncate text-sm text-white/70">
						${s.name} ${s.isHostMember ? '👑' : ''} (${t('you')})
					</div>
					${
						/* Which pad this column answers to — the one question the device name is
						  actually good for, and only meaningful for a seat on this machine. */ ''
					}
					${device ? html`<div class="truncate text-[0.7rem] text-white/35">${device}</div>` : ''}
				</div>
			</div>
			${this.localSeats.length > 1 ? html`<app-charstats class="block w-full" .charId=${this.shownChar(s)}></app-charstats>` : ''}
			<app-radio
				name="team"
				?lock=${frozen || teamPinned}
				lockhelp=${frozen ? t2('Cancel to change anything.') : t2('The last player to get ready takes the empty side.')}
				options=${asOptions(['left', 'right'] satisfies Team[])}
				.value=${t(s.team)}
				@callback=${(e: CustomEvent<{ value: string }>) => this.setTeam(s, fromOption(['left', 'right'], e.detail.value) as Team)}
			></app-radio>
			<app-radio
				name="len"
				label=${t('Length')}
				?lock=${frozen}
				options=${LEVELS.join(',')}
				.value=${String(s.len)}
				@callback=${(e: CustomEvent<{ value: string }>) => this.setLen(s, Number(e.detail.value))}
			></app-radio>
			<app-select
				name="edge"
				label=${t('Edge')}
				?lock=${frozen}
				options=${asOptions(edgeNames)}
				.value=${edgeValue}
				@callback=${(e: CustomEvent<{ value: string }>) => {
					const picked = fromOption(edgeNames, e.detail.value);
					this.setEdge(s, picked === EDGE_NONE ? undefined : PALETTE_NAMES.indexOf(picked as never));
				}}
			></app-select>
			<app-btn
				name="ready"
				?trap=${frozen}
				?lock=${readyBlock !== ''}
				help=${start ? t2('Start the match. Cancel takes your Ready back.') : t2('Say you are set. Cancel takes it back.')}
				lockhelp=${readyBlock}
				@callback=${() => (this.mayStart() && this.seatFrozen(s) ? this.start() : this.toggleReady(s))}
				>${start ? t('▶ Start') : s.ready ? t('✓ Ready') : t('Ready')}</app-btn
			>
			${frozen ? html`<div class="text-center text-[0.8rem] text-white/40">${t('Cancel to change anything')}</div>` : ''}
		</app-partition>`;
	}

	/** Someone else's seat — read-only, same shape as WaitingRoomScreen's member rows: what they
	 *  picked arrives as data, this never lets a local cursor act on their behalf. */
	private remoteColumn(s: SeatRow) {
		const color = s.color !== undefined ? (PALETTE[s.color] ?? '#333') : '#333';
		return html`<div class="flex flex-1 flex-col gap-2 rounded-2xl border-2 border-white/15 bg-white/[0.03] p-3">
			<div class="mb-1 flex items-center gap-2">
				<div class="h-6 w-6 shrink-0 rounded-md border border-white/20" style=${`background:${color}`}></div>
				<div class="truncate text-sm text-white/70">${s.name} ${s.isHostMember ? '👑' : ''}</div>
			</div>
			<div class="text-[0.9rem] text-white/60">${t('Team')}: ${t(s.team)}</div>
			<div class="text-[0.9rem] text-white/60">${t('Length')}: ${s.len}</div>
			<div class="text-[0.9rem] text-white/60">
				${t('Edge')}: ${s.edge === undefined ? t(EDGE_NONE) : t(PALETTE_NAMES[s.edge]!)}
			</div>
			${
				this.isAway(s)
					? html`<div class="mt-auto animate-pulse text-center text-[0.9rem] text-amber-300">
							${t('Reconnecting…')}
						</div>`
					: html`<div class="mt-auto text-center text-[0.9rem] ${s.ready ? 'text-accent' : 'text-white/40'}">
							${s.ready ? t('✓ Ready') : t('Not ready')}
						</div>`
			}
		</div>`;
	}

	/**
	 * A CPU seat. For whoever owns the roster it is an `app-list`, i.e. a **column the cursor can
	 * enter** — which is what makes its three controls reachable from a pad at all; they used to be
	 * loose children of the seat row, walked past one by one on the way to the next seat rather
	 * than entered as a unit. `data-cpu-id` on the column is how cancel knows which CPU it is
	 * standing on (see `seatCancel`).
	 */
	private cpuColumn(cpu: CpuSeat) {
		const cls = 'flex flex-1 flex-col gap-2 rounded-2xl border-2 border-white/15 bg-white/[0.03] p-3';
		const head = html`<div class="mb-1 flex items-center gap-2">
			<div
				class="h-6 w-6 shrink-0 rounded-md border border-white/20"
				style=${`background:${PALETTE[cpu.colorIdx]}`}
			></div>
			<div class="truncate text-sm text-white/70">${t('CPU')}</div>
		</div>`;
		const foot = html`<div class="mt-auto text-center text-[0.85rem] text-white/40">
			${t('Cancel removes this CPU')}
		</div>`;
		if (!this.isHost) {
			return html`<div class=${cls}>
				${head}
				<div class="text-[0.9rem] text-white/60">${t('Team')}: ${t(cpu.team)}</div>
				<div class="text-[0.9rem] text-white/60">${t('Difficulty')}: ${cpu.cpuLevel}</div>
				<div class="mt-auto text-center text-[0.9rem] text-white/40">${t('(no ready needed)')}</div>
			</div>`;
		}
		return html`<app-list name="cpuseat" data-cpu-id=${cpu.id} .loopCursor=${false} class=${cls}>
			${head}
			<app-btn name="pickcolor" @callback=${() => this.startPickForCpu(cpu.id)}>${t('Pick colour')} ▶</app-btn>
			<app-radio
				name="team"
				options=${asOptions(['left', 'right'] satisfies Team[])}
				.value=${t(cpu.team)}
				@callback=${(e: CustomEvent<{ value: string }>) => this.setCpuTeam(cpu.id, fromOption(['left', 'right'], e.detail.value) as Team)}
			></app-radio>
			<app-radio
				name="difficulty"
				label=${t('Difficulty')}
				options=${LEVELS.join(',')}
				.value=${String(cpu.cpuLevel)}
				@callback=${(e: CustomEvent<{ value: string }>) => this.setCpuLevel(cpu.id, Number(e.detail.value))}
			></app-radio>
			${foot}
		</app-list>`;
	}
}
register(OnlineCharSelectScreen);
