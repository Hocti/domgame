// Root AGENTS.md rule 13 — "no element is an island" — on the real screens, by machine.
//
// `auditReachability` (domgameui) walks a screen with real presses through UIMaster: it puts the
// cursor on every control it has found, sends each navigation button the way a pad does, and
// records where the cursor lands. Every selectable control it never lands on is one only a mouse
// can get to. The screen-level routers (`moveBetweenGroups`, the LB/RB column walk, the tab strip)
// are part of what it exercises, which is why this is not a DOM walk.
//
// Only navigation is pressed — never confirm or cancel — so a screen whose second half opens only
// after *doing* something (character select's seat column, once a colour is committed) is audited
// once per state, and it is the union that must cover everything.
//
// A new screen belongs in here. A failure names each island by its path in the tree.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import {
	UIMaster,
	PRIMARY,
	withParticipant,
	auditReachability,
	describeElement,
	formatReachability,
	type ReachabilityReport,
	type ReachabilityOptions,
} from 'domgameui';
import { ControlWrap, InputSource, UIButton, type Input, type InputGroup } from 'controlwrap';
import { P2pLobby } from '@domgame-netkit/netlobby';
import { disconnect, setNetSourceForTest } from '../src/net/transport';
import { FakeNetSource } from '../src/net/fakeSource';
import { LobbySource } from '../src/net/lobbySource';
import { LocalSource } from '../src/net/localSource';
import { joinByCode } from '../src/screens/roomLink';
import { encodeSeats } from '../src/net/seats';
import type { MemberRow } from '../src/net/viewModel';
import { initGameI18n, changeLanguage } from '../src/i18n';
import { initInput } from '../src/input';
import { askToLeaveRoom, initGameRoomPanel, openRoomPanel, roomPanelFrame } from '../src/net/roomPanel';
import { settings } from '../src/store/settings';
import { KeyboardPanel } from '../src/screens/KeyboardPanel';
import '../src/components';
import '../src/screens';

vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return {
		...actual,
		nav: {
			...actual.nav,
			toStageSelect: vi.fn(),
			toOnlineCharSelect: vi.fn(),
			toWaitingRoom: vi.fn(),
			toRulesModal: vi.fn(),
			toGame: vi.fn(),
			toMenu: vi.fn(),
			toTitle: vi.fn(),
			toRoomList: vi.fn(),
			localControllerIndex: () => 0,
		},
	};
});

const settle = () => new Promise((r) => setTimeout(r, 120));

async function showMain(tag: string): Promise<HTMLElement> {
	const el = document.createElement(tag);
	await UIMaster.instance.showMain(el as never);
	await settle();
	return el;
}

async function showPanel(tag: string, props: Record<string, unknown> = {}): Promise<HTMLElement> {
	const el = Object.assign(document.createElement(tag), props);
	await UIMaster.instance.showPanel(el as never);
	await settle();
	return el;
}

/** Audit, and fail with the islands named rather than with a dump of their HTML. */
async function expectNoIslands(root: Element, opts?: ReachabilityOptions): Promise<ReachabilityReport> {
	const r = await auditReachability(root, opts);
	expect(r.selectable.length, `nothing selectable on <${root.tagName.toLowerCase()}>`).toBeGreaterThan(0);
	expect(r.unreachable.map(describeElement), formatReachability(r)).toEqual([]);
	return r;
}

async function localRoom(cpus = [{ id: 1, team: 'right', colorIdx: 1, cpuLevel: 3 }]): Promise<LocalSource> {
	const src = new LocalSource('Player 1');
	setNetSourceForTest(src);
	await src.createRoom({
		name: 'Single Player',
		maxMembers: 4,
		visibility: 'private',
		password: '',
		mode: 'classic',
		level: 'neon',
		region: 'local',
	});
	await src.setRoomData({ targetScore: '7', timeLimitSec: '0', phase: 'charselect', cpus: JSON.stringify(cpus) });
	return src;
}

async function onlineRoom(): Promise<FakeNetSource> {
	const src = new FakeNetSource('Host');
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
	return src;
}

/** The list server with no rooms on it, and nobody to connect to. */
async function p2pRoomList(): Promise<LobbySource> {
	const hosting = {
		id: 'abcdefgh23',
		update() {},
		close: async () => {},
		release: () => ({ id: 'abcdefgh23', secret: '' }),
	};
	const lobby = new P2pLobby({
		name: 'ann',
		rendezvous: {
			list: async () => [],
			host: async () => hosting,
			adopt: () => hosting,
			join: () => Promise.reject(new Error('nobody to join')),
		},
		factory: () => {
			throw new Error('no peer connection in this test');
		},
	});
	await lobby.init();
	const src = new LobbySource(lobby);
	setNetSourceForTest(src);
	return src;
}

const guest = (): MemberRow => ({
	id: 'g1',
	name: 'Guest',
	isHost: false,
	ready: false,
	link: 'connected',
	isSelf: false,
	data: { at: 'match', seats: encodeSeats([{ pad: 0, team: 'left', len: 2, ready: false, color: 4 }]) },
});

const idle = (): Input => ({ ui_tap: [], ui_pressing: [], ui_repeat: [] });
/** One frame of `key` from controller `pad`, delivered through UIMaster like a real press. */
function press(pad: number, key: string): void {
	const ip: Input = { ...idle(), ui_tap: [key] };
	UIMaster.instance.frameUpdate({
		[InputSource.ui]: pad === 0 ? ip : idle(),
		[InputSource.system]: idle(),
		[InputSource.player]: { [pad]: ip },
	} as InputGroup);
}

const swatches = (screen: Element) =>
	[...screen.querySelectorAll('app-grid[name=colours] app-colorswatch')] as unknown as { doPress(): boolean }[];

beforeAll(() => {
	localStorage.clear();
	initGameI18n();
	changeLanguage('en');
	initInput();
	UIMaster._resetForTest();
	const div = document.createElement('div');
	document.body.appendChild(div);
	UIMaster.create(div as HTMLDivElement);
	initGameRoomPanel();
});

beforeEach(() => {
	vi.clearAllMocks();
});

afterEach(async () => {
	await UIMaster.instance.closeAllPanel();
	await UIMaster.instance.showMain(undefined);
	disconnect();
});

describe('every control is reachable on a pad', () => {
	it('main menu', async () => {
		await expectNoIslands(await showMain('app-mainmenu'));
	});

	it('the dev command audits whatever is showing and reports it to the console', async () => {
		await showMain('app-mainmenu');
		const { runDevCommand } = await import('../src/devMenu');
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		const group = vi.spyOn(console, 'group').mockImplementation(() => {});
		try {
			runDevCommand('log.reachability');
			await vi.waitFor(() => expect(group).toHaveBeenCalledWith(expect.stringContaining('pad reachability')));
			expect(log.mock.calls.some(([, v]) => typeof v === 'string' && /^6\/6 reachable/.test(v))).toBe(true);
		} finally {
			log.mockRestore();
			group.mockRestore();
		}
	});

	it('settings — every tab, through the shoulder buttons', async () => {
		await showMain('app-mainmenu');
		const r = await expectNoIslands(await showPanel('app-settings'));
		// The walk did leave the first tab: the audio sliders live on another one.
		expect(r.reachable.some((e) => e.getAttribute('name') === 'bgm')).toBe(true);
	});

	it('the audit leaves settings exactly as it found them', async () => {
		await showMain('app-mainmenu');
		const panel = await showPanel('app-settings');
		const values = () =>
			[...panel.querySelectorAll('app-select, app-radio, app-range, app-check')].map((e) =>
				(e as unknown as { getVal(): unknown }).getVal?.()
			);
		const stored = () => JSON.stringify({ ...localStorage });
		const before = {
			values: values(),
			active: UIMaster.instance.activeComponent,
			settings: JSON.stringify(settings.get()),
			stored: stored(),
		};
		const r = await auditReachability(panel);
		await settle();
		// It did press left/right on value controls — and none of it stuck.
		expect(r.edges.some((e) => e.outcome === 'value')).toBe(true);
		expect(values()).toEqual(before.values);
		expect(JSON.stringify(settings.get())).toBe(before.settings);
		expect(stored()).toBe(before.stored);
		expect(UIMaster.instance.activeComponent).toBe(before.active);
	});

	it('character select — undecided, the grid is the whole world; committed, the seat column is', async () => {
		await localRoom();
		const screen = await showMain('app-online-charselect');
		// Undecided: by design there is nothing below the grid to walk to until a colour is taken
		// (OnlineCharSelectScreen.moveBetweenGroups). Everything outside the seat row must still be
		// reachable, and every swatch is.
		const undecided = await auditReachability(screen);
		const outsideSeats = undecided.unreachable.filter((e) => !e.closest('app-hori[name=seats]'));
		expect(outsideSeats.map(describeElement), formatReachability(undecided)).toEqual([]);
		expect(undecided.reachable.length).toBe(swatches(screen).length);

		// Commit a colour the way a pad does — confirm on the swatch the cursor is on.
		press(0, UIButton.confirm);
		await settle();
		const committed = await auditReachability(screen);
		// Committed: the way back to the grid is Cancel, not a direction — so the grid drops out and
		// the seats (mine, the CPU's, the empty ones) must all be in.
		const missingSeats = committed.unreachable.filter((e) => e.closest('app-hori[name=seats]'));
		expect(missingSeats.map(describeElement), formatReachability(committed)).toEqual([]);

		// And between the two states, nothing is left over.
		const reached = new Set([...undecided.reachable, ...committed.reachable]);
		const never = committed.selectable.filter((e) => !reached.has(e));
		expect(never.map(describeElement)).toEqual([]);
	});

	it('character select — two seats on one machine, each cursor audited on its own', async () => {
		await localRoom();
		const screen = await showMain('app-online-charselect');
		press(1, UIButton.confirm); // controller 1 sits down → a second participant, `seat-1`
		await settle();
		expect(UIMaster.instance.participants.size).toBe(2);
		withParticipant(PRIMARY, () => swatches(screen)[2]!.doPress());
		withParticipant('seat-1', () => swatches(screen)[5]!.doPress());
		await settle();

		for (const pid of [PRIMARY, 'seat-1']) {
			const r = await auditReachability(screen, { participant: pid });
			// The other seat's column is a partition that refuses this cursor, so it is not counted.
			const missing = r.unreachable.filter((e) => e.closest('app-hori[name=seats]'));
			expect(missing.map(describeElement), `${pid}: ${formatReachability(r)}`).toEqual([]);
		}
	});

	it('venue select', async () => {
		await localRoom();
		await expectNoIslands(await showMain('app-stageselect'));
	});

	it('rules modal', async () => {
		await localRoom();
		await showMain('app-online-charselect');
		await expectNoIslands(await showPanel('app-rulesmodal'));
	});

	it('room list', async () => {
		setNetSourceForTest(new FakeNetSource('Hocti'));
		await expectNoIslands(await showMain('app-roomlist'));
	});

	it('create room panel', async () => {
		setNetSourceForTest(new FakeNetSource('Hocti'));
		await showMain('app-roomlist');
		await expectNoIslands(await showPanel('app-createroom-panel'));
	});

	it('waiting room', async () => {
		const src = await onlineRoom();
		src.currentRoom()!.members.push(guest());
		await expectNoIslands(await showMain('app-waitingroom'));
	});

	it('online: waiting room, player panel and leaving, for a guest and for the host', async () => {
		const src = await onlineRoom();
		const room = src.currentRoom()!;
		const opened = async (open: () => void, tag: string): Promise<HTMLElement> => {
			await UIMaster.instance.closeAllPanel();
			roomPanelFrame({});
			open();
			await settle();
			return document.querySelector<HTMLElement>(tag)!;
		};
		const count = (r: ReachabilityReport) => r.reachable.length;

		room.members.push(guest(), { ...guest(), id: 'g2', name: 'Second' });
		await expectNoIslands(await showMain('app-waitingroom'));
		const asHost = count(await expectNoIslands(await opened(openRoomPanel, 'rp-panel')));
		// Two successors, close, stay.
		expect(count(await expectNoIslands(await opened(askToLeaveRoom, 'rp-leave')))).toBe(4);

		await UIMaster.instance.closeAllPanel();
		room.members[0]!.isHost = false;
		room.members[1]!.isHost = true;
		await expectNoIslands(await showMain('app-waitingroom'));
		const asGuest = count(await expectNoIslands(await opened(openRoomPanel, 'rp-panel')));
		expect(count(await expectNoIslands(await opened(askToLeaveRoom, 'rp-leave')))).toBe(2);
		expect(asHost).toBeGreaterThan(asGuest);
	});

	it('online: character select with nobody seated here, for a guest and for the host', async () => {
		const src = await onlineRoom();
		const room = src.currentRoom()!;
		room.members.push(guest());
		// The colours belong to whoever sits down; a watcher has the seats and the room's buttons.
		const watching = async (): Promise<string[]> => {
			const r = await auditReachability(await showMain('app-online-charselect'));
			const missing = r.unreachable.filter((e) => !e.closest('app-grid[name=colours]'));
			expect(missing.map(describeElement), formatReachability(r)).toEqual([]);
			return r.reachable.map((e) => e.getAttribute('name') ?? '');
		};
		expect(await watching()).toEqual(expect.arrayContaining(['join', 'addcpu', 'start']));
		room.members[0]!.isHost = false;
		room.members[1]!.isHost = true;
		expect(await watching()).toEqual(expect.arrayContaining(['join']));
	});

	it('online: character select with a seat here, once a character is picked', async () => {
		const src = await onlineRoom();
		src.currentRoom()!.members.push(guest());
		const screen = await showMain('app-online-charselect');
		press(0, UIButton.confirm); // on [Join]
		await settle();
		press(0, UIButton.confirm); // on the first character
		await settle();
		const r = await auditReachability(screen);
		const missing = r.unreachable.filter((e) => !e.closest('app-grid[name=colours]'));
		expect(missing.map(describeElement), formatReachability(r)).toEqual([]);
		expect(r.reachable.map((e) => e.getAttribute('name'))).toContain('ready');
	});

	it('online: the rooms of the list server, a new private one, and the panel that takes a code', async () => {
		await p2pRoomList();
		const list = await expectNoIslands(await showMain('app-roomlist'));
		expect(list.reachable.some((e) => e.matches('[name=code]'))).toBe(true);

		const create = await showPanel('app-createroom-panel');
		const r = await expectNoIslands(create);
		for (const name of ['visibility', 'usePw'])
			expect(r.reachable.some((e) => e.matches(`[name=${name}]`))).toBe(true);
		const visibility = create.querySelector('app-radio[name=visibility]') as HTMLElement & { value: string };
		visibility.value = 'Private';
		visibility.dispatchEvent(new Event('callback'));
		await settle();
		await expectNoIslands(create);
		await UIMaster.instance.closeAllPanel();

		joinByCode();
		await settle();
		await expectNoIslands(document.querySelector('cp-join-code')!);
	});

	it('online: a private room as its host', async () => {
		const src = await p2pRoomList();
		await src.createRoom({
			name: 'den',
			maxMembers: 4,
			visibility: 'private',
			password: '',
			mode: 'classic',
			level: 'neon',
			region: 'hk',
		});
		const r = await expectNoIslands(await showMain('app-waitingroom'));
		expect(r.reachable.some((e) => e.matches('[name=invite]'))).toBe(true);
	});

	it('online: transport list, directory, host detail', async () => {
		await showMain('app-mainmenu');
		await expectNoIslands(await showPanel('app-transport-panel'));
		await expectNoIslands(await showPanel('app-directory-panel'));
		await UIMaster.instance.closeLastPanel();
		await settle();
		await expectNoIslands(await showPanel('app-hostdetail-panel'));
	});

	it('online rooms: the connect form with its details and manual connection', async () => {
		await showMain('app-mainmenu');
		const panel = await showPanel('app-connect-panel', { transport: 'online' });
		const r = await expectNoIslands(panel);
		for (const name of ['details', 'manual'])
			expect(r.reachable.some((e) => e.matches(`[name=${name}]`))).toBe(true);
		expect(panel.querySelector('[name=serverUrl]')).toBeNull();
	});

	it('forms with their optional rows opened: create room, host detail', async () => {
		setNetSourceForTest(new FakeNetSource('Hocti'));
		await showMain('app-mainmenu');
		const create = await showPanel('app-createroom-panel');
		await check(create, 'usePw');
		const r = await expectNoIslands(create);
		expect(r.reachable.some((e) => e.matches('app-textfield[name=pw]'))).toBe(true);
		await UIMaster.instance.closeLastPanel();
		await settle();

		const host = await showPanel('app-hostdetail-panel');
		for (const name of ['usePw', 'useDir']) await check(host, name);
		await expectNoIslands(host);
	});
});

/** Tick an `app-check` the way its own press does — `.value` fires the same `callback`. */
async function check(root: Element, name: string): Promise<void> {
	(root.querySelector(`app-check[name=${name}]`) as unknown as { value: boolean }).value = true;
	await settle();
}

describe('every control is reachable on a pad — keyboard remap panel', () => {
	beforeAll(() => {
		// The same fake controlwrap keyboardPanel.test.ts uses: two keyboard seats, three keys.
		const cw = ControlWrap.getInstance() as unknown as Record<string, unknown>;
		cw.getIndexs = () => [0, 1];
		cw.getMappableKeys = () => ({ buttons: ['up', 'down', 'boost'], optional: [] });
		cw.getAllMapping = (i: number) =>
			i === 0 ? { up: 'KeyW', down: 'KeyS', boost: 'KeyF' } : { up: 'KeyI', down: 'KeyK', boost: 'Semicolon' };
		cw.getDeviceInfo = () => ({ device: 'keyboard', xinput: false });
		cw.setPlayerCountFromKeyboard = vi.fn();
		cw.resetDefault = vi.fn();
	});

	it('every seat column, every key row', async () => {
		await showMain('app-mainmenu');
		void KeyboardPanel.open();
		await new Promise((r) => setTimeout(r, 600));
		const panel = document.querySelector(KeyboardPanel.tag)!;
		const r = await expectNoIslands(panel);
		expect(r.selectable.length).toBeGreaterThan(6); // both seats' rows, not just the first
	});
});
