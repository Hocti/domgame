// WaitingRoomScreen's reaction to someone vanishing while the roster is still being put together
// — the one screen among the online ones with no test file of its own yet. Unlike the mid-match
// case (`gameScreenHostLeft.test.ts`) or mid-selection (`onlineCharSelectScreens.test.ts`'s
// `wireHostHandover`), nothing has been decided yet here — the room is still `'lobby'` — so both
// directions are meant to be *quiet*: `connectedCallback`'s own `'members'` listener just
// re-renders (WaitingRoomScreen.ts:56), and a host swap re-crowns the new host on the next render
// with no alert, because there is no half-made match state to unwind (contrast
// `netLifecycle.ts`'s `wireHostHandover`, which exists specifically for the screens *after* this
// one). This file is the record that both of those actually hold, not an assumption.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { initGameI18n } from '../src/i18n';
import { disconnect, netSource, setNetSourceForTest } from '../src/net/transport';
import { FakeNetSource } from '../src/net/fakeSource';
import type { MemberRow } from '../src/net/viewModel';
import '../src/components';
import '../src/screens/WaitingRoomScreen';

vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return { ...actual, nav: { ...actual.nav, toOnlineCharSelect: vi.fn(), toRoomList: vi.fn() } };
});

const settle = () => new Promise((r) => setTimeout(r, 60));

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

describe('WaitingRoomScreen: a joiner disconnecting', () => {
	it('drops out of the roster and the blocker text comes back, with no alert', async () => {
		src.currentRoom()!.members.push(guest());
		const screen = document.createElement('app-waitingroom');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		expect(screen.textContent).toContain('Guest');
		expect(screen.textContent).not.toContain('At least two players');

		src.currentRoom()!.members = src.currentRoom()!.members.filter((m) => m.id !== 'g1');
		(src as unknown as { emit(e: string): void }).emit('members');
		await settle();

		expect(screen.textContent).not.toContain('Guest');
		expect(screen.textContent).toContain('At least two players are needed.');
		expect(document.querySelector('app-alert')).toBeNull();
	});
});

describe('WaitingRoomScreen: joining between games', () => {
	it('allows a host to start alone when enabled, then admits waiting members at character select', async () => {
		const room = src.currentRoom()!;
		room.room.data = { allowMidgameJoin: 'true' };
		const screen = document.createElement('app-waitingroom');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		expect(screen.querySelector('app-btn[name=start]')?.getAttribute('lock')).toBeNull();

		room.room.state = 'playing';
		room.room.data = { ...room.room.data, phase: 'starting' };
		(src as unknown as { emit(e: string): void }).emit('room');
		await settle();
		expect(screen.textContent).toContain('Match in progress');

		room.room.data = { ...room.room.data, phase: 'charselect' };
		(src as unknown as { emit(e: string): void }).emit('room');
		await settle();
		const { nav } = await import('../src/app');
		expect(nav.toOnlineCharSelect).toHaveBeenCalledOnce();
	});
});

describe('WaitingRoomScreen: the host disconnecting', () => {
	it('re-crowns the new host on the next render, with no alert (nothing to unwind pre-selection)', async () => {
		src.currentRoom()!.members.push(guest());
		const screen = document.createElement('app-waitingroom');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		// This machine is the room's own host in FakeNetSource's fixture — start it as the guest
		// side of a host departure instead, the case with a UI to check (the crown moving, [Start]
		// appearing where "Waiting for the host…" was).
		const room = src.currentRoom()!;
		room.members[0]!.isHost = false;
		room.members = room.members.filter((m) => m.id !== 'g1').concat(guest({ id: 'g1', isHost: true }));
		(src as unknown as { emit(e: string): void }).emit('members');
		await settle();
		expect(screen.textContent).toContain('Waiting for the host to start…');

		// Auto-migration: the remaining member (this machine) is promoted, in the same event a real
		// `hostAutoMigrate` transport delivers.
		room.members = room.members.filter((m) => m.id !== 'g1');
		room.members[0]!.isHost = true;
		(src as unknown as { emit(e: string): void }).emit('members');
		await settle();

		expect(screen.querySelector('app-btn[name=start]')).not.toBeNull();
		expect(document.querySelector('app-alert')).toBeNull();
		expect(netSource()).toBe(src); // quiet: no disconnect, no reconnection, nothing torn down
	});
});
