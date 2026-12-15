// Two ways a room could be left with nobody able to get back into step with it.
//
// **1. Leaving as host was indistinguishable from crashing as host.** Both produced the transport's
// automatic migration, so pressing Leave handed the room to whoever happened to be next in line.
// That is the right rule for a *dropped* connection and the wrong one for a decision — so a host
// with company chooses who runs the room from here, or closes it (`roompanel`'s `LeavePanel`).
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
import { askToLeaveRoom, initGameRoomPanel, roomPanelFrame } from '../src/net/roomPanel';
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
const leavePanels = () => document.querySelectorAll('rp-leave');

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
	initGameRoomPanel();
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
	roomPanelFrame({});
});

afterEach(async () => {
	await UIMaster.instance.closeAllPanel();
	disconnect();
});

/** The leave panel's buttons, in render order. */
const buttons = () =>
	[...document.querySelectorAll('rp-leave rp-btn')] as unknown as { label: string; doPress(): boolean }[];

async function ask(count: number): Promise<void> {
	askToLeaveRoom();
	await until(() => expect(buttons()).toHaveLength(count));
}

describe('leaving a room', () => {
	it('is one question for a guest, and takes nobody else along', async () => {
		const { nav } = await import('../src/app');
		const room = src.currentRoom()!;
		room.members[0]!.isHost = false;
		room.members.push(guest({ id: 'h1', name: 'Someone', isHost: true }));
		const close = vi.spyOn(src, 'closeRoom');
		await ask(2); // leave, stay
		buttons()[0]!.doPress();
		await until(() => expect(nav.toRoomList).toHaveBeenCalledOnce());
		expect(close).not.toHaveBeenCalled();
	});

	it('names everybody a host could hand the room to, and staying changes nothing', async () => {
		src.currentRoom()!.members.push(guest(), guest({ id: 'g2', name: 'Second' }));
		await ask(4); // two successors, close, stay
		expect(buttons()[0]!.label).toContain('Guest');
		expect(buttons()[1]!.label).toContain('Second');

		buttons()[3]!.doPress();
		// Gone, not merely hidden: a kept instance would answer the next Leave with this one's names.
		await until(() => expect(leavePanels()).toHaveLength(0));
		expect(src.currentRoom()!.members.find((m) => m.isSelf)!.isHost).toBe(true);
	});

	it('hands the room to the chosen one before going, and does not close it', async () => {
		const { nav } = await import('../src/app');
		src.currentRoom()!.members.push(guest(), guest({ id: 'g2', name: 'Second' }));
		const transfer = vi.spyOn(src, 'transferHost');
		const leave = vi.spyOn(src, 'leaveRoom');
		const close = vi.spyOn(src, 'closeRoom');
		await ask(4);
		buttons()[1]!.doPress();
		await until(() => expect(nav.toRoomList).toHaveBeenCalledOnce());
		expect(transfer).toHaveBeenCalledWith('g2');
		// A `transferHost` from a machine that has already left is refused.
		expect(transfer.mock.invocationCallOrder[0]!).toBeLessThan(leave.mock.invocationCallOrder[0]!);
		expect(close).not.toHaveBeenCalled();
	});

	it('closes the room for everyone when that is what was asked for', async () => {
		const { nav } = await import('../src/app');
		src.currentRoom()!.members.push(guest());
		const close = vi.spyOn(src, 'closeRoom');
		const transfer = vi.spyOn(src, 'transferHost');
		await ask(3);
		buttons()[1]!.doPress();
		await until(() => expect(nav.toRoomList).toHaveBeenCalledOnce());
		expect(close).toHaveBeenCalledOnce();
		expect(transfer).not.toHaveBeenCalled();
	});

	it('offers no hand-over while a match runs, and says what to do first', async () => {
		src.currentRoom()!.members.push(guest());
		await src.setRoomData({ phase: 'starting' });
		await ask(2);
		expect(document.querySelector('rp-leave')!.textContent).toContain('end the match first');
	});
});

describe('a selection screen whose host handed the room over', () => {
	it('goes on under the new one, for as long as the old host is still there', async () => {
		const room = src.currentRoom()!;
		room.room.data = { ...room.room.data, phase: 'charselect' };
		room.members[0]!.isHost = false;
		room.members.push(guest({ id: 'h1', name: 'Someone', isHost: true }));
		const reopen = vi.spyOn(src, 'reopen');
		await UIMaster.instance.showMain(document.createElement('app-online-charselect') as never);

		room.members[0]!.isHost = true;
		room.members[1]!.isHost = false;
		emit('members');
		room.members = room.members.filter((m) => m.id !== 'h1');
		emit('members');
		expect(reopen).not.toHaveBeenCalled();
		expect(document.querySelector('app-alert')).toBeNull();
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
