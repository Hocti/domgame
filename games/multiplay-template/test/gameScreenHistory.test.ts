import { describe, expect, it, vi } from 'vitest';
import { FrameHistory } from '@domgame-netkit/modelstategame';
import { UIMaster } from 'domgameui';
import { InputSource, type InputGroup } from 'controlwrap';
import { GameScreen } from '../src/screens/GameScreen';
import { PongGame } from '../src/game/PongGame';
import { audio } from '../src/audio/AudioBus';
import type { MatchConfig, PongInput, PongState } from '../src/game/types';

const config: MatchConfig = {
	seed: 'history-test',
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
		{ controllerIndex: 1, color: '#0f0', team: 'right', charId: 1, cpu: false, paddleLenLevel: 2 },
	],
} as MatchConfig;

const idle: PongInput[] = [
	{ ax: 0, ay: 0, dash: false, brake: false },
	{ ax: 0, ay: 0, dash: false, brake: false },
];

const idleIps: InputGroup = {
	[InputSource.ui]: { ui_tap: [], ui_pressing: [], ui_repeat: [] } as never,
	[InputSource.system]: { ui_tap: [], ui_pressing: [], ui_repeat: [] } as never,
	[InputSource.player]: {},
};

describe('GameScreen local dev history', () => {
	it('F10/F11 playback freezes the loop and F2 truncates the future before normal play resumes', () => {
		UIMaster._resetForTest();
		UIMaster.create(document.body.appendChild(document.createElement('div')));
		vi.spyOn(audio, 'se').mockImplementation(() => undefined);
		const screen = document.createElement(GameScreen.tag) as GameScreen;
		screen.config = config;
		const game = new PongGame(config, 3);
		const history = new FrameHistory<PongState, PongInput>();
		history.record({ frame: game.fullState!.tick, state: game.fullState! });
		for (let i = 0; i < 5; i++) {
			const state = game.processFrame(idle);
			history.record({ frame: state.tick, state, inputs: idle });
		}

		const inner = screen as unknown as {
			game: PongGame;
			moveInHistory(direction: -1 | 1): boolean;
			resumeFromHistory(): void;
			// The frame loop's own state lives in `@hocti/netplay`'s `MatchRunner`.
			runner: {
				history: FrameHistory<PongState, PongInput>;
				historyPlayback: boolean;
				stepMode: boolean;
				lastTime: number;
			};
		};
		inner.game = game;
		inner.runner.history = history;

		expect(inner.moveInHistory(-1)).toBe(true);
		expect(inner.moveInHistory(-1)).toBe(true);
		expect(game.fullState!.tick).toBe(3);
		expect(inner.runner.historyPlayback).toBe(true);

		inner.runner.lastTime = performance.now() - 1000;
		screen.captureAllInput(idleIps);
		expect(game.fullState!.tick).toBe(3);

		inner.runner.stepMode = true;
		inner.resumeFromHistory();
		expect(inner.runner.historyPlayback).toBe(false);
		expect(inner.runner.stepMode).toBe(false);
		expect(history.latestFrame).toBe(3);
		expect(history.length).toBe(4);

		inner.runner.lastTime = performance.now() - 18;
		screen.captureAllInput(idleIps);
		expect(game.fullState!.tick).toBe(4);
		expect(history.latestFrame).toBe(4);
	});
});
