// RulesModal / OnlineCharSelectScreen / StageSelectScreen, from one machine's own perspective —
// the room-data *wire contract* between two real peers is covered end to end in
// onlineCharSelectFlow.test.ts (a real dev server, two real connections); this file is the local
// half: does *this* screen read/write the right keys and navigate at the right moment. Uses
// FakeNetSource (a real, synchronous setSelfData/setRoomData — see its own file), not a live
// server, exactly like createRoomPanel.test.ts / roomListConfirm.test.ts do for their screens.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster, PRIMARY } from 'domgameui';
import type { Input } from 'controlwrap';
import { disconnect, netSource, setNetSourceForTest } from '../src/net/transport';
import { FakeNetSource } from '../src/net/fakeSource';
import { VENUES } from '../src/game/venues';
import { encodeSeats, mySeats, roomSeats, type SeatData } from '../src/net/seats';
import type { MemberRow } from '../src/net/viewModel';
import { initGameRoomPanel, roomPanelFrame } from '../src/net/roomPanel';
import '../src/components';
import '../src/screens/RulesModal';
import '../src/screens/OnlineCharSelectScreen';
import '../src/screens/StageSelectScreen';

vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return {
		...actual,
		nav: {
			...actual.nav,
			toOnlineCharSelect: vi.fn(),
			toStageSelect: vi.fn(),
			toRoomList: vi.fn(),
			toMenu: vi.fn(),
		},
	};
});

const settle = () => new Promise((r) => setTimeout(r, 60));
/** Long enough for the screen's own 150ms tick — what reports a cursor's hover to the room. */
const tick = () => new Promise((r) => setTimeout(r, 260));

const seat = (over: Partial<SeatData> = {}): SeatData => ({ pad: 0, team: 'right', len: 2, ready: false, ...over });

/**
 * A second machine in the room, with one seat on the other team — `canStart()` needs both sides
 * filled. One member, one seat: a remote *member* is a machine, and what it sends is a seat list
 * (see `net/seats.ts`).
 */
const guest = (over: Partial<MemberRow> = {}, seats: SeatData[] = [seat({ color: 1 })]): MemberRow => ({
	id: 'g1',
	name: 'Guest',
	isHost: false,
	ready: false,
	link: 'connected',
	isSelf: false,
	data: { at: 'match', seats: encodeSeats(seats) },
	...over,
});

let src: FakeNetSource;

/** The seats this machine owns, read exactly as the screen reads them. */
const localSeats = () =>
	roomSeats(src.currentRoom()!.members, (m) => (m.isSelf ? mySeats.peek() : undefined)).filter((s) => s.isLocal);
const mySeat = () => localSeats()[0]!;

/** Show the screen with somebody from this machine in it: online that takes a press on [Join]. */
async function openSeated(screen: Element): Promise<void> {
	await UIMaster.instance.showMain(screen as never);
	await settle();
	if (localSeats().length > 0) return;
	(screen.querySelector('app-btn[name=join]') as unknown as { doPress(): boolean }).doPress();
	await settle();
}

/** Put a cursor on swatch `i` the way a player does — the grid is what reports the hover. */
const hover = (screen: Element, i: number): void => {
	const grid = screen.querySelector('app-grid[name=colours]') as unknown as {
		setCursorById(i: number, active?: boolean): void;
	};
	grid.setCursorById(i, true);
};

beforeAll(() => {
	UIMaster._resetForTest();
	const div = document.createElement('div');
	document.body.appendChild(div);
	UIMaster.create(div as HTMLDivElement);
	initGameRoomPanel();
});

beforeEach(async () => {
	vi.clearAllMocks(); // the mocked nav methods are shared vi.fn()s across every test in this file
	src = new FakeNetSource('Host');
	setNetSourceForTest(src);
	await src.createRoom({
		name: 'Room',
		maxMembers: 4,
		visibility: 'public',
		password: '',
		mode: 'classic',
		level: 'neon',
		region: 'hk',
	});
	roomPanelFrame({});
});

afterEach(async () => {
	await UIMaster.instance.closeAllPanel();
	disconnect();
});

describe('RulesModal', () => {
	// It is no longer the gate on [Start game] — it is a panel opened with start/escape from
	// character or venue select, and confirming it changes the rules and *nothing else*. See its
	// own header for why the form stopped being a step everybody walks through.
	it('confirm writes the rules, and does not start or lock anything', async () => {
		const panel = document.createElement('app-rulesmodal');
		await UIMaster.instance.showPanel(panel as never);
		await settle();

		const confirmBtn = panel.querySelectorAll('app-btn')[0] as unknown as { doPress(): boolean };
		confirmBtn.doPress();
		await settle();

		const room = src.currentRoom()!.room;
		expect(room.data.targetScore).toBeDefined();
		expect(room.data.ballSpeed).toBeDefined();
		// The two things it used to do and must not: move the phase on, and freeze the roster.
		expect(room.data.phase).toBeUndefined();
		expect(room.state).toBe('lobby');
	});

	it('opens on the rules the *room* is using, not on this machine’s last local match', async () => {
		await src.setRoomData({ targetScore: '11' });
		const panel = document.createElement('app-rulesmodal');
		await UIMaster.instance.showPanel(panel as never);
		await settle();
		const score = panel.querySelector('app-radio[name=score]') as unknown as { value: string };
		expect(score.value).toBe('11');
	});

	it('records a guest advisory cursor in member data without changing the host rule', async () => {
		const room = src.currentRoom()!;
		room.members[0]!.isHost = false;
		room.members.unshift(guest({ id: 'host', name: 'Host', isHost: true }));
		const panel = document.createElement('app-rulesmodal');
		await UIMaster.instance.showPanel(panel as never);
		await settle();

		const score = panel.querySelector('app-radio[name=score]') as unknown as {
			value: string;
			captureInput(input: Input): boolean;
		};
		const initial = score.value;
		const scoreOptions = ['3', '5', '7', '11'];
		const keyboardVote = scoreOptions[(scoreOptions.indexOf(initial) + 1) % scoreOptions.length]!;
		score.captureInput({ ui_tap: ['right'], ui_pressing: [], ui_repeat: [] } as Input);
		await settle();

		expect(score.value).toBe(initial);
		expect(room.members.find((m) => m.isSelf)?.data['vote:score']).toBe(keyboardVote);
		expect(
			[...panel.querySelectorAll('app-radio[name=score] app-cursor-marker')].some((marker) =>
				marker.textContent?.includes('Host')
			)
		).toBe(true);

		// A mouse reaches every option directly, so it must take the same advisory-only write path.
		const mouseButton = (score as unknown as Element).querySelectorAll('button')[2]!;
		const mouseVote = scoreOptions[2]!;
		mouseButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await settle();
		expect(score.value).toBe(initial);
		expect(room.members.find((m) => m.isSelf)?.data['vote:score']).toBe(mouseVote);
	});
});

describe('OnlineCharSelectScreen', () => {
	it('seats nobody by itself: a machine watches until somebody at it presses confirm', async () => {
		const screen = document.createElement('app-online-charselect') as unknown as Element & { cursorChild?: Element };
		await UIMaster.instance.showMain(screen as never);
		await settle();
		expect(localSeats()).toHaveLength(0);
		expect(src.currentRoom()!.members.find((m) => m.isSelf)!.data.at).toBe('match');
		expect(screen.textContent).toContain('Nobody has joined yet.');
		// The cursor is on the one thing a machine with no seat can do.
		expect(screen.cursorChild?.getAttribute('name')).toBe('seats');

		(screen.querySelector('app-btn[name=join]') as unknown as { doPress(): boolean }).doPress();
		await settle();
		expect(localSeats()).toHaveLength(1);
		expect(['left', 'right']).toContain(mySeat().team);
		// The character is the one thing the player must say for themselves, and where they are now.
		expect(mySeat().color).toBeUndefined();
		expect(screen.cursorChild?.getAttribute('name')).toBe('colours');
		// And it really went out on the wire, not only into the local copy.
		expect(src.currentRoom()!.members.find((m) => m.isSelf)!.data.seats).toBeDefined();
	});

	it('broadcasts the cursor while choosing, and swaps hover for a commitment on confirm', async () => {
		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);
		const swatches = [...screen.querySelectorAll('app-colorswatch')] as unknown as { doPress(): boolean }[];

		// Merely landing on a swatch is already shared state — that is what lets the others watch
		// someone deliberate rather than only see the result.
		hover(screen, 3);
		await tick();
		expect(mySeat().hover).toBe(3);
		expect(mySeat().color).toBeUndefined();

		swatches[3]!.doPress();
		await settle();
		expect(mySeat().color).toBe(3);
		expect(mySeat().hover).toBeUndefined(); // the cursor has left the grid
	});

	it('the stat card follows my cursor while choosing, then pins to what I picked', async () => {
		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);
		const card = () => screen.querySelector('app-charstats') as unknown as { charId: number };
		const swatches = [...screen.querySelectorAll('app-colorswatch')] as unknown as { doPress(): boolean }[];

		// The card is always present, because one that collapsed would shove the grid beside it
		// sideways every time a cursor moved.
		expect(card()).not.toBeNull();
		await tick();
		expect(card().charId).toBe(0);

		hover(screen, 5);
		await tick();
		expect(card().charId).toBe(5);

		// Committed: the cursor leaves the grid, and the card stays on what I chose rather than
		// going blank.
		swatches[5]!.doPress();
		await settle();
		expect(card().charId).toBe(5);
	});

	it('cancel gives the colour back instead of leaving the screen', async () => {
		const { nav } = await import('../src/app');
		const screen = document.createElement('app-online-charselect') as unknown as {
			captureInput(ip: Input): boolean;
		};
		await openSeated(screen as unknown as Element);
		(
			(screen as unknown as Element).querySelectorAll('app-colorswatch')[2] as unknown as { doPress(): boolean }
		).doPress();
		await settle();
		expect(mySeat().color).toBe(2);

		screen.captureInput({ ui_tap: ['cancel'], ui_pressing: [], ui_repeat: [] });
		await settle();
		expect(mySeat().color).toBeUndefined();
		expect(mySeat().hover).toBe(2); // back to choosing, on the swatch just given up
		expect(nav.toRoomList).not.toHaveBeenCalled();

		// …and it stops there. Cancel used to fall through to leaving the *room* once a seat had
		// nothing left to give back, which put the one irreversible thing on this screen at the
		// bottom of a stack of harmless ones. Leaving is a held start/escape now.
		screen.captureInput({ ui_tap: ['cancel'], ui_pressing: [], ui_repeat: [] });
		await settle();
		expect(nav.toRoomList).not.toHaveBeenCalled();
	});

	// Start/escape is this screen's own gesture — tap for the rules, hold to leave. Read as a cancel
	// as well, the press that opened the rules also undid the player's last choice: found by playing
	// it in two browser windows, where the host opened the rules and came back with no seat.
	it('the press that opens the rules does not also take back a colour, or a seat', async () => {
		const screen = document.createElement('app-online-charselect') as unknown as Element & {
			captureInput(ip: Input): boolean;
		};
		await openSeated(screen as unknown as Element);
		const escape = { ui_tap: ['escape'], ui_pressing: ['escape'], ui_repeat: [] };

		// Not yet committed to a colour: cancel here stands the player up, so escape must not.
		screen.captureInput(escape);
		await settle();
		expect(mySeat()).toBeDefined();

		(screen.querySelectorAll('app-colorswatch')[2] as unknown as { doPress(): boolean }).doPress();
		await settle();
		expect(mySeat().color).toBe(2);
		screen.captureInput(escape);
		await settle();
		expect(mySeat().color).toBe(2);
	});

	// Standing up is advertised on the hint bar ("Undo / Leave seat"). It left the cursor in the
	// colour grid, which a machine with no seat may not use, and with one keyboard there was then
	// no key that did anything — the mouse could click [Join], a pad could not get back in at all.
	it('a player who stands up can sit back down with the same controller', async () => {
		const screen = document.createElement('app-online-charselect') as unknown as Element & {
			cursorChild?: Element;
		};
		await openSeated(screen as unknown as Element);
		const idle = (): Input => ({ ui_tap: [], ui_pressing: [], ui_repeat: [] });
		/** One frame of `key` from this machine's one controller, delivered as a real press is. */
		const press = (key: string): void =>
			UIMaster.instance.frameUpdate({
				ui: { ...idle(), ui_tap: [key] },
				system: idle(),
				player: { 0: { ...idle(), ui_tap: [key] } },
			} as never);

		press('cancel'); // no colour committed yet: this stands the player up
		await settle();
		expect(mySeat()).toBeUndefined();
		const row = screen.querySelector('app-hori[name=seats]') as unknown as { cursorChildFor(pid: string): Element };
		expect(screen.cursorChild?.getAttribute('name')).toBe('seats');
		expect(row.cursorChildFor(PRIMARY).getAttribute('name')).toBe('myslot');

		press('confirm'); // on [Join]
		await settle();
		expect(mySeat()).toBeDefined();
	});

	it('leaves the room on a *held* start/escape, and not on a tap of it', async () => {
		const { nav } = await import('../src/app');
		const screen = document.createElement('app-online-charselect') as unknown as {
			captureAllInput(ips: unknown): boolean;
		};
		await openSeated(screen as unknown as Element);
		const frame = (pressing: string[]) => ({
			system: { ui_tap: [], ui_pressing: pressing, ui_repeat: [] },
			player: {},
			ui: { ui_tap: [], ui_pressing: [], ui_repeat: [] },
		});

		screen.captureAllInput(frame([])); // arm: the tracker ignores a key already down
		screen.captureAllInput(frame(['escape']));
		screen.captureAllInput(frame(['escape']));
		await settle();
		expect(nav.toRoomList).not.toHaveBeenCalled(); // not yet — this is a hold in progress

		vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 2000);
		screen.captureAllInput(frame(['escape']));
		await settle();
		vi.restoreAllMocks();
		// Asked first, in the room panel's own words.
		const ask = document.querySelector('rp-leave');
		expect(ask).not.toBeNull();
		(ask!.querySelector('rp-btn') as unknown as { doPress(): boolean }).doPress();
		await vi.waitFor(() => expect(nav.toRoomList).toHaveBeenCalledOnce());
	});

	it('the ready button flips this seat’s own ready flag', async () => {
		// Both sides need somebody, or the last seat may not ready up at all — see the next test.
		src.currentRoom()!.members.push(guest());
		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);
		expect(mySeat().ready).toBe(false);
		(screen.querySelectorAll('app-colorswatch')[4] as unknown as { doPress(): boolean }).doPress();
		await settle();
		const readyBtn = screen.querySelector('app-btn[name=ready]') as unknown as {
			doPress(): boolean;
			lock: boolean;
		};
		expect(readyBtn.lock).toBe(false);
		readyBtn.doPress();
		await settle();
		expect(mySeat().ready).toBe(true);
	});

	/**
	 * The bug behind *both* of the second round of reports: everyone showing `✓ Ready` with no
	 * countdown ever arriving, and a "ready" seat whose character kept following the mouse.
	 *
	 * One cause. `canStart()` counts a colour from every seat, and nothing stopped a seat readying
	 * without one — a pad or keyboard cannot (the cursor is held in the grid until something is
	 * committed) but **a mouse lands on any control directly**. The resulting seat is ready with no
	 * colour, so the match can never start, and `isCommitted` is false, so it goes on broadcasting
	 * its cursor to everyone as it wanders the grid.
	 */
	it('refuses Ready until a character is actually picked — the path only a mouse can take', async () => {
		src.currentRoom()!.members.push(guest());
		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);

		const readyBtn = screen.querySelector('app-btn[name=ready]') as unknown as {
			doPress(): boolean;
			lock: boolean;
			lockhelp: string;
		};
		// Locked, and it says which of the two reasons it is rather than only that it is.
		expect(readyBtn.lock).toBe(true);
		expect(readyBtn.lockhelp).toContain('character');
		readyBtn.doPress(); // a click reaches past the cursor; the write path has to refuse too
		await settle();
		expect(mySeat().ready).toBe(false);

		(screen.querySelectorAll('app-colorswatch')[3] as unknown as { doPress(): boolean }).doPress();
		await settle();
		expect(readyBtn.lock).toBe(false);
		readyBtn.doPress();
		await settle();
		expect(mySeat().ready).toBe(true);
	});

	/** The other half: a seat that has said "done" stops advertising a cursor, whatever the mouse
	 *  goes on to do. Guarded on `seatFrozen` and not only on having a colour — see `reportHovers`. */
	it('stops broadcasting a hover once the seat is ready', async () => {
		src.currentRoom()!.members.push(guest());
		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);
		hover(screen, 2);
		await tick();
		expect(mySeat().hover).toBe(2);

		(screen.querySelectorAll('app-colorswatch')[2] as unknown as { doPress(): boolean }).doPress();
		await settle();
		(screen.querySelector('app-btn[name=ready]') as unknown as { doPress(): boolean }).doPress();
		await settle();
		expect(mySeat().ready).toBe(true);

		// The mouse wanders back across the grid. Nothing about this seat may follow it.
		hover(screen, 6);
		await tick();
		expect(mySeat().hover).toBeUndefined();
		expect(mySeat().color).toBe(2);
	});

	it('a player alone may be ready, and starting fills the other side with a CPU', async () => {
		await src.setRoomData({ phase: 'charselect' });
		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);
		(screen.querySelectorAll('app-colorswatch')[4] as unknown as { doPress(): boolean }).doPress();
		await settle();
		const ready = screen.querySelector('app-btn[name=ready]') as unknown as Element & { doPress(): boolean };
		ready.doPress();
		await tick();
		// Nothing starts by itself online; the same button is the host's start now.
		expect(src.currentRoom()!.room.data.phase).toBe('charselect');
		expect(ready.textContent).toContain('Start');
		ready.doPress();
		await settle();
		const { cpus, phase, countdownStart } = src.currentRoom()!.room.data;
		expect(JSON.parse(cpus!)).toMatchObject([{ team: mySeat().team === 'left' ? 'right' : 'left' }]);
		// No other machine is in the room to count down for.
		expect(countdownStart).toBeUndefined();
		expect(phase).toBe('stageselect');
	});

	it('starts with the machines nobody joined from watching, and not before the joined are ready', async () => {
		await src.setRoomData({ phase: 'charselect' });
		const room = src.currentRoom()!;
		const other = guest({}, [seat({ color: 1, ready: false })]);
		room.members.push(other, guest({ id: 'w1', name: 'Watcher' }, []));
		const screen = document.createElement('app-online-charselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		// The host itself watches: its start is in its own slot.
		const start = () => screen.querySelector('app-btn[name=start]') as unknown as { lock: boolean; doPress(): boolean };
		expect(start().lock).toBe(true);
		expect(screen.textContent).toContain('Waiting for {{who}}');
		expect(screen.textContent).toContain('Watching: {{who}}');

		(other.data as Record<string, string>).seats = encodeSeats([seat({ color: 1, ready: true })]);
		(src as unknown as { emit(e: string): void }).emit('members');
		await settle();
		expect(start().lock).toBe(false);
		start().doPress();
		await settle();
		expect(room.room.data.countdownStart).toBeDefined();
		expect(JSON.parse(room.room.data.cpus!)).toHaveLength(1);

		// A host without a seat has no Ready to take back, and stops the clock itself.
		(screen as unknown as { captureInput(ip: Input): boolean }).captureInput({
			ui_tap: ['cancel'],
			ui_pressing: [],
			ui_repeat: [],
		});
		await settle();
		expect(room.room.data.countdownStart).toBeUndefined();
	});

	it('keeps its [Start] for a host with no seat when the field is full', async () => {
		await src.setRoomData({ phase: 'charselect' });
		const four = [0, 1, 2, 3].map((pad) => seat({ pad, color: pad, ready: true, team: pad % 2 ? 'left' : 'right' }));
		src.currentRoom()!.members.push(guest({}, four));
		const screen = document.createElement('app-online-charselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		expect(screen.querySelector('app-btn[name=join]')).toBeNull();
		(screen.querySelector('app-btn[name=start]') as unknown as { doPress(): boolean }).doPress();
		await settle();
		expect(src.currentRoom()!.room.data.countdownStart).toBeDefined();
	});

	it('leaves out the seats of a machine that is back in the waiting room', async () => {
		src.currentRoom()!.members.push(
			guest({ data: { at: 'room', seats: encodeSeats([seat({ color: 1, ready: true })]) } })
		);
		const screen = document.createElement('app-online-charselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		expect(screen.textContent).not.toContain('Guest');
	});

	/**
	 * The bug behind "everyone readied up and the 3-2-1 never came".
	 *
	 * Two machines seat themselves in the same instant, each running `balancedTeam()` before the
	 * other's seat has crossed the wire, so both land on the same side. Nothing afterwards ever
	 * moved them: the last seat's Ready button locked, and a locked button is easy to read as "the
	 * others aren't ready yet". Now the seat is *moved* to the empty side and pinned there, so the
	 * roster that could never start becomes one that starts.
	 */
	it('moves the last unready seat to the empty side and pins it there, so the countdown can arm', async () => {
		await src.setRoomData({ phase: 'charselect' });
		// Both machines picked 'left' — the race, replayed.
		await src.setSelfData({ seats: encodeSeats([seat({ team: 'left' })]) });
		src.currentRoom()!.members.push(guest({}, [seat({ team: 'left', color: 1, ready: true })]));

		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);
		await tick();

		expect(mySeat().team).toBe('right'); // seated 'left', moved off it
		// And pinned: the one option left is the side everyone else is on, which is the deadlock.
		expect((screen.querySelector('app-radio[name=team]') as unknown as { lock: boolean }).lock).toBe(true);

		(screen.querySelectorAll('app-colorswatch')[4] as unknown as { doPress(): boolean }).doPress();
		await settle();
		// Ready is no longer the blocked button it used to be — the roster it would arm is playable.
		const readyBtn = screen.querySelector('app-btn[name=ready]') as unknown as {
			doPress(): boolean;
			lock: boolean;
		};
		expect(readyBtn.lock).toBe(false);
		readyBtn.doPress();
		await settle();
		readyBtn.doPress(); // the host's start
		await tick();
		expect(src.currentRoom()!.room.data.countdownStart).toBeDefined();
	});

	/**
	 * The same race, but won by nobody: both machines press Ready inside one round trip, so neither
	 * is ever "the last one" and neither is ever moved. Everyone must pick the same seat to give
	 * way without asking — the last in room order — and only that seat's own machine may act.
	 */
	it('un-sticks a roster that readied up on one team inside a single round trip', async () => {
		await src.setRoomData({ phase: 'charselect' });
		await src.setSelfData({ seats: encodeSeats([seat({ team: 'left' })]) });
		// Ahead of us in the room, so *our* seat is the last one and this machine is the one to act.
		const other = guest({}, [seat({ team: 'left', color: 1, ready: false })]);
		src.currentRoom()!.members.unshift(other);

		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);
		(screen.querySelectorAll('app-colorswatch')[4] as unknown as { doPress(): boolean }).doPress();
		await settle();
		// Ready is allowed: as far as this machine knows, the other seat is still deciding.
		(screen.querySelector('app-btn[name=ready]') as unknown as { doPress(): boolean }).doPress();
		await settle();
		expect(mySeat().ready).toBe(true);
		// …and their Ready, sent before ours arrived, lands now. All ready, one empty side.
		(other.data as Record<string, string>).seats = encodeSeats([seat({ team: 'left', color: 1, ready: true })]);

		await tick();
		// Given the side back, and un-readied with it: a player is not marched into a match on a
		// side they never chose — they see the switch and confirm it.
		expect(mySeat().team).toBe('right');
		expect(mySeat().ready).toBe(false);
	});

	it('leaves the stuck seat alone when it belongs to another machine — exactly one peer gives way', async () => {
		await src.setRoomData({ phase: 'charselect' });
		await src.setSelfData({ seats: encodeSeats([seat({ team: 'left' })]) });
		// This time *they* are last, so this is their move to make and not ours.
		const other = guest({}, [seat({ team: 'left', color: 1, ready: false })]);
		src.currentRoom()!.members.push(other);

		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);
		(screen.querySelectorAll('app-colorswatch')[4] as unknown as { doPress(): boolean }).doPress();
		await settle();
		(screen.querySelector('app-btn[name=ready]') as unknown as { doPress(): boolean }).doPress();
		await settle();
		(other.data as Record<string, string>).seats = encodeSeats([seat({ team: 'left', color: 1, ready: true })]);

		await tick();
		expect(mySeat().team).toBe('left');
		expect(mySeat().ready).toBe(true);
	});

	it('freezes the seat once ready: every control locks and only cancel gets out', async () => {
		src.currentRoom()!.members.push(guest());
		const screen = document.createElement('app-online-charselect') as unknown as Element & {
			captureInput(ip: Input): boolean;
		};
		await openSeated(screen as unknown as Element);
		(screen.querySelectorAll('app-colorswatch')[4] as unknown as { doPress(): boolean }).doPress();
		await settle();
		(screen.querySelector('app-btn[name=ready]') as unknown as { doPress(): boolean }).doPress();
		await settle();

		const locked = (sel: string) => (screen.querySelector(sel) as unknown as { lock: boolean }).lock;
		expect(locked('app-radio[name=team]')).toBe(true);
		expect(locked('app-radio[name=len]')).toBe(true);
		expect(locked('app-select[name=edge]')).toBe(true);
		// The Ready button holds the cursor itself — nothing else in the seat can be walked to.
		expect((screen.querySelector('app-btn[name=ready]') as unknown as { trap: boolean }).trap).toBe(true);
		// A control that is locked refuses the press even when something reaches past the cursor.
		(screen.querySelector('app-radio[name=len]') as unknown as { add(d: -1 | 1): void }).add(1);
		await settle();
		expect(mySeat().len).toBe(2);

		// Cancel un-readies rather than giving the colour back — one undo per confirm.
		screen.captureInput({ ui_tap: ['cancel'], ui_pressing: [], ui_repeat: [] });
		await settle();
		expect(mySeat().ready).toBe(false);
		expect(mySeat().color).toBe(4);
	});

	it('adds a CPU by confirming an empty seat column, and removes it with cancel on that column', async () => {
		const screen = document.createElement('app-online-charselect') as unknown as Element & {
			captureInput(ip: Input): boolean;
		};
		await openSeated(screen as unknown as Element);

		(screen.querySelector('app-btn[name=addcpu]') as unknown as { doPress(): boolean }).doPress();
		await settle();
		expect(JSON.parse(src.currentRoom()!.room.data.cpus ?? '[]')).toHaveLength(1);
		// The cursor followed the CPU into the column it now occupies, so the very next press undoes it.
		expect(screen.querySelector('app-list[name=cpuseat]')).not.toBeNull();

		screen.captureInput({ ui_tap: ['cancel'], ui_pressing: [], ui_repeat: [] });
		await settle();
		expect(JSON.parse(src.currentRoom()!.room.data.cpus ?? '[]')).toHaveLength(0);
	});

	it('walks the cursor between seat columns on LB/RB, which is the only way a pad reaches a CPU', async () => {
		const screen = document.createElement('app-online-charselect') as unknown as Element & {
			captureInput(ip: Input): boolean;
			cursorChild?: Element;
		};
		await openSeated(screen as unknown as Element);
		(screen.querySelectorAll('app-colorswatch')[0] as unknown as { doPress(): boolean }).doPress();
		await settle();
		// Committing a colour drops the cursor into my own seat — the first column of the row.
		expect(screen.cursorChild?.getAttribute('name')).toBe('seats');
		const row = screen.querySelector('app-hori[name=seats]') as unknown as {
			cursorChildFor(pid: string): Element;
		};
		expect(row.cursorChildFor(PRIMARY).getAttribute('name')).toBe('myseat');

		screen.captureInput({ ui_tap: ['nextTab'], ui_pressing: [], ui_repeat: [] });
		await settle();
		expect(row.cursorChildFor(PRIMARY).getAttribute('name')).toBe('addcpu');

		screen.captureInput({ ui_tap: ['prevTab'], ui_pressing: [], ui_repeat: [] });
		await settle();
		expect(row.cursorChildFor(PRIMARY).getAttribute('name')).toBe('myseat');
	});

	it('arrives un-ready, with the character carried over — a choice carried in only loses its ready flag', async () => {
		// Every route back here is a re-decision (the host's [Back] from the venue screen, a match
		// that ended, a room that reopened), so a seat found exactly as it was left is a player
		// greeted by their own finished choice: "✓ Ready", countdown arming, none of it pressed by
		// them. That was reported as "一入選角就已是ready狀態". The character itself is *not* part of
		// that bug — un-readying alone already stops the countdown arming on its own — and clearing it
		// too was reported separately as needless friction: reconsidering a rule or a venue should not
		// cost you your pick.
		await src.setSelfData({ seats: encodeSeats([seat({ team: 'left', color: 2, ready: true })]) });

		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);

		expect(localSeats()).toHaveLength(1); // the seat itself survives; only "ready" goes
		expect(mySeat().ready).toBe(false);
		expect(mySeat().color).toBe(2);
	});

	it('does not count down by itself', async () => {
		await src.setRoomData({ phase: 'charselect' });
		src.currentRoom()!.members.push(guest({}, [seat({ color: 1, ready: true })]));

		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);
		await new Promise((r) => setTimeout(r, 300)); // several host ticks

		expect(src.currentRoom()!.room.data.countdownStart).toBeUndefined();
		void screen;
	});

	it('the host starts the countdown once everybody is ready, then flips phase and navigates once it elapses', async () => {
		const { nav } = await import('../src/app');
		// Real usage never mounts this screen without RulesModal having set this first — and
		// hostTick() only runs the countdown while it reads exactly this (see hostTick's comment).
		await src.setRoomData({ phase: 'charselect' });
		// A second, already-ready real member on the other team — canStart() needs both sides.
		src.currentRoom()!.members.push(guest({}, [seat({ color: 1, ready: true })]));

		const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
		try {
			const screen = document.createElement('app-online-charselect');
			await openSeated(screen as unknown as Element);
			// Host seats itself balanced against the guest (who is 'right'), landing on 'left'. A
			// colour has to be chosen — canStart() requires one from every member — and then Ready
			// pressed, which is exactly what a player does.
			(screen.querySelectorAll('app-colorswatch')[4] as unknown as { doPress(): boolean }).doPress();
			await settle();
			(screen.querySelector('app-btn[name=ready]') as unknown as { doPress(): boolean }).doPress();
			await settle();

			(screen.querySelector('app-btn[name=ready]') as unknown as { doPress(): boolean }).doPress();
			await new Promise((r) => setTimeout(r, 300));
			expect(src.currentRoom()!.room.data.countdownStart).toBe('1000000');

			// Jump the mocked clock past COUNTDOWN_SEC; the next real tick sees it elapsed.
			now.mockReturnValue(1_000_000 + 3100);
			await new Promise((r) => setTimeout(r, 300));

			expect(src.currentRoom()!.room.data.phase).toBe('stageselect');
			expect(src.currentRoom()!.room.data.countdownStart).toBeUndefined();
			expect(nav.toStageSelect).toHaveBeenCalledOnce();
		} finally {
			now.mockRestore();
		}
	});

	it('the countdown takes the screen: nothing but cancel works, and cancel is what stops it', async () => {
		// The countdown is a modal moment. Once it is up, the roster is settled and every seat is
		// frozen — so a press that still edited something would be editing a match that is about to
		// start, and would be editing a *different* control on each machine, since the countdown
		// reaches them at slightly different times.
		await src.setRoomData({ phase: 'charselect', countdownStart: String(Date.now()) });
		src.currentRoom()!.members.push(guest({}, [seat({ color: 1, ready: true })]));

		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);
		(screen.querySelectorAll('app-colorswatch')[4] as unknown as { doPress(): boolean }).doPress();
		await settle();
		(screen.querySelector('app-btn[name=ready]') as unknown as { doPress(): boolean }).doPress();
		await settle();
		expect(mySeat().ready).toBe(true);

		const press = (tap: string[]): boolean =>
			(screen as unknown as { captureInput(ip: Input): boolean }).captureInput({
				ui_tap: tap,
				ui_pressing: [],
				ui_repeat: [],
			});

		// Every one of these is swallowed — consumed (so it cannot fall through to a container and
		// move a cursor) and acted on by nothing.
		for (const tap of [['confirm'], ['up'], ['down'], ['left'], ['right'], ['nextTab'], ['prevTab']]) {
			expect(press(tap)).toBe(true);
		}
		expect(mySeat().ready).toBe(true);
		expect(mySeat().color).toBe(4);

		// Cancel is the exception, and it means the one thing left to say: I take my Ready back —
		// which is what the host reads as "stop counting".
		expect(press(['cancel'])).toBe(true);
		await settle();
		expect(mySeat().ready).toBe(false);
		await new Promise((r) => setTimeout(r, 300)); // a host tick, which clears the clock
		expect(src.currentRoom()!.room.data.countdownStart).toBeUndefined();
	});

	it('hands off to venue select exactly once, however many room writes repeat the phase', async () => {
		const { nav } = await import('../src/app');
		const screen = document.createElement('app-online-charselect');
		await openSeated(screen as unknown as Element);

		await src.setRoomData({ phase: 'stageselect' });
		// Anything at all written afterwards re-delivers `phase: 'stageselect'` to this listener —
		// the host's venue cursor does exactly this, once per swatch it lands on.
		await src.setRoomData({ hoverIdx: '1' });
		await src.setRoomData({ hoverIdx: '2' });
		await settle();

		expect(nav.toStageSelect).toHaveBeenCalledOnce();
	});
});

describe('StageSelectScreen', () => {
	it('confirming a swatch *is* confirming the venue — no separate button, and every client reacts to the phase', async () => {
		const screen = document.createElement('app-stageselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		// The three-button row is gone: a list where every entry is already a confirm target does
		// not need an [OK] under it.
		expect(screen.querySelector('app-hori[name=actions]')).toBeNull();
		expect(screen.querySelectorAll('app-btn')).toHaveLength(0);

		const alerted = vi.fn();
		vi.stubGlobal('alert', alerted);
		try {
			(screen.querySelectorAll('app-colorswatch')[2] as unknown as { doPress(): boolean }).doPress();
			await settle();

			expect(src.currentRoom()!.room.data.phase).toBe('starting');
			expect(src.currentRoom()!.room.data.fieldColor).toBe(VENUES[2]!.color);
			expect(JSON.parse(src.currentRoom()!.room.data.machines!)).toEqual(['self']);
			// `phase: 'starting'` is the last thing the lobby says; the match itself is
			// `MatchSession` (covered in libs/netkit/netplay's matchSession.test.ts, where there is a wire to run
			// it over). `FakeNetSource` has no `link()`, and the screen says so rather than starting
			// N unsynchronised simulations — the same refusal the old `alert('start')` stood for.
			expect(alerted).toHaveBeenCalledOnce();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('every venue is dark, so the paddles and the ball are the bright things on the field', async () => {
		// The picker used to hand out the *character* palette, which is how a `#ffcc33` pitch ended
		// up under a `#ffcc33` paddle. Brightness is the contract; hue is what tells them apart.
		for (const v of VENUES) {
			const [r, g, b] = [1, 3, 5].map((i) => parseInt(v.color.slice(i, i + 2), 16));
			expect(Math.max(r!, g!, b!)).toBeLessThan(0x40);
		}
		expect(new Set(VENUES.map((v) => v.color)).size).toBe(VENUES.length);
	});

	it('random is an entry in the same list, not a button beside it', async () => {
		const screen = document.createElement('app-stageselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		const swatches = [...screen.querySelectorAll('app-grid[name=venue] app-colorswatch')] as unknown as {
			glyph: string;
			doPress(): boolean;
		}[];
		expect(swatches).toHaveLength(VENUES.length + 1);
		expect(swatches.at(-1)!.glyph).toBe('?');

		vi.stubGlobal('alert', vi.fn());
		try {
			swatches.at(-1)!.doPress();
			await settle();
			// It rolls a *real* venue and commits that, so nothing downstream learns the word.
			expect(VENUES.map((v) => v.color)).toContain(src.currentRoom()!.room.data.fieldColor);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('marks the venue the room is already on, so the grid says where you are', async () => {
		await src.setRoomData({ fieldColor: VENUES[3]!.color });
		const screen = document.createElement('app-stageselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		const swatches = [...screen.querySelectorAll('app-colorswatch')] as unknown as { mine: boolean }[];
		expect(swatches.filter((s) => s.mine)).toHaveLength(1);
		expect(swatches[3]!.mine).toBe(true);
	});

	it("a cursor landing on a swatch writes its member's advisory venue vote", async () => {
		const screen = document.createElement('app-stageselect') as unknown as { reportVote(i: number): void };
		await UIMaster.instance.showMain(screen as never);
		await settle();

		screen.reportVote(5);
		await settle();
		expect(src.currentRoom()!.members.find((m) => m.isSelf)?.data['vote:venue']).toBe('5');
	});

	it('a guest moves a venue advisory cursor but cannot start the match', async () => {
		// Join one of the fake source's own seeded rooms instead of creating one — that makes
		// self a guest, not the host.
		const rooms = await src.listRooms();
		await src.joinRoom(rooms[0]!.id);
		const screen = document.createElement('app-stageselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();

		const grid = screen.querySelector('app-grid[name=venue]');
		expect(grid).not.toBeNull();
		expect(screen.querySelector('app-hori[name=actions]')).toBeNull();

		const swatches = [...screen.querySelectorAll('app-colorswatch')] as unknown as {
			unselectable: boolean;
			hovers: string;
			doPress(): boolean;
		}[];
		// Guest navigation and mouse reach both arrive at the same callback, but `pick()` checks
		// authority again so neither path can put the room into `starting`.
		(swatches[4] as unknown as HTMLElement).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		await settle();
		expect(swatches[4]!.hovers).toContain('Host');
		expect(swatches.every((s) => !s.unselectable)).toBe(true);
		swatches[4]!.doPress();
		await settle();
		expect(src.currentRoom()!.room.data.phase).toBeUndefined();
		expect(screen.textContent).toContain('The host decides what happens next.');
	});

	// Escape opens the match rules on this screen. It used to count as cancel too — which is Back
	// for the host and *leave the room* for a guest, taken on the way to looking at the rules.
	it('escape is not cancel here: it does not send the host back to character select', async () => {
		const { nav } = await import('../src/app');
		const screen = document.createElement('app-stageselect') as unknown as { captureInput(ip: Input): boolean };
		await UIMaster.instance.showMain(screen as never);
		await settle();
		expect(screen.captureInput({ ui_tap: ['escape'], ui_pressing: ['escape'], ui_repeat: [] })).toBe(false);
		await settle();
		expect(src.currentRoom()!.room.data.phase).not.toBe('charselect');
		expect(nav.toOnlineCharSelect).not.toHaveBeenCalled();
	});

	it('…and it does not put a guest out of the room', async () => {
		const { nav } = await import('../src/app');
		// Join one of the fake source's own seeded rooms instead of creating one: self is a guest.
		const rooms = await src.listRooms();
		await src.joinRoom(rooms[0]!.id);
		const screen = document.createElement('app-stageselect') as unknown as { captureInput(ip: Input): boolean };
		await UIMaster.instance.showMain(screen as never);
		await settle();
		expect(screen.captureInput({ ui_tap: ['escape'], ui_pressing: ['escape'], ui_repeat: [] })).toBe(false);
		await settle();
		expect(src.currentRoom()).not.toBeNull();
		expect(nav.toRoomList).not.toHaveBeenCalled();
	});

	it("the host's cancel is Back — it returns the room to character select and clears the leftovers", async () => {
		const { nav } = await import('../src/app');
		const screen = document.createElement('app-stageselect') as unknown as { captureInput(ip: Input): boolean };
		await UIMaster.instance.showMain(screen as never);
		await settle();
		await src.setRoomData({ fieldColor: '#ff0000', hoverIdx: '2' }); // leftovers Back should clear

		screen.captureInput({ ui_tap: ['cancel'], ui_pressing: [], ui_repeat: [] });
		await settle();

		expect(src.currentRoom()!.room.data.phase).toBe('charselect');
		expect(src.currentRoom()!.room.data.fieldColor).toBeUndefined();
		expect(src.currentRoom()!.room.data.hoverIdx).toBeUndefined();
		expect(nav.toOnlineCharSelect).toHaveBeenCalledOnce();
	});

	it('down out of the bottom row of the grid is refused rather than jumping to the last swatch', async () => {
		// A one-row grid used to answer "down" by sliding sideways to the last cell and swallowing
		// the press, which is what made the venue row feel like it had no exit. Nothing sits below
		// this grid any more, so the right answer is simply "no".
		const screen = document.createElement('app-stageselect') as unknown as Element & {
			setCursor(el: Element, active?: boolean): void;
			captureInput(ip: Input): boolean;
		};
		await UIMaster.instance.showMain(screen as never);
		await settle();
		const grid = screen.querySelector('[name=venue]') as unknown as {
			setCursorById(i: number, active?: boolean): void;
			cursorIndex: number;
			captureInput(ip: Input): boolean;
		};
		const last = VENUES.length; // the random entry — the last cell of the bottom row
		grid.setCursorById(last, true);
		expect(grid.captureInput({ ui_tap: ['down'], ui_pressing: [], ui_repeat: [] })).toBe(false);
		expect(grid.cursorIndex).toBe(last);
	});
});

describe('connection lifecycle, shared by every in-room screen (see netLifecycle.ts)', () => {
	const press = (el: Element) => (el as unknown as { doPress(): boolean }).doPress();
	// FakeNetSource never emits these itself (see its own file) — only LobbySource does, wired to
	// a real INetLobby's own 'roomClosed'/fatal 'error'. Reaching past `emit`'s privacy to fire
	// them directly is what lets this test drive the *screen's* reaction without a live server.
	const fire = (ev: 'closed' | 'disconnected') => (src as unknown as { emit(e: string): void }).emit(ev);

	it("'closed' alerts, then returns everyone to the room list", async () => {
		const { nav } = await import('../src/app');
		const screen = document.createElement('app-online-charselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();

		fire('closed');
		await settle();
		const dialog = document.querySelector('app-alert');
		expect(dialog).not.toBeNull();
		press(dialog!.querySelector('app-btn')!);
		await settle();
		expect(nav.toRoomList).toHaveBeenCalledOnce();
	});

	it('tells a player the host removed that they were removed, not that the room is gone', async () => {
		await UIMaster.instance.showMain(document.createElement('app-online-charselect') as never);
		await settle();
		(src as unknown as { emit(e: string, why?: string): void }).emit('closed', 'kicked');
		await settle();
		const dialog = document.querySelector('app-alert')!;
		expect(dialog.textContent).toContain('You were removed');
		press(dialog.querySelector('app-btn')!);
		await settle();
	});

	it('alerts once however many screens are listening', async () => {
		// Every in-room screen wires the same two events, and a screen still finishing its exit
		// animation is still wired — so one dropped connection reaches several listeners at once
		// and used to open one modal per listener, with nothing to dismiss them but the player.
		const screens = [
			document.createElement('app-online-charselect'),
			document.createElement('app-stageselect'),
			document.createElement('app-waitingroom'),
		];
		for (const s of screens) document.body.appendChild(s);
		await settle();

		fire('disconnected');
		await settle();
		expect(document.querySelectorAll('app-alert')).toHaveLength(1);

		press(document.querySelector('app-alert')!.querySelector('app-btn')!);
		await settle();
		for (const s of screens) s.remove();
	});

	// The dead screen: the room closes (or the host leaves) and, while that alert is still up, the
	// socket dies. The second event used to be swallowed as a repeat of the first, navigation and all.
	it('a connection lost behind another alert still gets its own alert and its way out', async () => {
		const { nav } = await import('../src/app');
		const screen = document.createElement('app-online-charselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		vi.mocked(nav.toRoomList).mockClear();
		vi.mocked(nav.toMenu).mockClear();

		fire('closed');
		fire('disconnected');
		await settle();
		expect(document.querySelectorAll('app-alert')).toHaveLength(1);
		press(document.querySelector('app-alert')!.querySelector('app-btn')!);
		await settle();
		expect(nav.toRoomList).toHaveBeenCalledOnce();
		expect(nav.toMenu).not.toHaveBeenCalled();

		const second = document.querySelector('app-alert');
		expect(second).not.toBeNull();
		press(second!.querySelector('app-btn')!);
		await settle();
		expect(netSource()).toBeNull();
		expect(nav.toMenu).toHaveBeenCalledOnce();
	});

	it('a room closing after the connection is already lost says nothing more', async () => {
		const { nav } = await import('../src/app');
		const screen = document.createElement('app-online-charselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		vi.mocked(nav.toRoomList).mockClear();

		fire('disconnected');
		fire('closed');
		await settle();
		press(document.querySelector('app-alert')!.querySelector('app-btn')!);
		await settle();
		expect(document.querySelector('app-alert')).toBeNull();
		expect(nav.toRoomList).not.toHaveBeenCalled();
	});

	it("'disconnected' alerts, drops the stale connection, then returns everyone to the main menu", async () => {
		const { nav } = await import('../src/app');
		const screen = document.createElement('app-online-charselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();

		fire('disconnected');
		await settle();
		const dialog = document.querySelector('app-alert');
		expect(dialog).not.toBeNull();
		press(dialog!.querySelector('app-btn')!);
		await settle();
		expect(netSource()).toBeNull();
		expect(nav.toMenu).toHaveBeenCalledOnce();
	});
});
