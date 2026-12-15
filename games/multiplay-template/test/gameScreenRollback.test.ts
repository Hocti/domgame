// The acceptance test for Part 3 of the rollback plan: does the *live* wiring — two real
// `GameScreen`s, each running its own real `MatchSession` and real `RollbackDriver` — actually
// keep two machines in sync once rollback is armed, not just the standalone engine
// (`libs/netkit/rollback/test/RollbackSession.test.ts`) or the headless-but-driver-free scenario harness
// (`rollbackConvergence.test.ts`).
//
// Bypasses `firstUpdated()`/`buildMatch()` (no pixi, no real DOM tree needed) the same way
// `pauseOwner.test.ts` does — `config`/`session`/`game`/`live` are stuffed directly, and each
// simulated frame is forced by backdating `lastTime` rather than waiting on real wall-clock time,
// since `captureAllInput`'s fixed-timestep accumulator is otherwise driven by `performance.now()`.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { InputSource, type InputGroup } from 'controlwrap';
import { initGameI18n } from '../src/i18n';
import { initInput } from '../src/input';
import { GameScreen } from '../src/screens/GameScreen';
import { PongGame } from '../src/game/PongGame';
import { hashState } from 'utils/state';
import { MatchSession, seatOwners, type MatchLink } from '@domgame-netkit/netplay';
import { Phase, type MatchConfig, type PongState } from '../src/game/types';
import { pongMatchGame, type PongMatchSession } from '../src/game/matchGame';

/** Same as `matchSync.test.ts`'s own `room()` — synchronous delivery over linked `MatchLink`s. */
function room(ids: string[]): Record<string, MatchLink> {
	const boxes = new Map<string, ((from: string, ch: number, data: Uint8Array) => void)[]>();
	const links: Record<string, MatchLink> = {};
	for (const id of ids) {
		boxes.set(id, []);
		links[id] = {
			selfId: id,
			unreliableOk: true,
			maxUnreliableBytes: 1200,
			send: (to, ch, data) => {
				for (const t of to === 'all' ? ids.filter((x) => x !== id) : [to]) {
					for (const cb of boxes.get(t) ?? []) cb(id, ch, data.slice());
				}
			},
			onMessage: (cb) => {
				boxes.get(id)!.push(cb);
				return () => {};
			},
		};
	}
	return links;
}

const config: MatchConfig = {
	seed: 'gamescreen-rollback',
	targetScore: 99,
	timeLimitSec: 0,
	fieldColor: '#101010',
	ballSpeed: 3,
	paddleSpeed: 3,
	paddleLen: 3,
	ballAccel: 3,
	lineBias: 3,
	players: [
		{ controllerIndex: 0, color: '#f00', team: 'left', charId: 0, cpu: false, paddleLenLevel: 2 },
		{ controllerIndex: -1, color: '#0f0', team: 'right', charId: 1, cpu: false, paddleLenLevel: 2 },
	],
} as MatchConfig;

const idleIps: InputGroup = {
	[InputSource.ui]: { ui_tap: [], ui_pressing: [], ui_repeat: [] } as never,
	[InputSource.system]: { ui_tap: [], ui_pressing: [], ui_repeat: [] } as never,
	[InputSource.player]: {},
};

const STEP_S = 1 / 60;

/** Forces exactly one simulated frame regardless of how fast the test itself runs — the fixed-
 *  timestep accumulator is otherwise driven by real `performance.now()` gaps between calls, which
 *  a synchronous test loop never produces on its own. */
function tickOnce(g: GameScreen): void {
	runnerOf(g).lastTime = performance.now() - STEP_S * 1000 - 1;
	g.captureAllInput(idleIps);
}

/** The screen's game-agnostic frame loop (`@hocti/netplay`'s `MatchRunner`), where the clock, the
 *  `live` flag and the rollback driver now live. */
function runnerOf(g: GameScreen): Record<string, unknown> {
	return (g as unknown as { runner: Record<string, unknown> }).runner;
}

function makeScreen(config: MatchConfig, session: PongMatchSession): GameScreen {
	const g = document.createElement(GameScreen.tag) as GameScreen;
	const inner = g as unknown as Record<string, unknown>;
	g.config = config;
	g.session = session;
	inner.game = new PongGame(config, 3);
	runnerOf(g).live = true;
	runnerOf(g).lastTime = 0;
	return g;
}

describe('rollback, wired live through two real GameScreens', () => {
	beforeAll(() => {
		initGameI18n();
		initInput();
		UIMaster._resetForTest();
		UIMaster.create(document.body.appendChild(document.createElement('div')));
	});

	it('activates the driver and keeps two real GameScreen loops in sync once rollback is armed, under a staggered tick pattern', () => {
		const links = room(['A', 'B']);
		const owners = seatOwners(['A', 'B'], 0);
		const initialTuning = { inputDelay: 3, rollbackFrames: 4 };
		const hostSession = new MatchSession({
			game: pongMatchGame,
			link: links.A!,
			isHost: true,
			hostId: 'A',
			peerIds: ['A', 'B'],
			owners,
			config,
			initialTuning,
		});
		const guestSession = new MatchSession({
			game: pongMatchGame,
			link: links.B!,
			isHost: false,
			hostId: 'A',
			peerIds: ['A', 'B'],
			owners,
			config,
			initialTuning,
		});
		hostSession.declareReady();
		guestSession.declareReady();
		expect(hostSession.stage).toBe('running');
		expect(guestSession.stage).toBe('running');

		// Construct both sessions already armed; the pulse's future-frame activation is covered by
		// `matchSession.test.ts`, while this test is about GameScreen's live rollback wiring.
		expect(hostSession.rollbackFrames).toBe(4);

		const hostScreen = makeScreen(config, hostSession);
		const guestScreen = makeScreen(config, guestSession);

		// Host-then-guest each round, same total tick count on both — deliberately simple rather
		// than trying to assert through an asymmetric catch-up pattern (that convergence property
		// is already proven thoroughly, against the same engine and the same `PongGame`, by
		// `rollbackConvergence.test.ts`; what *this* test is for is the wiring, not re-proving
		// convergence under stress). Even alternating in lockstep still exercises real prediction:
		// the host ticks before the guest's same-round send has gone out, so its own rollback
		// driver is guessing the guest's newest frame every single round, not just occasionally.
		for (let round = 0; round < 60; round++) {
			tickOnce(hostScreen);
			tickOnce(guestScreen);
		}

		const hostState = (hostScreen as unknown as { game: { fullState: unknown } }).game.fullState;
		const guestState = (guestScreen as unknown as { game: { fullState: unknown } }).game.fullState;
		const hostGame = (hostScreen as unknown as { game: { fullState: { tick: number } } }).game;
		const guestGame = (guestScreen as unknown as { game: { fullState: { tick: number } } }).game;

		expect(runnerOf(hostScreen).rollbackDriver).toBeDefined();
		expect(runnerOf(guestScreen).rollbackDriver).toBeDefined();
		expect(hostGame.fullState.tick).toBeGreaterThan(30);
		// Compared at the same tick, exactly like `matchSync.test.ts` — the two screens are not
		// necessarily on the exact same frame the instant the loop above stops.
		expect(guestGame.fullState.tick).toBe(hostGame.fullState.tick);
		expect(hashState(hostState)).toBe(hashState(guestState));
	});

	it('does not commit a speculative end state, then commits the confirmed result exactly once', () => {
		const screen = document.createElement(GameScreen.tag) as GameScreen;
		const inner = screen as unknown as Record<string, unknown>;
		inner.game = new PongGame(config, 3);
		const current = (inner.game as PongGame).fullState!;
		const speculative = { ...current, tick: 9, phase: Phase.ended } as PongState;
		const confirmed = { ...current, tick: 8, phase: Phase.rally } as PongState;
		const runner = runnerOf(screen);
		const confirmedAt = (state: PongState) => ({
			confirmedFrame: state.tick,
			stateAt: (frame: number) => (frame === state.tick ? state : undefined),
		});
		runner.rollbackDriver = confirmedAt(confirmed);
		// The runner hands every newly confirmed frame to the screen's `present` hook.
		const commitPresentation = (state: PongState) =>
			(runner as unknown as { commitPresentation(state: PongState): boolean }).commitPresentation(state);
		const privateScreen = screen as unknown as {
			presentEvents(state: PongState): void;
			finish(state: PongState): void;
		};
		const present = vi.spyOn(privateScreen, 'presentEvents').mockImplementation(() => undefined);
		const finish = vi.spyOn(privateScreen, 'finish').mockImplementation(() => undefined);

		expect(commitPresentation(speculative)).toBe(false);
		expect(present).toHaveBeenCalledWith(confirmed);
		expect(finish).not.toHaveBeenCalled();

		runner.rollbackDriver = confirmedAt(speculative);
		expect(commitPresentation(speculative)).toBe(true);
		expect(finish).toHaveBeenCalledTimes(1);
		expect(finish).toHaveBeenCalledWith(speculative);
		expect(commitPresentation(speculative)).toBe(false);
		expect(finish).toHaveBeenCalledTimes(1);
	});

	it('discards rollback history whenever a hard jump replaces the game state', () => {
		const screen = document.createElement(GameScreen.tag) as GameScreen;
		const inner = screen as unknown as Record<string, unknown>;
		screen.config = config;
		inner.game = new PongGame(config, 3);
		const runner = runnerOf(screen);
		runner.rollbackDriver = { stale: true };
		(runner as unknown as { afterJump(): void }).afterJump();
		expect(runner.rollbackDriver).toBeUndefined();
	});

	it('offers a confirmed, not speculative, state to hash and pause sync', () => {
		const screen = document.createElement(GameScreen.tag) as GameScreen;
		const inner = screen as unknown as Record<string, unknown>;
		const game = new PongGame(config, 3);
		for (let i = 0; i < 10; i++)
			game.processFrame([
				{ ax: 0, ay: 0, dash: false, brake: false },
				{ ax: 0, ay: 0, dash: false, brake: false },
			]);
		inner.game = game;
		const confirmed = { ...(inner.game as PongGame).fullState!, tick: 7 } as PongState;
		runnerOf(screen).rollbackDriver = { confirmedState: () => confirmed };
		let readSnapshot: (() => { frame: number; state: unknown }) | undefined;
		const session = {
			snapshot: (cb: () => { frame: number; state: unknown }) => (readSnapshot = cb),
			onSync: () => {},
			onStepMode: () => {},
			onStep: () => {},
			onPeerLost: () => {},
			onConnection: () => {},
			onDesync: () => {},
			onPauseChange: () => {},
		} as unknown as PongMatchSession;
		(screen as unknown as { wirePause(session: PongMatchSession): void }).wirePause(session);
		expect(readSnapshot?.()).toEqual({ frame: 7, state: confirmed });
	});
});
