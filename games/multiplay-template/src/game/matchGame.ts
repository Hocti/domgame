// Pong, as the match layer sees it — the one file `@hocti/netplay` is told about the game through.
//
// A fork replaces this file alongside the rest of `src/game/` and imports the match layer
// unchanged. See `MatchGame` in `libs/netkit/netplay/src/matchGame.ts` for what each field is for.
import type { ValueCodec } from '@domgame-netkit/framesync';
import type { MatchGame, MatchSession, RollbackDriver } from '@domgame-netkit/netplay';
import { hashState } from 'utils/state';
import { DT } from './constants';
import { pongInputCodec } from './inputCodec';
import { IDLE_INPUT, type MatchConfig, type PongInput, type PongState } from './types';

/** The host's `init` config, checked field by field before a guest builds a match from it. */
const matchConfigCodec: ValueCodec<MatchConfig> = {
	encode: (config) => config,
	decode(value) {
		if (!isRecord(value) || !Array.isArray(value.players)) return undefined;
		if (
			!finiteNumber(value.targetScore) ||
			!finiteNumber(value.timeLimitSec) ||
			typeof value.fieldColor !== 'string' ||
			!finiteNumber(value.ballSpeed) ||
			!finiteNumber(value.paddleSpeed) ||
			!finiteNumber(value.paddleLen) ||
			!finiteNumber(value.ballAccel) ||
			!finiteNumber(value.lineBias) ||
			(value.seed !== undefined && typeof value.seed !== 'string') ||
			(value.cpuLevel !== undefined && !finiteNumber(value.cpuLevel))
		)
			return undefined;
		for (const player of value.players) {
			if (
				!isRecord(player) ||
				!finiteNumber(player.controllerIndex) ||
				typeof player.color !== 'string' ||
				(player.team !== 'left' && player.team !== 'right') ||
				(player.cpu !== undefined && typeof player.cpu !== 'boolean') ||
				(player.edgeColor !== undefined && typeof player.edgeColor !== 'string') ||
				(player.charId !== undefined && !finiteNumber(player.charId)) ||
				(player.paddleLenLevel !== undefined && !finiteNumber(player.paddleLenLevel)) ||
				(player.cpuLevel !== undefined && !finiteNumber(player.cpuLevel))
			)
				return undefined;
		}
		return value as MatchConfig;
	},
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value);
}

export const pongMatchGame: MatchGame<MatchConfig, PongInput> = {
	frameMs: DT * 1000,
	idleInput: IDLE_INPUT,
	inputCodec: pongInputCodec,
	configCodec: matchConfigCodec,
	hashState,
	describeInput: (ip) => `${ip.ax},${ip.ay}${ip.dash ? '+d' : ''}${ip.brake ? '+b' : ''}`,
};

/** The session type every Pong screen holds. */
export type PongMatchSession = MatchSession<MatchConfig, PongInput>;
/** The rollback driver type `GameScreen` holds. */
export type PongRollbackDriver = RollbackDriver<PongState, PongInput>;
