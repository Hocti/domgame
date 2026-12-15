// Single player runs the *same* selection screens as online, on a `LocalSource`.
//
// That is the whole point of the exercise, so it is what these assert: not that `LocalSource`
// has the right methods, but that the shared screens — which know nothing about it — seat the
// player, run the host-authoritative countdown, hand off to venue select and start a real match,
// with no server, no transport and no second machine anywhere in the picture.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { disconnect, isLocalSource, netSource, setNetSourceForTest } from '../src/net/transport';
import { LocalSource } from '../src/net/localSource';
import { matchConfigFrom, rulesFromRoom } from '../src/net/matchSetup';
import { encodeSeats, mySeats, roomSeats } from '../src/net/seats';
import type { MatchConfig } from '../src/game/types';
import '../src/components';
import '../src/screens/OnlineCharSelectScreen';
import '../src/screens/StageSelectScreen';

vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return {
		...actual,
		nav: {
			...actual.nav,
			toStageSelect: vi.fn(),
			toOnlineCharSelect: vi.fn(),
			toGame: vi.fn(),
			toMenu: vi.fn(),
			toRoomList: vi.fn(),
			localControllerIndex: () => 0,
		},
	};
});

const settle = () => new Promise((r) => setTimeout(r, 60));

let src: LocalSource;

beforeAll(() => {
	UIMaster._resetForTest();
	const div = document.createElement('div');
	document.body.appendChild(div);
	UIMaster.create(div as HTMLDivElement);
});

/** What `nav.singlePlay()` sets up, without going through the router. */
async function startLocal(cpus = [{ id: 1, team: 'right', colorIdx: 1, cpuLevel: 3 }]): Promise<void> {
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
}

beforeEach(() => {
	vi.clearAllMocks();
	src = new LocalSource('Player 1');
	setNetSourceForTest(src);
});

afterEach(async () => {
	await UIMaster.instance.closeAllPanel();
	disconnect();
});

describe('LocalSource', () => {
	it('answers `topology: local`, which is how the screens know there is no server', async () => {
		expect(src.caps().topology).toBe('local');
		setNetSourceForTest(src);
		expect(isLocalSource()).toBe(true);
	});

	it('is the lone member of its own room, and its own host', async () => {
		await startLocal();
		const r = src.currentRoom()!;
		expect(r.members).toHaveLength(1);
		expect(r.members[0]!.isSelf).toBe(true);
		expect(r.members[0]!.isHost).toBe(true);
	});

	it('lands every write before the call returns — no round trip to wait for', async () => {
		await startLocal();
		// Not `await settle()`: the read happens on the very next line, which is the difference
		// from LobbySource that makes this the zero-latency baseline.
		await src.setSelfData({ colorIdx: '4' });
		expect(src.currentRoom()!.members[0]!.data.colorIdx).toBe('4');
		await src.setReady(true);
		expect(src.currentRoom()!.members[0]!.ready).toBe(true);
	});

	it('refuses to pretend it has a room directory', async () => {
		expect(src.caps().listRooms).toBe(false);
		await expect(src.listRooms()).rejects.toThrow();
	});
});

describe('the shared character-select screen, with no server behind it', () => {
	it('seats the local player and shows the CPU the room data declares', async () => {
		await startLocal();
		const screen = document.createElement('app-online-charselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();

		const seats = roomSeats(netSource()!.currentRoom()!.members, (m) => (m.isSelf ? mySeats.peek() : undefined));
		expect(seats).toHaveLength(1);
		expect(['left', 'right']).toContain(seats[0]!.team);
		expect(seats[0]!.color).toBeUndefined(); // the colour is the player's to choose
		// The CPU seat renders from the same room-data key the online host writes.
		expect(screen.textContent).toContain('CPU');
		// Arrived un-ready, exactly as in an online room.
		expect(seats[0]!.ready).toBe(false);
	});

	/**
	 * No countdown here, and that is the point. The three seconds exist so the *other* machines in
	 * the room get a last moment to take a Ready back; with no other machine there is nobody to
	 * give the moment to, and it is three seconds of watching a decision you have already made.
	 * See OnlineCharSelectScreen.needsCountdown.
	 */
	it('goes straight to venue select once the player readies up — no countdown to nobody', async () => {
		const { nav } = await import('../src/app');
		await startLocal();
		const now = vi.spyOn(Date, 'now').mockReturnValue(5_000_000);
		try {
			const screen = document.createElement('app-online-charselect');
			await UIMaster.instance.showMain(screen as never);
			await settle();

			(screen.querySelectorAll('app-colorswatch')[2] as unknown as { doPress(): boolean }).doPress();
			await settle();
			(screen.querySelector('app-btn[name=ready]') as unknown as { doPress(): boolean }).doPress();
			await settle();
			await new Promise((r) => setTimeout(r, 300)); // one host tick is all it takes

			expect(src.currentRoom()!.room.data.countdownStart).toBeUndefined();
			expect(src.currentRoom()!.room.data.phase).toBe('stageselect');
			expect(nav.toStageSelect).toHaveBeenCalledOnce();
		} finally {
			now.mockRestore();
		}
	});
});

describe('the shared venue screen starts a real match when it is local', () => {
	it('confirming the venue builds the match from room + member data and runs it', async () => {
		const { nav } = await import('../src/app');
		await startLocal();
		await src.setSelfData({ seats: encodeSeats([{ pad: 0, team: 'left', len: 4, color: 3, ready: true }]) });

		const screen = document.createElement('app-stageselect');
		await UIMaster.instance.showMain(screen as never);
		await settle();
		// Confirming a venue swatch is the whole interaction — there is no button row under it.
		(screen.querySelectorAll('app-colorswatch')[1] as unknown as { doPress(): boolean }).doPress();
		await settle();

		expect(nav.toGame).toHaveBeenCalledOnce();
		const config = (nav.toGame as unknown as { mock: { calls: [MatchConfig][] } }).mock.calls[0]![0];
		// Me plus the one CPU the roster declares, on opposite teams.
		expect(config.players).toHaveLength(2);
		// colorIdx carries the character too — one pick, one replicated key
		expect(config.players[0]).toMatchObject({ controllerIndex: 0, team: 'left', paddleLenLevel: 4, charId: 3 });
		expect(config.players[0]!.cpu).toBeFalsy();
		expect(config.players[1]).toMatchObject({ controllerIndex: -1, team: 'right', cpu: true, cpuLevel: 3 });
		// The rules the room was created with, and the venue just chosen.
		expect(config.targetScore).toBe(7);
		expect(config.fieldColor).toBeTruthy();
		// The room existed to carry the choices; the match owns them now.
		expect(netSource()).toBeNull();
	});
});

describe('matchSetup, on its own', () => {
	it('falls back to the last local rules for anything the room never wrote', async () => {
		await startLocal();
		const rules = rulesFromRoom(src.currentRoom()!.room);
		expect(rules.targetScore).toBe(7); // written above
		expect(rules.paddleSpeed).toBeGreaterThan(0); // never written — comes from settings
	});

	it('gives a remote seat no controller at all — and no CPU brain either, because input arrives', async () => {
		await startLocal([]);
		const r = src.currentRoom()!;
		// `pad: -1` is a seat that never recorded a controller — the one case `localControllerIndex`
		// stands in for, and only ever for a local seat.
		const mine = {
			...r.members[0]!,
			data: { seats: encodeSeats([{ pad: -1, team: 'left', len: 2, ready: true }]) },
		};
		const remote = {
			...r.members[0]!,
			id: 'other',
			isSelf: false,
			name: 'Bob',
			// A remote machine's own pad index means nothing here, and must never be used as one.
			data: { seats: encodeSeats([{ pad: 0, team: 'right', len: 2, ready: true }]) },
		};
		const config = matchConfigFrom(r.room, [mine, remote], 2);
		expect(config.players[0]!.controllerIndex).toBe(2);
		// `cpu` used to be true here, as the placeholder for "there is no input replication yet".
		// Now there is (`MatchSession`), and a `cpu` seat is one the *simulation* drives from
		// state — it would never read a packet. A remote human is a paddle this machine does not
		// drive, which is exactly `controllerIndex: -1` and nothing else.
		expect(config.players[1]).toMatchObject({ controllerIndex: -1, cpu: false });
	});
});
