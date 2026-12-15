// The bug this guards: Rematch used to call `nav.toGame` directly, with no regard for the room
// or for who else was in it — a guest pressing it started a lone, unsynchronised simulation while
// the host was still looking at the result screen. Online, ResultScreen is now a lobby screen like
// `StageSelectScreen`: only the host decides, that decision is the one `phase` write everyone
// already reacts to, while a guest can still place an advisory cursor on an action.
//
// Same fixture and conventions as `onlineCharSelectScreens.test.ts` (FakeNetSource, not a live
// server — the wire contract itself, and that the server rejects a non-host's `setRoomData`, is
// covered there and in `onlineCharSelectFlow.test.ts`).
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { disconnect, netSource, setNetSourceForTest } from '../src/net/transport';
import { FakeNetSource } from '../src/net/fakeSource';
import type { MatchResult } from '../src/game/types';
import '../src/components';
import '../src/screens/ResultScreen';

vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return {
		...actual,
		nav: {
			...actual.nav,
			toGame: vi.fn(),
			singlePlay: vi.fn(),
			toOnlineCharSelect: vi.fn(),
			toWaitingRoom: vi.fn(),
			toMenu: vi.fn(),
		},
	};
});

const settle = () => new Promise((r) => setTimeout(r, 60));

const fixtureResult = (): MatchResult => ({
	config: {
		targetScore: 5,
		timeLimitSec: 0,
		fieldColor: '#101010',
		ballSpeed: 3,
		paddleSpeed: 3,
		paddleLen: 3,
		ballAccel: 0,
		lineBias: 0,
		players: [
			{ controllerIndex: 0, color: '#ff0000', team: 'left' },
			{ controllerIndex: 1, color: '#00ff00', team: 'right' },
		],
	},
	scores: { left: 5, right: 3 },
	winner: 'left',
});

let src: FakeNetSource;

beforeAll(() => {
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
	// A main screen left mounted across tests keeps its `NetSource` listeners live too — including
	// `wireHostHandover`'s — so a later test's own room mutations can trigger a *previous* test's
	// screen, not just the current one's (found via the host-disconnect test below: a screen this
	// file's own "guest sees the same grid" test leaves mounted reacts to the very next test's
	// `'members'` emit and eats the one alert `alertOnce` allows).
	await UIMaster.instance.showMain(undefined);
	disconnect();
});

const mount = () => {
	const screen = document.createElement('app-result') as unknown as Element & { result: MatchResult };
	screen.result = fixtureResult();
	return screen;
};

const buttons = (screen: Element) =>
	[...screen.querySelectorAll('app-btn')] as unknown as { lock: boolean; doPress(): boolean }[];

describe('ResultScreen, online', () => {
	it('a guest can advise Rematch / Back to character select but pressing them changes nothing', async () => {
		// Join one of the fake source's own seeded rooms — that makes self a guest, not the host,
		// exactly as `onlineCharSelectScreens.test.ts` does for `StageSelectScreen`.
		const rooms = await src.listRooms();
		await src.joinRoom(rooms[0]!.id);
		const screen = mount();
		await UIMaster.instance.showMain(screen as never);
		await settle();

		const [rematch, backToCharSelect] = buttons(screen) as unknown as {
			lock: boolean;
			active: boolean;
			doPress(): boolean;
		}[];
		expect(rematch!.lock).toBe(false);
		expect(backToCharSelect!.lock).toBe(false);
		// Leaving the room is not on this screen at all any more — the only two actions are the
		// host's, and a guest may advise on both without either landing.
		expect(buttons(screen)).toHaveLength(2);

		backToCharSelect!.active = true;
		await settle();
		rematch!.doPress();
		backToCharSelect!.doPress();
		await settle();
		expect(src.currentRoom()!.room.data.phase).toBeUndefined();
		expect(src.currentRoom()!.members.find((m) => m.isSelf)?.data['vote:result']).toBe('1');
	});

	it('the stale `starting` left over from the match itself is not mistaken for a Rematch', async () => {
		const { nav } = await import('../src/app');
		// What the room still says the instant the match ends: nobody has written `phase` since
		// `StageSelectScreen` set it to start this very match.
		await src.setRoomData({ phase: 'starting' });
		const screen = mount();
		await UIMaster.instance.showMain(screen as never);
		await settle();

		// The host's own arrival write lands, and only that.
		expect(src.currentRoom()!.room.data.phase).toBe('result');
		expect(nav.toGame).not.toHaveBeenCalled();
	});

	it('a genuine Rematch (host) writes a fresh `starting` and runs the shared start-match path', async () => {
		await src.setRoomData({ phase: 'starting' }); // the stale leftover, as above
		const screen = mount();
		await UIMaster.instance.showMain(screen as never);
		await settle(); // past the arrival write, so a new one is told apart from it

		const alerted = vi.fn();
		vi.stubGlobal('alert', alerted);
		try {
			const [rematch] = buttons(screen);
			rematch!.doPress();
			await settle();
			expect(src.currentRoom()!.room.data.phase).toBe('starting');
			// `FakeNetSource` has no `link()`, so the shared `startMatchFromRoom` refuses to run N
			// unsynchronised simulations — the same refusal `StageSelectScreen`'s own equivalent
			// venue-confirm proves it makes. Seeing it here is the evidence Rematch reuses that one
			// path instead of a second copy that could disagree with it.
			expect(alerted).toHaveBeenCalledOnce();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('Back to character select (host) sends everyone back to character select', async () => {
		const { nav } = await import('../src/app');
		await src.setRoomData({ phase: 'starting', fieldColor: '#ff0000', hoverIdx: '2' });
		const screen = mount();
		await UIMaster.instance.showMain(screen as never);
		await settle();

		const [, backToCharSelect] = buttons(screen);
		backToCharSelect!.doPress();
		await settle();
		expect(src.currentRoom()!.room.data.phase).toBe('charselect');
		expect(src.currentRoom()!.room.data.fieldColor).toBeUndefined();
		expect(src.currentRoom()!.room.data.hoverIdx).toBeUndefined();
		expect(nav.toOnlineCharSelect).toHaveBeenCalledOnce();
	});

	// The regression this guards: [Back to menu] used to sit right under the cursor here, which made
	// disbanding the room the easiest thing on the screen. Ending a match is not a reason to leave.
	it('offers no way out of the room — nothing here leaves or disconnects', async () => {
		const { nav } = await import('../src/app');
		const screen = mount();
		await UIMaster.instance.showMain(screen as never);
		await settle();

		// Rematch runs the shared start-match path, which refuses a linkless fake source with an
		// alert (see the Rematch test above) — stubbed so pressing every button is safe here.
		vi.stubGlobal('alert', vi.fn());
		try {
			for (const btn of buttons(screen)) btn.doPress();
			await settle();
		} finally {
			vi.unstubAllGlobals();
		}
		expect(src.currentRoom()).not.toBeNull();
		expect(nav.toMenu).not.toHaveBeenCalled();
	});

	it('result actions render the replicated advisory cursor marker', async () => {
		const screen = mount();
		await UIMaster.instance.showMain(screen as never);
		await settle();

		const list = screen.querySelector('app-list') as unknown as {
			setCursorById(i: number, active?: boolean): void;
		};
		list.setCursorById(1); // "Back to character select"
		await settle();
		expect(src.currentRoom()!.members.find((m) => m.isSelf)?.data['vote:result']).toBe('1');

		// Now the exact same room, seen by a guest. Keep the host member row instead of using the
		// fake source's `joinRoom`, which fabricates fresh member data and would discard the vote
		// this assertion is meant to verify.
		await UIMaster.instance.showMain(undefined);
		const room = src.currentRoom()!;
		room.members[0]!.isSelf = false;
		room.members.push({
			id: 'guest',
			name: 'Guest',
			isHost: false,
			ready: true,
			link: 'connected',
			isSelf: true,
			data: {},
		});
		const guestScreen = mount();
		await UIMaster.instance.showMain(guestScreen as never);
		await settle();

		const [rematch, backToCharSelect] = buttons(guestScreen) as unknown as {
			lock: boolean;
			hovers: string;
			doPress(): boolean;
		}[];
		expect(backToCharSelect!.hovers).toContain('Host');
		// A newly seated guest starts on the first reachable action, so its own advisory marker is
		// immediately visible without requiring a throwaway movement input.
		expect(rematch!.hovers).toContain('Guest');
		expect(backToCharSelect!.hovers).not.toContain('Guest');
	});

	// The audit gap this closes: `wireHostHandover` (netLifecycle.ts) is generic and already
	// proven against char/venue select; ResultScreen wires it too (see its own `connectedCallback`)
	// but had no test of its own confirming the wiring — and this screen's `checkPhase` reaction to
	// the resulting `phase === undefined` (`nav.toWaitingRoom()`) is bespoke to it, not shared code.
	it('the host disconnecting alerts, reopens the room, and sends everyone to the waiting room', async () => {
		const { nav } = await import('../src/app');
		// This machine as a guest, with a distinct host — built directly rather than through
		// `joinRoom` against the fixture's own just-created room: that self-join idiom (used by the
		// locked/ghost tests above) fires a real `'members'` event of its own, which a *previous*
		// screen still mounted at that moment would react to — exactly the kind of cross-test
		// coupling this file's own screens are supposed to be free of. Building the room state
		// directly, the way `gameScreenHostLeft.test.ts` / `waitingRoomScreen.test.ts` do, avoids it.
		const room = src.currentRoom()!;
		room.members[0]!.isHost = false;
		room.members.push({
			id: 'host-1',
			name: 'Host',
			isHost: true,
			ready: true,
			link: 'connected',
			isSelf: false,
			data: {},
		});
		// In real play the (soon-to-vanish) host's own `connectedCallback` already wrote
		// `phase: 'result'` on arrival — `checkPhase`'s `sawPhase` guard needs to have seen that
		// once before it will act on the later `phase === undefined` reopen write.
		(room.room.data as Record<string, string>).phase = 'result';
		const reopen = vi.spyOn(src, 'reopen');
		const screen = mount();
		await UIMaster.instance.showMain(screen as never);
		await settle();

		room.members = room.members.filter((m) => m.id !== 'host-1');
		room.members[0]!.isHost = true; // this machine is promoted, same event as the departure
		(src as unknown as { emit(e: string): void }).emit('members');
		await settle();

		const dialog = document.querySelector('app-alert');
		expect(dialog).not.toBeNull();
		(dialog!.querySelector('app-btn') as unknown as { doPress(): boolean }).doPress();
		await settle();

		expect(reopen).toHaveBeenCalledOnce();
		expect(nav.toWaitingRoom).toHaveBeenCalledOnce();
	});

	it('a guest disconnecting mid-vote just thins the roster — no alert, nothing forced', async () => {
		const { nav } = await import('../src/app');
		const room = src.currentRoom()!;
		room.members.push({
			id: 'g2',
			name: 'Bystander',
			isHost: false,
			ready: false,
			link: 'connected',
			isSelf: false,
			data: {},
		});
		const screen = mount();
		await UIMaster.instance.showMain(screen as never);
		await settle();

		room.members = room.members.filter((m) => m.id !== 'g2');
		(src as unknown as { emit(e: string): void }).emit('members');
		await settle();

		expect(document.querySelector('app-alert')).toBeNull();
		expect(nav.toWaitingRoom).not.toHaveBeenCalled();
		expect(nav.toMenu).not.toHaveBeenCalled();
	});
});

describe('ResultScreen, local (no room)', () => {
	it('Rematch goes straight back into the game with the same config, unguarded', async () => {
		disconnect(); // a local match has already dropped the room by the time it reaches Result
		const { nav } = await import('../src/app');
		const screen = document.createElement('app-result') as unknown as Element & { result: MatchResult };
		const r = fixtureResult();
		screen.result = r;
		await UIMaster.instance.showMain(screen as never);
		await settle();

		const [rematch] = buttons(screen);
		expect(rematch!.lock).toBe(false);
		rematch!.doPress();
		expect(nav.toGame).toHaveBeenCalledWith(r.config);
	});

	// Local has no room left to write `phase: 'charselect'` into, so the button opens a fresh local
	// room on the last rules used — the same door [Local game] opens — and lands on the same screen.
	it('Back to character select reopens a local room instead of a rules screen', async () => {
		disconnect();
		const { nav } = await import('../src/app');
		const screen = mount();
		await UIMaster.instance.showMain(screen as never);
		await settle();

		const [, backToCharSelect] = buttons(screen);
		backToCharSelect!.doPress();
		expect(nav.singlePlay).toHaveBeenCalledOnce();
	});
});
