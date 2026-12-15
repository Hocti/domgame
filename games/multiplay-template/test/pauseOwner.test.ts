// Who is allowed to stop the match, and who the pause menu then belongs to.
//
// A match runs in UIInputMode.multi, where only the *main* player's device feeds the shared
// UI channel — so reading `ips.system` for the pause press (what GameScreen used to do) let
// seat 1 and nobody else pause. Every seat that is actually playing is read from its own
// channel now, and the seat that pressed is remembered, because the pause menu's Controls
// entry opens that device's own mapping.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { UIMaster } from 'domgameui';
import { ControlWrap, ControllerId, InputSource, type Input, type InputGroup } from 'controlwrap';
import { initGameI18n } from '../src/i18n';
import { initInput } from '../src/input';
import { DEFAULT_RULE_LEVELS } from '../src/game/constants';
import { GameScreen } from '../src/screens/GameScreen';
import { Phase, type MatchConfig, type PongState } from '../src/game/types';

const idle: Input = { ui_tap: [], ui_pressing: [], ui_repeat: [] };
/** A pad's start button arrives as a `escape` ui_tap on that pad's own channel. */
const start: Input = { ...idle, ui_tap: ['escape'] };

/** Two humans on gamepads 1 & 2, plus a CPU — the case the old code got wrong. */
const config: MatchConfig = {
	targetScore: 5,
	timeLimitSec: 0,
	fieldColor: '#0a0a14',
	...DEFAULT_RULE_LEVELS,
	players: [
		{ controllerIndex: ControllerId.GAMEPAD_1, color: '#f55', team: 'left' },
		{ controllerIndex: ControllerId.GAMEPAD_2, color: '#59f', team: 'right' },
		{ controllerIndex: -1, color: '#5f9', team: 'right', cpu: true },
	],
};

/** One frame in which `by` (a controller index) holds start, or nobody does. */
function frame(by?: number): InputGroup {
	const player: Record<number, Input> = {};
	for (const p of config.players) if (p.controllerIndex >= 0) player[p.controllerIndex] = { ...idle };
	if (by !== undefined && by !== ControllerId.SYSTEM) player[by] = start;
	return {
		[InputSource.ui]: idle,
		[InputSource.system]: by === ControllerId.SYSTEM ? start : idle,
		[InputSource.player]: player,
	};
}

let game: GameScreen;
let opened: number[];

/**
 * A GameScreen with a match in progress, but no pixi and no pause panel: `openPause` is
 * replaced by the bookkeeping half of the real one, so the frame loop can be driven without
 * a renderer or a UIMaster behind it.
 */
function makeGame(): GameScreen {
	const g = document.createElement(GameScreen.tag) as GameScreen;
	g.config = config;
	const inner = g as unknown as Record<string, unknown>;
	// Enough of a PongGame for the unpaused branch to run: it steps, it has a score to read,
	// and it never ends. There is no renderer and no scoreboard in the DOM, so both are no-ops.
	const state = { tick: 0, phase: Phase.rally, scores: [0, 0], timeLeftSec: 0, events: [] } as unknown as PongState;
	inner.game = {
		fullState: state,
		processFrame: () => {
			state.tick++;
			return state;
		},
	};
	opened = [];
	g.openPause = (by: number = ControllerId.SYSTEM) => {
		opened.push(by);
		inner.pausedBy = by;
		inner.paused = true;
	};
	return g;
}

describe('who can pause', () => {
	beforeAll(() => {
		localStorage.clear();
		initGameI18n();
		initInput();
		UIMaster._resetForTest();
		UIMaster.create(document.body.appendChild(document.createElement('div')));
	});

	beforeEach(() => {
		game = makeGame();
	});

	it('lets the main player pause', () => {
		game.captureAllInput(frame(ControllerId.GAMEPAD_1));
		expect(opened).toEqual([ControllerId.GAMEPAD_1]);
		expect(game.pauser).toBe(ControllerId.GAMEPAD_1);
	});

	it('lets a second player pause with their own pad', () => {
		game.captureAllInput(frame(ControllerId.GAMEPAD_2));
		expect(opened).toEqual([ControllerId.GAMEPAD_2]);
		expect(game.pauser).toBe(ControllerId.GAMEPAD_2);
	});

	it('takes the keyboard Escape key, which belongs to no seat', () => {
		game.captureAllInput(frame(ControllerId.SYSTEM));
		expect(game.pauser).toBe(ControllerId.SYSTEM);
	});

	it('ignores a pad nobody is playing on', () => {
		const ips = frame();
		ips[InputSource.player][ControllerId.GAMEPAD_4] = start;
		game.captureAllInput(ips);
		expect(opened).toEqual([]);
	});

	it('does not pause on a quiet frame', () => {
		game.captureAllInput(frame());
		expect(opened).toEqual([]);
	});

	it('names the pauser for the menu heading', () => {
		const cw = ControlWrap.getInstance() as unknown as Record<string, unknown>;
		const names = cw.getName;
		const indexs = cw.getIndexs;
		cw.getIndexs = () => [ControllerId.GAMEPAD_1, ControllerId.GAMEPAD_2];
		cw.getName = (i: number) => (i === ControllerId.GAMEPAD_2 ? 'DualSense' : 'Xbox Wireless Controller');

		game.captureAllInput(frame(ControllerId.GAMEPAD_2));
		expect(game.pauserName()).toBe('DualSense');

		const kb = makeGame();
		kb.openPause(ControllerId.KEYBOARD_2);
		expect(kb.pauserName()).toBe('Keyboard 2');

		cw.getName = names;
		cw.getIndexs = indexs;
	});
});
