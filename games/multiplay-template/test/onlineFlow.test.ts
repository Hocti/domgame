// Walks the whole lobby flow the way a player does — connect, browse, join, ready, start —
// and asserts the things that are easy to break from a distance: that every screen renders,
// that the locked transports are *shown* rather than dropped, and that [Start] is host-only and
// refuses until the room is actually ready.
//
// It does not test looks. It tests that the five screens exist, agree on the same NetSource,
// and hand off to each other; a render that throws (a missing property, a null room) fails here
// rather than in front of someone with a gamepad.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { disconnect, netSource, setNetSourceForTest, transports } from '../src/net/transport';
import { FakeNetSource } from '../src/net/fakeSource';
import { DIRECTORY_GAME_ID, GAME_VERSION, ONLINE_ROOM_GAME } from '../src/identity';
import { overridePlatform } from 'platform_env';
import type { RoomTable } from '../src/components/RoomTable';
import '../src/components';
import '../src/screens/TransportPanel';
import '../src/screens/RoomListScreen';
import '../src/screens/WaitingRoomScreen';

// This suite mounts screens directly (see `mount` below), never through `app.ts`'s `boot()`, so
// the module-level `uim` a real nav method needs is never set. `toOnlineCharSelect` is the one nav
// call this file's own [Start] test reaches — stub just that one rather than booting the whole app.
vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return { ...actual, nav: { ...actual.nav, toOnlineCharSelect: vi.fn() } };
});

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => {
	for (let i = 0; i < 6; i++) await tick();
};
/** Long enough for the fake source's deliberate fetch latency, plus the render it triggers. */
const fetched = async () => {
	await new Promise((r) => setTimeout(r, 300));
	await settle();
};

async function mount<T extends HTMLElement>(tag: string): Promise<T> {
	const el = document.createElement(tag) as T;
	document.body.appendChild(el);
	await settle();
	return el;
}

beforeEach(() => {
	// `mocksteam` opens a real socket now (see transport.ts) — this suite wants FakeNetSource's
	// hostile, deterministic fixtures, so it installs one directly rather than going through a
	// transport at all.
	setNetSourceForTest(new FakeNetSource('Hocti'));
});

afterEach(() => {
	disconnect();
	document.body.innerHTML = '';
});

describe('the online lobby flow', () => {
	it('offers every online transport, and each one asks its own question first', () => {
		const list = transports().filter((t) => t.available);
		// All of these reach a netlobby server and differ only in what they may do underneath —
		// see `connect()`. None can guess where that server is, so all of them ask.
		for (const id of ['mocksteam', 'join', 'ws'] as const) {
			const tr = list.find((t) => t.id === id)!;
			expect(tr.enabled).toBe(true);
			expect(tr.lockReason).toBeUndefined();
			expect(tr.form).toBe('connect');
		}
		// A directory takes a different kind of address and opens a different panel — the two are
		// not one form with a branch in it (see `DirectoryPanel`'s header).
		expect(list.find((t) => t.id === 'directory')!.form).toBe('directory');

		// Steam is one of the two rows that really are absent — outside the Steam shell it cannot
		// work at all, and a lockhelp for "you are not in the Steam client" explains nothing.
		expect(list.find((t) => t.id === 'steam')).toBeUndefined();
		// Hosting is the other: a browser tab has no runtime that can listen on a socket, so this
		// is not a feature this build will one day gain.
		expect(list.find((t) => t.id === 'host')).toBeUndefined();
	});

	it('lists online rooms by game and version, and never in a Steam build', () => {
		expect(ONLINE_ROOM_GAME).toBe(`${DIRECTORY_GAME_ID}@${GAME_VERSION}`);
		overridePlatform({ target: 'steam' });
		try {
			expect(transports().find((t) => t.id === 'online')?.available).toBe(false);
		} finally {
			overridePlatform({ target: undefined });
		}
	});

	it('renders the transport panel with one row per available transport', async () => {
		const panel = await mount('app-transport-panel');
		const rows = panel.querySelectorAll('app-btn[name]');
		expect(rows.length).toBe(transports().filter((t) => t.available).length);
		// Nothing is locked any more, so the assertion that matters is the opposite one: a row a
		// player can actually press.
		expect(panel.querySelector('app-btn[name=join]')?.getAttribute('lock')).toBeNull();
	});

	it('lists rooms', async () => {
		const screen = await mount('app-roomlist');
		await fetched();
		const table = screen.querySelector('app-roomtable');
		expect(table).not.toBeNull();
		expect(table!.querySelectorAll('app-roomrow').length).toBeGreaterThan(5);
	});

	it('the cursor landing on a row does nothing; only a press fills the detail pane, and only its own [Join] joins', async () => {
		const screen = await mount('app-roomlist');
		await fetched();
		const table = screen.querySelector('app-roomtable') as RoomTable & {
			setCursor(el: Element, active?: boolean): void;
		};
		const row = table.querySelectorAll('app-roomrow')[0] as HTMLElement & {
			doPress(): boolean;
		};

		// Landing the cursor on the row (what a gamepad move and a mouse hover both do) must be
		// inert — no fetch, no detail pane content.
		table.setCursor(row as never, true);
		await settle();
		expect(screen.textContent).toContain('Select a room');

		// Pressing it (confirm, or a click — DguButton treats them the same) previews it...
		row.doPress();
		await fetched();
		const detailHeading = screen.querySelector('.text-\\[1\\.25rem\\]');
		expect(detailHeading).not.toBeNull();

		// ...but does NOT join. Only the detail pane's own [Join] button does — pressing a row
		// twice must not be equivalent to pressing Join once.
		expect(netSource()!.currentRoom()).toBeNull();
	});

	it('keeps the cursor on the same room across a re-fetch', async () => {
		const screen = await mount('app-roomlist');
		await fetched();
		const table = screen.querySelector('app-roomtable') as RoomTable;
		// Row 4, not row 0 — landing back on the first row is exactly the bug being guarded
		// against, so a test that started there could not tell success from failure.
		const target = table.querySelectorAll('app-roomrow')[4] as HTMLElement;
		const id = target.dataset.key!;
		table.selectById(id);
		expect(table.selectedId).toBe(id);

		(netSource() as FakeNetSource).scenario = 'normal';
		await (netSource() as FakeNetSource).listRooms();
		await fetched();
		expect(table.selectedId).toBe(id);
	});

	it('lets the host start with unready members', async () => {
		const { nav } = await import('../src/app');
		const src = netSource()!;
		await src.createRoom({
			name: 'Test room',
			maxMembers: 4,
			visibility: 'public',
			password: '',
			mode: 'classic',
			level: 'neon',
			region: 'hk',
		});
		const screen = await mount('app-waitingroom');

		const startBtn = () => screen.querySelector('app-btn[name=start]');
		// Host-only, and locked while alone: "at least two players" is a reason, not a mystery.
		expect(startBtn()).not.toBeNull();
		expect(startBtn()!.getAttribute('lock')).not.toBeNull();
		expect(screen.textContent).toContain('Test room');

		// Fill the room out by hand — the fake source's own churn is on a timer we do not want
		// this test waiting on.
		const cur = src.currentRoom()!;
		cur.members.push({
			id: 'g1',
			name: 'Alice',
			isHost: false,
			ready: false,
			link: 'connected',
			isSelf: false,
			pingMs: 42,
			data: {},
		});
		screen.dispatchEvent(new Event('noop'));
		(screen as HTMLElement & { requestUpdate(): void }).requestUpdate();
		await settle();
		expect(startBtn()!.getAttribute('lock')).toBeNull();

		// [Start] goes straight to character select: it writes the last rules used plus the phase,
		// locks the roster (`begin()`), and hands off. There is no form in between any more — the
		// rules are opened with start/escape from character or venue select instead (`RulesModal`).
		(startBtn() as HTMLElement & { doPress(): boolean }).doPress();
		// FakeNetSource.begin() has its own artificial 600ms delay, standing in for the barrier's
		// propose/ack/commit round trip — longer than settle()'s.
		await new Promise((r) => setTimeout(r, 900));
		const room = src.currentRoom()!.room;
		expect(room.data.phase).toBe('charselect');
		expect(room.data.targetScore).toBeDefined();
		expect(room.state).toBe('playing');
		expect(nav.toOnlineCharSelect).toHaveBeenCalledOnce();
	});

	it('lets the cursor cross from the mode filter to the region filter beside it', async () => {
		// Regression: app-select cycles its own value on left/right, so a row with two of them
		// side by side could never move the cursor from one to the other — every right press on
		// "mode" just changed mode's own value. The filter row uses app-dropdown for exactly
		// this reason (domgameui AGENTS.md rule 6): closed, it makes no claim on left/right.
		const screen = await mount('app-roomlist');
		await fetched();
		const filters = screen.querySelector('app-hori[name=filters]') as HTMLElement & {
			setCursor(el: Element, active?: boolean): void;
			captureInput(ip: unknown): boolean;
			cursorChild?: Element;
		};
		const modeRow = screen.querySelector('app-dropdown[name=fmode]')!;
		const regionRow = screen.querySelector('app-dropdown[name=fregion]')!;
		filters.setCursor(modeRow, true);
		expect(filters.cursorChild).toBe(modeRow);

		const right = { ui_tap: ['right'], ui_pressing: [], ui_repeat: [] };
		expect(filters.captureInput(right)).toBe(true);
		expect(filters.cursorChild).toBe(regionRow);
	});

	it('shows a guest that they are waiting on the host', async () => {
		const src = netSource()!;
		const open = (await src.listRooms()).find((r) => r.joinable && r.lock === 'none')!;
		await src.joinRoom(open.id);
		const screen = await mount('app-waitingroom');
		expect(screen.querySelector('app-btn[name=start]')).toBeNull();
		expect(screen.querySelector('app-btn[name=ready]')).toBeNull();
	});
});
