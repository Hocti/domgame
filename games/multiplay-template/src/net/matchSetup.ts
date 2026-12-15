// Room + members + CPU roster → the `MatchConfig` the game screen runs.
//
// The one place that turns "what everyone picked in the shared selection screens" into a match,
// so single player, couch multiplayer and (once input replication lands) online all produce it
// the same way from the same replicated keys.
//
// Every value read here is written by the shared screens through `setRoomData`/`setSelfData`;
// the key names are theirs (`OnlineCharSelectScreen`'s header lists them). Anything missing falls
// back to a sane default rather than throwing: a match that starts with the wrong paddle length
// is a bug, a match that refuses to start because one key never arrived is a dead end.
import { PALETTE } from '../game/palette';
import type { MatchConfig, MatchRules, PlayerSetup, Team } from '../game/types';
import { settings } from '../store/settings';
import { roomSeats } from './seats';
import type { MemberRow, RoomRow } from './viewModel';

/** A CPU seat as the host writes it into room data — see `OnlineCharSelectScreen`. */
export type CpuSeat = { id: number; team: Team; colorIdx: number; cpuLevel: number };

export function parseCpus(room: RoomRow): CpuSeat[] {
	try {
		const v = JSON.parse(room.data.cpus ?? '[]');
		return Array.isArray(v) ? (v as CpuSeat[]) : [];
	} catch {
		return [];
	}
}

const num = (v: string | undefined, fallback: number): number => {
	const n = Number(v);
	return Number.isFinite(n) ? n : fallback;
};

/** The rules half — written by `RulesModal` (online) or `nav.singlePlay` (local). */
export function rulesFromRoom(room: RoomRow): MatchRules {
	const last = settings.get().lastRules;
	return {
		targetScore: num(room.data.targetScore, last.targetScore),
		timeLimitSec: num(room.data.timeLimitSec, last.timeLimitSec),
		// The venue, chosen on the stage-select screen. Falls back to the last local choice so a
		// match started without ever visiting that screen still has a field to draw.
		fieldColor: room.data.fieldColor ?? last.fieldColor,
		ballSpeed: num(room.data.ballSpeed, last.ballSpeed),
		paddleSpeed: num(room.data.paddleSpeed, last.paddleSpeed),
		paddleLen: num(room.data.paddleLen, last.paddleLen),
		ballAccel: num(room.data.ballAccel, last.ballAccel),
		lineBias: num(room.data.lineBias, last.lineBias),
	};
}

/**
 * The write side of {@link rulesFromRoom}, so the key names live in one file and not in four.
 *
 * Three places produce these now — the room a local match opens with, the waiting room's [Start
 * game], and the rules panel a host can reopen from character or venue select — and a key spelled
 * differently in any of them is a rule that silently reverts to its default.
 */
export function rulesToRoom(r: MatchRules): Record<string, string> {
	return {
		targetScore: String(r.targetScore),
		timeLimitSec: String(r.timeLimitSec),
		ballSpeed: String(r.ballSpeed),
		paddleSpeed: String(r.paddleSpeed),
		paddleLen: String(r.paddleLen),
		ballAccel: String(r.ballAccel),
		lineBias: String(r.lineBias),
		fieldColor: r.fieldColor,
	};
}

/**
 * The whole config, built from **seats** — see `net/seats.ts` for why a seat is not a member.
 *
 * `localControllerIndex` is the fallback for a seat that never recorded which controller drives
 * it, and only ever applies to a local one: a `pad` is an index into *its own machine's* input
 * channels and means nothing here.
 *
 * **A remote seat is a paddle with no controller, and not a CPU.** It used to be marked `cpu` —
 * the placeholder for "there is no input replication yet", which made an online match into four
 * machines each watching their own AI play. Now `MatchSession` fills those slots from the
 * wire, so the flag would be actively wrong: a `cpu` seat is one the *simulation* drives from
 * state, and nothing arriving over the network would ever be read.
 */
export function matchConfigFrom(
	room: RoomRow,
	members: readonly MemberRow[],
	localControllerIndex: number
): MatchConfig {
	const color = (idx: number | undefined, fallback: number): string => PALETTE[(idx ?? fallback) % PALETTE.length]!;
	const players: PlayerSetup[] = [
		...roomSeats(members).map((s, i): PlayerSetup => ({
			// Only a seat on this machine has a controller; everyone else is driven for now.
			controllerIndex: s.isLocal ? (s.pad < 0 ? localControllerIndex : s.pad) : -1,
			color: color(s.color, i),
			team: s.team,
			// The colour someone picked *is* the character they picked — one choice, one key.
			charId: (s.color ?? i) % PALETTE.length,
			cpu: false,
			edgeColor: s.edge === undefined ? undefined : color(s.edge, 0),
			paddleLenLevel: s.len,
		})),
		...parseCpus(room).map((c): PlayerSetup => ({
			controllerIndex: -1,
			color: PALETTE[c.colorIdx % PALETTE.length]!,
			team: c.team,
			charId: c.colorIdx % PALETTE.length,
			cpu: true,
			cpuLevel: c.cpuLevel,
		})),
	];
	return { ...rulesFromRoom(room), players };
}
