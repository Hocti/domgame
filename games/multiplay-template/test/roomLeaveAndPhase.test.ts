// Two ways a room could be left with nobody able to get back into step with it.
//
// **1. Leaving as host was indistinguishable from crashing as host.** Both produced the transport's
// automatic migration, so pressing Leave handed the room to whoever happened to be next in line,
// mid-selection, with no say in it. Automatic migration is the right rule for a *dropped*
// connection and the wrong one for a decision — so a host that leaves on purpose is asked what they
// meant (`screens/LeaveRoomPanel.ts`).
//
// **2. A screen that never heard the write that created it.** `phase` routing is one-shot and
// guarded on having seen the phase, so that a room event arriving *before* the write that moved the
// phase cannot bounce everyone out of a match that is starting normally. But the guard was only
// ever satisfied by a *later* event: the write that put the screen on screen was handled by the
// screen before it, and this one subscribes afterwards. With a quiet host — one that writes nothing
// else before it goes — the guard stayed false, and the rollback to the waiting room was ignored:
// the new host sat in character select, alone, while everybody who rejoined sat in the waiting room
// being told to wait for it.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { initGameI18n } from '../src/i18n';
import { disconnect, setNetSourceForTest } from '../src/net/transport';
import { FakeNetSource } from '../src/net/fakeSource';
import { safeLeaveRoom } from '../src/screens/netLifecycle';
import type { MemberRow } from '../src/net/viewModel';
import '../src/components';
import '../src/screens/WaitingRoomScreen';
import '../src/screens/OnlineCharSelectScreen';

vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return {
		...actual,
		nav: {
			...actual.nav,
			toOnlineCharSelect: vi.fn(),
			toStageSelect: vi.fn(),
			toWaitingRoom: vi.fn(),
			toRoomList: vi.fn(),
			toMenu: vi.fn(),
		},
	};
});

/** Waits for a condition, not for a guessed duration: the panel is a dynamic `import()` and its `close()` is animated. */
const until = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 10 });
const leavePanels = () => document.querySelectorAll('app-leaveroom');

const guest = (over: Partial<MemberRow> = {}): MemberRow => ({
	id: 'g1',
	name: 'Guest',
	isHost: false,
	ready: false,
	link: 'connected',
	isSelf: false,
	data: {},
	...over,
});

let src: FakeNetSource;
const emit = (event: string) => (src as unknown as { emit(e: string): void }).emit(event);

beforeAll(() => {
	initGameI18n();
	UIMaster._resetForTest();
	const div = document.createElement('div');
	document.body.appendChild(div);
	UIMaster.create(div as HTMLDivElement);
});

beforeEach(async () => {
	vi.clearAllMocks();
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
});

afterEach(async () => {
	await UIMaster.instance.closeAllPanel();
	disconnect();
});

/** The leave panel's buttons, in render order: hand over, close, cancel. */
function leaveButtons(): { doPress(): boolean }[] {
	const panel = document.querySelector('app-leaveroom');
	return [...(panel?.querySelectorAll('app-btn') ?? [])] as unknown as { doPress(): boolean }[];
}

describe('leaving a room as its host', () => {
	it('goes straight out when nobody else is in the room', async () => {
		const left = vi.fn();
		safeLeaveRoom(left);
		await until(() => expect(left).toHaveBeenCalledOnce());
		expect(leavePanels()).toHaveLength(0);
	});

	it('goes straight out for a guest, however many people are in the room', async () => {
		const room = src.currentRoom()!;
		room.members[0]!.isHost = false;
		room.members.push(guest({ id: 'h1', name: 'Someone', isHost: true }));
		const left = vi.fn();
		safeLeaveRoom(left);
		await until(() => expect(left).toHaveBeenCalledOnce());
		expect(leavePanels()).toHaveLength(0);
	});

	it('asks first when other players are still here, and cancel really does nothing', async () => {
		src.currentRoom()!.members.push(guest());
		const left = vi.fn();
		safeLeaveRoom(left);
		await until(() => expect(leaveButtons()).toHaveLength(3));

		const panel = document.querySelector('app-leaveroom');
		// Named, not anonymous: "hand it to Guest" is a decision a player can make.
		expect(panel!.textContent).toContain('Guest');

		leaveButtons()[2]!.doPress();
		// Gone, not merely hidden: a kept instance would answer the *next* Leave with this one's
		// successor and this one's callback. See the panel's `suspendOnExit`.
		await until(() => expect(leavePanels()).toHaveLength(0));
		expect(left).not.toHaveBeenCalled();
		expect(src.currentRoom()).not.toBeNull();
		expect(src.currentRoom()!.members.find((m) => m.isSelf)!.isHost).toBe(true);
	});

	it('hands the room over before going, so the successor is the one that was chosen', async () => {
		src.currentRoom()!.members.push(guest());
		const transfer = vi.spyOn(src, 'transferHost');
		const leave = vi.spyOn(src, 'leaveRoom');
		const left = vi.fn();
		safeLeaveRoom(left);
		await until(() => expect(leaveButtons()).toHaveLength(3));

		leaveButtons()[0]!.doPress();
		// The handover is a round trip of its own, before the leave.
		await until(() => expect(left).toHaveBeenCalledOnce());
		expect(transfer).toHaveBeenCalledWith('g1');
		// Order matters: a `transferHost` from a machine that has already left is refused, and the
		// transport's own migration would have picked the successor a beat earlier.
		expect(transfer.mock.invocationCallOrder[0]!).toBeLessThan(leave.mock.invocationCallOrder[0]!);
	});

	it('closes the room for everyone when that is what was asked for', async () => {
		src.currentRoom()!.members.push(guest());
		const close = vi.spyOn(src, 'closeRoom');
		const transfer = vi.spyOn(src, 'transferHost');
		const left = vi.fn();
		safeLeaveRoom(left);
		await until(() => expect(leaveButtons()).toHaveLength(3));

		leaveButtons()[1]!.doPress();
		await until(() => expect(left).toHaveBeenCalledOnce());
		expect(close).toHaveBeenCalledOnce();
		expect(transfer).not.toHaveBeenCalled();
	});
});

describe('a selection screen whose host went quiet', () => {
	it('unwinds to the waiting room even though it never heard the write that put it here', async () => {
		// Exactly the state `WaitingRoomScreen` routes on — and note that no `'room'` event is
		// emitted after this point until the rollback itself, which is the whole scenario: a host
		// that pressed Start and then left without touching anything else.
		const room = src.currentRoom()!;
		room.room.state = 'playing';
		room.room.data = { ...room.room.data, phase: 'charselect' };
		room.members[0]!.isHost = false;
		room.members.push(guest({ id: 'h1', name: 'Someone', isHost: true }));

		const screen = document.createElement('app-online-charselect');
		// It subscribes in connectedCallback, so it is listening once showMain has put it in the DOM.
		await UIMaster.instance.showMain(screen as never);

		// The host goes; this machine inherits the room and rolls it back to a lobby
		// (`netLifecycle.wireHostHandover` → `reopen()`), which clears `phase`.
		room.members = room.members.filter((m) => m.id !== 'h1');
		room.members[0]!.isHost = true;
		emit('members');
		room.room.state = 'lobby';
		room.room.data = { ...room.room.data, phase: undefined as unknown as string };
		delete (room.room.data as Record<string, string>).phase;
		emit('room');

		const { nav } = await import('../src/app');
		await until(() => expect(nav.toWaitingRoom).toHaveBeenCalled());
	});
});
