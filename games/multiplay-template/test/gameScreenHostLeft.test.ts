// GameScreen's host-loss boundary. A transport-selected successor migrates the running session;
// no successor (or a pulse timeout before membership changes) falls back to ending the match.
// Both are exercised here with neither a real socket nor a real protocol timer: `FakeNetSource`
// for the membership path, a minimal stand-in for the handful of `MatchSession` methods
// `wirePause` actually calls for the timeout path. Same mounting style as `pauseOwner.test.ts`
// (`document.createElement(GameScreen.tag)`, never appended, `firstUpdated`/pixi never run) and
// the same alert-dismissal recipe as `onlineCharSelectScreens.test.ts`'s "connection lifecycle"
// block, which exercises the very same `alertOnce` this file's new caller reuses.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { initGameI18n } from '../src/i18n';
import { disconnect, setNetSourceForTest } from '../src/net/transport';
import { FakeNetSource } from '../src/net/fakeSource';
import { GameScreen } from '../src/screens/GameScreen';
import '../src/components';
import { type PongMatchSession } from '../src/game/matchGame';

vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return { ...actual, nav: { ...actual.nav, toWaitingRoom: vi.fn() } };
});

const settle = () => new Promise((r) => setTimeout(r, 60));
const press = (el: Element) => (el as unknown as { doPress(): boolean }).doPress();

/** Answer the one alert on screen, the way a player dismissing it does. */
async function answerAlert(): Promise<void> {
	await settle();
	const dialog = document.querySelector('app-alert');
	expect(dialog).not.toBeNull();
	press(dialog!.querySelector('app-btn')!);
	await settle();
}

/** Enough of `MatchSession` for `wirePause` to wire without crashing — every call here is a
 *  callback *registration*; none of the closures `wirePause` builds run during registration
 *  itself, so a screen with no `game` yet is safe to wire against. */
function stubSession(onPeerLost: (cb: (id: string, wasHost: boolean) => void) => void): PongMatchSession {
	return {
		snapshot: () => {},
		onSync: () => {},
		onStepMode: () => {},
		onStep: () => {},
		onPeerLost,
		onDesync: () => {},
		onPauseChange: () => {},
		migrateHost: () => false,
	} as unknown as PongMatchSession;
}

let src: FakeNetSource;

beforeAll(() => {
	initGameI18n();
	UIMaster._resetForTest();
	const div = document.createElement('div');
	document.body.appendChild(div);
	UIMaster.create(div as HTMLDivElement);
});

beforeEach(async () => {
	vi.clearAllMocks(); // the mocked nav.toWaitingRoom is a shared vi.fn() across every test here
	src = new FakeNetSource('Guest');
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
	// This suite wants the *local* machine to be a guest with a distinct host, not the room's own
	// creator — flip the role `createRoom` assumed rather than fight its fixture generation for a
	// shape it was never written to produce.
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
});

afterEach(async () => {
	await UIMaster.instance.closeAllPanel();
	disconnect();
});

const makeScreen = (): GameScreen => document.createElement(GameScreen.tag) as GameScreen;

describe('GameScreen: the host vanishing mid-match ends the match', () => {
	it('keeps playing when membership supplies a successor and the session accepts migration', async () => {
		const game = makeScreen();
		const migrateHost = vi.fn(() => true);
		(game as unknown as { session: PongMatchSession }).session = {
			migrateHost,
			dropPeer: () => {},
		} as unknown as PongMatchSession;
		(game as unknown as { watchPeers(): void }).watchPeers();
		const room = src.currentRoom()!;
		room.members = room.members.filter((m) => m.id !== 'host-1');
		room.members[0]!.isHost = true;
		(src as unknown as { emit(e: string): void }).emit('members');
		await settle();
		expect(migrateHost).toHaveBeenCalledWith(room.members[0]!.id);
		expect(document.querySelector('app-alert')).toBeNull();
		// No alert, but not silence either: the old host's paddle has just stopped, and the players
		// still in the match are told why — the same banner any other departure gets.
		expect((game as unknown as { lostNote: string }).lostNote).toContain('left the match');
	});

	it('a guest watching the host leave the room gets one alert and is sent to the waiting room', async () => {
		const { nav } = await import('../src/app');
		const game = makeScreen();
		(game as unknown as { watchPeers(): void }).watchPeers();

		const room = src.currentRoom()!;
		room.members = room.members.filter((m) => m.id !== 'host-1');
		(src as unknown as { emit(e: string): void }).emit('members');

		await answerAlert();
		expect(nav.toWaitingRoom).toHaveBeenCalledOnce();
	});

	it('reopens the room when this machine is the one promoted to host', async () => {
		const reopen = vi.spyOn(src, 'reopen');
		const game = makeScreen();
		(game as unknown as { watchPeers(): void }).watchPeers(); // captures hostPeerId = 'host-1'

		// Both the departure and the promotion land in the one 'members' event a real
		// `hostAutoMigrate` transport delivers — never a moment with two members flagged `isHost`.
		const room = src.currentRoom()!;
		room.members = room.members.filter((m) => m.id !== 'host-1');
		room.members[0]!.isHost = true;
		(src as unknown as { emit(e: string): void }).emit('members');

		await answerAlert();
		expect(reopen).toHaveBeenCalledOnce();
	});

	it('an ordinary peer leaving still gets the plain "left the match" banner, not the host treatment', async () => {
		const room = src.currentRoom()!;
		room.members.push({
			id: 'g2',
			name: 'Bystander',
			isHost: false,
			ready: true,
			link: 'connected',
			isSelf: false,
			data: {},
		});
		const game = makeScreen();
		(game as unknown as { watchPeers(): void }).watchPeers();

		room.members = room.members.filter((m) => m.id !== 'g2');
		(src as unknown as { emit(e: string): void }).emit('members');
		await settle();

		expect((game as unknown as { lostNote: string }).lostNote).toContain('Bystander');
		expect(document.querySelector('app-alert')).toBeNull(); // no match-ending alert for this one
	});

	it('the pulse-timeout path (a frozen host) ends the match the same way', async () => {
		const { nav } = await import('../src/app');
		const game = makeScreen();
		let lostCb: ((id: string, wasHost: boolean) => void) | undefined;
		(game as unknown as { wirePause(s: PongMatchSession): void }).wirePause(stubSession((cb) => (lostCb = cb)));

		lostCb!('host-1', true);
		await answerAlert();
		expect(nav.toWaitingRoom).toHaveBeenCalledOnce();
	});

	it('the same host departure reported twice (both paths) only ends the match once', async () => {
		const { nav } = await import('../src/app');
		const game = makeScreen();
		(game as unknown as { watchPeers(): void }).watchPeers();
		let lostCb: ((id: string, wasHost: boolean) => void) | undefined;
		(game as unknown as { wirePause(s: PongMatchSession): void }).wirePause(stubSession((cb) => (lostCb = cb)));

		const room = src.currentRoom()!;
		room.members = room.members.filter((m) => m.id !== 'host-1');
		(src as unknown as { emit(e: string): void }).emit('members');
		lostCb!('host-1', true); // the timeout path noticing the same departure a beat later

		await answerAlert();
		expect(document.querySelectorAll('app-alert')).toHaveLength(0); // already answered — no second one queued
		expect(nav.toWaitingRoom).toHaveBeenCalledOnce();
	});
});

describe('GameScreen: captureAllInput stops once the match is ending', () => {
	it('returns false and never touches the simulation once endingMatch is set', () => {
		const game = makeScreen();
		const inner = game as unknown as Record<string, unknown>;
		let processed = 0;
		inner.game = {
			fullState: { tick: 0 },
			processFrame: () => {
				processed++;
				return { tick: 0, events: [] };
			},
		};
		inner.endingMatch = true;

		expect(game.captureAllInput({} as never)).toBe(false);
		expect(processed).toBe(0);
	});
});
