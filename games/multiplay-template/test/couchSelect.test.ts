// Several controllers on one machine, on the *shared* selection screen — the same one an online
// room uses. There used to be a second screen for this (`CharSelectScreen`) and a second lobby
// (`LobbyScreen`); this file is what replaced both.
//
// What it holds is no longer couch-only, and that is the point: since `net/seats.ts`, "more than
// one player on this machine" is one member with several **seats**, which is exactly the shape an
// online member has. A local room is simply the case where that member is the only one — so every
// assertion here about joining, cursors, columns and colours is an assertion about the online path
// too, run without a server.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster, PRIMARY, withParticipant } from 'domgameui';
import { UIButton, UIButtonOptional, InputSource, type Input, type InputGroup } from 'controlwrap';
import { connectLocal, disconnect, netSource } from '../src/net/transport';
import { mySeats, roomSeats } from '../src/net/seats';
import { initGameI18n } from '../src/i18n';
import { PALETTE } from '../src/game/palette';
import '../src/components';
import '../src/screens/OnlineCharSelectScreen';

vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return {
		...actual,
		nav: { ...actual.nav, toStageSelect: vi.fn(), toMenu: vi.fn(), localControllerIndex: () => 0 },
	};
});

const settle = () => new Promise((r) => setTimeout(r, 60));
const idle: Input = { ui_tap: [], ui_pressing: [], ui_repeat: [] };
const tap = (key: string): Input => ({ ...idle, ui_tap: [key] });

/**
 * One frame in which each listed controller sends `key`, and every other one sends nothing.
 *
 * Five channels, so "a fifth controller tries to sit down" is something a test can express. Pad 0
 * also feeds the merged UI channel, because that is what controlwrap does with the main controller
 * in `UIInputMode.multi` — and it is the channel the screen reads while there is only one seat.
 */
function frame(presses: Record<number, string>): InputGroup {
	const player: Record<number, Input> = {};
	for (let i = 0; i < 5; i++) player[i] = presses[i] ? tap(presses[i]!) : { ...idle };
	return { [InputSource.ui]: player[0]!, [InputSource.system]: idle, [InputSource.player]: player };
}

/**
 * One frame, delivered the way `UIMaster.frameUpdate` delivers it.
 *
 * Both entry points, always: on the single-cursor path domgameui calls `captureAllInput` *and*
 * `captureInput`, and the screen's own guard is what decides which of them acts. A test that
 * called only one would be testing a routing the app never performs — and would pass or fail for
 * the wrong reason the moment a second seat changes which path is live.
 */
function send(presses: Record<number, string>): void {
	const g = frame(presses);
	screen.captureAllInput(g);
	screen.captureInput(g[InputSource.ui]);
}

/** One frame with `key` *held down* rather than tapped — what a hold is made of. */
function sendHold(key: string): void {
	const held: Input = { ...idle, ui_pressing: [key] };
	const player: Record<number, Input> = { 0: held };
	for (let i = 1; i < 5; i++) player[i] = { ...idle };
	screen.captureAllInput({ [InputSource.ui]: held, [InputSource.system]: idle, [InputSource.player]: player });
}

let screen: HTMLElement & { captureAllInput(g: InputGroup): boolean; captureInput(ip: Input): boolean };

async function openCouchRoom(): Promise<void> {
	const src = connectLocal('P1');
	await src.createRoom({
		name: 'Local',
		maxMembers: 4,
		visibility: 'private',
		password: '',
		mode: 'classic',
		level: 'neon',
		region: 'local',
	});
	await src.setRoomData({ targetScore: '5', phase: 'charselect', cpus: '[]' });
	screen = document.createElement('app-online-charselect') as never;
	await UIMaster.instance.showMain(screen as never);
	await settle();
}

const members = () => netSource()!.currentRoom()!.members;
/** Read seats the way the screen does — local list first, so an edit is visible immediately. */
const seats = () => roomSeats(members(), (m) => (m.isSelf ? mySeats.peek() : undefined));
const seatOf = (pad: number) => seats().find((s) => s.pad === pad);

beforeAll(() => {
	localStorage.clear();
	initGameI18n();
	UIMaster._resetForTest();
	const div = document.createElement('div');
	document.body.appendChild(div);
	UIMaster.create(div as HTMLDivElement);
});

beforeEach(async () => {
	vi.clearAllMocks();
	await openCouchRoom();
});

afterEach(() => disconnect());

describe('one machine, several seats', () => {
	it('seats the player who opened the room, and nobody else yet', () => {
		expect(members()).toHaveLength(1); // one machine is one member, always
		expect(seats()).toHaveLength(1);
		expect(seatOf(0)).toBeDefined();
		expect(members()[0]!.isHost).toBe(true);
	});

	it('an unseated controller joins by confirming, and gets a seat of its own', async () => {
		send({ 1: UIButton.confirm });
		await settle();
		expect(members()).toHaveLength(1); // still one machine…
		expect(seats()).toHaveLength(2); // …with two people at it
		const joined = seatOf(1)!;
		expect(joined.isLocal).toBe(true);
		expect(joined.team).toBe('right'); // seated on the emptier side straight away
	});

	it('does not seat the same controller twice', async () => {
		send({ 1: UIButton.confirm });
		await settle();
		send({ 1: UIButton.confirm });
		await settle();
		expect(seats()).toHaveLength(2);
	});

	it('fills the field and then refuses, rather than seating a fifth paddle', async () => {
		for (const pad of [1, 2, 3]) {
			send({ [pad]: UIButton.confirm });
			await settle();
		}
		expect(seats()).toHaveLength(4);
		send({ 4: UIButton.confirm });
		await settle();
		expect(seats()).toHaveLength(4);
	});

	it('gives every seat its own cursor and its own column', async () => {
		send({ 1: UIButton.confirm });
		await settle();
		const columns = [...screen.querySelectorAll('app-partition[name=myseat]')] as unknown as { owner: string }[];
		expect(columns).toHaveLength(2);
		// one partition per seat, each gated to that seat's own participant
		expect(columns.map((c) => c.owner).sort()).toEqual([PRIMARY, 'seat-1'].sort());
	});

	it('shows one stat card beside the grid alone, and one per column once someone joins', async () => {
		expect(screen.querySelectorAll('app-charstats')).toHaveLength(1);
		expect(screen.querySelectorAll('app-partition[name=myseat] app-charstats')).toHaveLength(0);

		send({ 1: UIButton.confirm });
		await settle();
		// Two cursors are on two different swatches, so there is no *one* card to show — each
		// column carries its own instead.
		expect(screen.querySelectorAll('app-partition[name=myseat] app-charstats')).toHaveLength(2);
	});
});

describe('two seats choosing at once', () => {
	const swatches = () =>
		[...screen.querySelectorAll('app-grid[name=colours] app-colorswatch')] as unknown as {
			doPress(): boolean;
			mine: boolean;
			labels: string;
		}[];

	beforeEach(async () => {
		send({ 1: UIButton.confirm });
		await settle();
	});

	it('each seat commits to its own colour', async () => {
		withParticipant(PRIMARY, () => swatches()[2]!.doPress());
		await settle();
		withParticipant('seat-1', () => swatches()[5]!.doPress());
		await settle();

		expect(seatOf(0)!.color).toBe(2);
		expect(seatOf(1)!.color).toBe(5);
	});

	it('two seats writing at once do not lose each other’s change', async () => {
		// The reason `mySeats` is a local copy: one key holds the whole list, so two edits inside
		// one round trip would each read the array as it was before the other.
		withParticipant(PRIMARY, () => swatches()[2]!.doPress());
		withParticipant('seat-1', () => swatches()[5]!.doPress());
		await settle();
		expect(seatOf(0)!.color).toBe(2);
		expect(seatOf(1)!.color).toBe(5);
	});

	it('a colour someone already holds cannot be taken by the other seat', async () => {
		withParticipant(PRIMARY, () => swatches()[3]!.doPress());
		await settle();
		withParticipant('seat-1', () => swatches()[3]!.doPress());
		await settle();

		expect(seatOf(0)!.color).toBe(3);
		expect(seatOf(1)!.color).toBeUndefined();
	});

	it('a seat can hand its colour back without disturbing anyone else', async () => {
		withParticipant(PRIMARY, () => swatches()[1]!.doPress());
		await settle();
		withParticipant('seat-1', () => swatches()[4]!.doPress());
		await settle();

		send({ 1: UIButtonOptional.cancel });
		await settle();
		expect(seatOf(1)!.color).toBeUndefined();
		expect(seatOf(0)!.color).toBe(1); // untouched
		expect(seats()).toHaveLength(2); // cancel gave the colour back, it did not stand up
	});

	it('the colour a seat picked is the character it plays', async () => {
		withParticipant('seat-1', () => swatches()[6]!.doPress());
		await settle();
		const card = screen.querySelector(`app-partition[data-seat="${seatOf(1)!.id}"] app-charstats`) as unknown as {
			charId: number;
		};
		expect(card.charId).toBe(6);
		expect(PALETTE[6]).toBeTruthy();
	});
});

// The seat row is the only place the CPU roster can be edited now — the LB/RB/LT/RT and F1–F4
// "add/remove CPU" hotkeys are gone (see src/input.ts). That makes these the tests that decide
// whether a pad can manage a match at all: if the cursor cannot reach the CPU and empty columns,
// nothing else can put a CPU in one.
describe('walking the seat row', () => {
	const row = () =>
		screen.querySelector('app-hori[name=seats]') as unknown as {
			cursorChildFor(pid: string): Element | undefined;
		};
	const columnFor = (pid: string) => row().cursorChildFor(pid);
	const swatches = () =>
		[...screen.querySelectorAll('app-grid[name=colours] app-colorswatch')] as unknown as { doPress(): boolean }[];

	beforeEach(async () => {
		// A second seat, so the screen is on the multi-cursor path — otherwise LB/RB arrives on the
		// merged UI channel instead of this seat's own.
		send({ 1: UIButton.confirm });
		await settle();
		// Committing a colour is what drops a cursor into the row in the first place.
		withParticipant(PRIMARY, () => swatches()[2]!.doPress());
		await settle();
	});

	it('LB/RB step my cursor across the row and into the empty columns', async () => {
		expect(columnFor(PRIMARY)!.getAttribute('name')).toBe('myseat');

		send({ 0: UIButtonOptional.nextTab });
		await settle();
		expect(columnFor(PRIMARY)!.getAttribute('name')).toBe('addcpu');

		send({ 0: UIButtonOptional.prevTab });
		await settle();
		expect(columnFor(PRIMARY)!.getAttribute('name')).toBe('myseat');
	});

	it('confirm on an empty column seats a CPU, and cancel on that column takes it away again', async () => {
		send({ 0: UIButtonOptional.nextTab });
		await settle();
		(columnFor(PRIMARY) as unknown as { doPress(): boolean }).doPress();
		await settle();

		const cpus = () => JSON.parse(netSource()!.currentRoom()!.room.data.cpus ?? '[]') as unknown[];
		expect(cpus()).toHaveLength(1);
		// The cursor followed the CPU into the column it now fills, so cancel is its exact undo.
		expect(columnFor(PRIMARY)!.getAttribute('name')).toBe('cpuseat');

		send({ 0: UIButtonOptional.cancel });
		await settle();
		expect(cpus()).toHaveLength(0);
		expect(seats()).toHaveLength(2); // it removed a CPU, not a seat
	});

	it("never steps into another player's column, however far it walks", async () => {
		withParticipant('seat-1', () => swatches()[5]!.doPress());
		await settle();

		const mine = seatOf(0)!.id;
		const theirs = seatOf(1)!.id;
		const seen = new Set<string>();
		for (let i = 0; i < 6; i++) {
			send({ 0: UIButtonOptional.nextTab });
			await settle();
			const col = columnFor(PRIMARY)!;
			seen.add(col.getAttribute('data-seat') ?? col.getAttribute('name')!);
		}
		expect(seen.has(theirs)).toBe(false);
		expect(seen.has(mine)).toBe(true);
		expect(columnFor('seat-1')!.getAttribute('data-seat')).toBe(theirs);
	});
});

describe('the match this room builds', () => {
	it('gives each local seat its own controller, and each their own character', async () => {
		const { matchConfigFrom } = await import('../src/net/matchSetup');
		send({ 1: UIButton.confirm });
		await settle();
		const swatches = [...screen.querySelectorAll('app-grid[name=colours] app-colorswatch')] as unknown as {
			doPress(): boolean;
		}[];
		withParticipant(PRIMARY, () => swatches[2]!.doPress());
		await settle();
		withParticipant('seat-1', () => swatches[5]!.doPress());
		await settle();

		const r = netSource()!.currentRoom()!;
		const config = matchConfigFrom(r.room, r.members, 0);
		expect(config.players).toHaveLength(2);
		// Both are humans on this machine, on *different* pads — which is the whole feature.
		expect(config.players.map((p) => p.controllerIndex).sort()).toEqual([0, 1]);
		expect(config.players.every((p) => !p.cpu)).toBe(true);
		expect(config.players.map((p) => p.charId).sort()).toEqual([2, 5]);
		// Joining put the second seat on the emptier side, so the two are opponents by default.
		expect(config.players.map((p) => p.team).sort()).toEqual(['left', 'right']);
	});
});

describe('leaving', () => {
	it('a joined seat stands up on cancel, and the room carries on', async () => {
		send({ 1: UIButton.confirm });
		await settle();
		expect(seats()).toHaveLength(2);

		send({ 1: UIButtonOptional.cancel });
		await settle();
		expect(seats()).toHaveLength(1);
		expect(netSource()).not.toBeNull(); // the room is still open
	});

	it('the machine’s first seat stands up too, and does not take the room with it', async () => {
		// Cancel is the small, local undo (give a CPU back, un-ready, un-pick, stand up) and it
		// stops there. Leaving the *room* used to be the bottom of that stack, which put the one
		// irreversible thing on the screen one press past the harmless ones — it is a held
		// start/escape now, and the first seat stands up like any other.
		const { nav } = await import('../src/app');
		send({ 0: UIButtonOptional.cancel });
		await settle();
		expect(nav.toMenu).not.toHaveBeenCalled();
		expect(netSource()).not.toBeNull();
		expect(seats()).toHaveLength(0);
	});

	it('offers the empty slot back — [Join] re-seats the player who stood up', async () => {
		send({ 0: UIButtonOptional.cancel });
		await settle();
		expect(seats()).toHaveLength(0);

		const join = screen.querySelector('app-partition[name=myslot] app-btn[name=join]') as unknown as {
			doPress(): boolean;
		} | null;
		expect(join).not.toBeNull();
		withParticipant(PRIMARY, () => join!.doPress());
		await settle();
		expect(seats()).toHaveLength(1);
	});

	it('leaves on a held start/escape', async () => {
		const { nav } = await import('../src/app');
		// Armed on a frame with nothing held — a key already down when the screen appeared is not
		// the start of a gesture (see `screens/startHold.ts`).
		send({});
		sendHold(UIButton.escape);
		await settle();
		expect(nav.toMenu).not.toHaveBeenCalled(); // a hold in progress is not a hold

		vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 2000);
		sendHold(UIButton.escape);
		await settle();
		vi.restoreAllMocks();
		expect(nav.toMenu).toHaveBeenCalled();
		expect(netSource()).toBeNull();
	});
});

/**
 * Nobody seated, two CPUs: a match, and the reason standing up out of your own column is allowed
 * at all. The thing to get right is *when* it leaves — with no seats there is no Ready to count,
 * so "everyone is ready" would be true of an empty room and the host would bolt for the venue
 * screen the instant the roster became playable (and again on every [Back] into this screen).
 */
describe('a roster of nothing but CPUs', () => {
	const ticks = () => new Promise((r) => setTimeout(r, 400)); // several 150ms host ticks
	const slotBtn = (name: string) =>
		screen.querySelector(`app-partition[name=myslot] app-btn[name=${name}]`) as unknown as {
			doPress(): boolean;
		} | null;

	beforeEach(async () => {
		await netSource()!.setRoomData({
			cpus: JSON.stringify([
				{ id: 1, team: 'left', colorIdx: 0, cpuLevel: 3 },
				{ id: 2, team: 'right', colorIdx: 1, cpuLevel: 3 },
			]),
		});
		send({ 0: UIButtonOptional.cancel }); // player 1 stands up
		await settle();
		expect(seats()).toHaveLength(0);
	});

	it('waits to be sent off rather than starting the moment the last player stands up', async () => {
		const { nav } = await import('../src/app');
		await ticks();
		expect(nav.toStageSelect).not.toHaveBeenCalled();
		expect(netSource()!.currentRoom()!.room.data.phase).toBe('charselect');
	});

	it('starts on [Start] — the Ready nobody is there to press', async () => {
		const { nav } = await import('../src/app');
		const start = slotBtn('startcpu');
		expect(start).not.toBeNull();
		withParticipant(PRIMARY, () => start!.doPress());
		await ticks();
		expect(nav.toStageSelect).toHaveBeenCalled();
	});

	it('offers [Start] only while the CPUs actually make a match', async () => {
		await netSource()!.setRoomData({
			cpus: JSON.stringify([{ id: 1, team: 'left', colorIdx: 0, cpuLevel: 3 }]), // one side only
		});
		await settle();
		expect(slotBtn('startcpu')).toBeNull();
		expect(slotBtn('join')).not.toBeNull(); // …but the way back in never goes away
	});
});
