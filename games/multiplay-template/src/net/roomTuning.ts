// The host's netcode settings for the room: room data, so that they outlive a match and reach
// whoever inherits the room. An absent key is automatic.
import { INPUT_DELAY, type MatchSession } from '@domgame-netkit/netplay';
import type { TuningPatch } from 'roompanel';
import type { RoomRow } from './viewModel';

/** How long a host may have everyone wait for a player who dropped off the network, in seconds. */
export const WAITS: readonly number[] = [5, 10, 15, 20, 30];
const DEFAULT_WAIT = 10;

export function roomWait(room?: Pick<RoomRow, 'data'>): number {
	const sec = Number(room?.data.wait);
	return WAITS.includes(sec) ? sec : DEFAULT_WAIT;
}

/** Where the automatic prediction starts from, before anything has been measured. */
const ROLLBACK_START = 6;

type Session = Pick<MatchSession<never, never>, 'inputDelay' | 'rollbackFrames'>;

export type RoomTuning = { inputDelay: number; rollbackFrames: number; autoDelay: boolean; autoRollback: boolean };

function frames(v: string | undefined): number | undefined {
	const n = Number(v);
	return v !== undefined && Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** What the next match starts with — or, given the running one, what it is at now. */
export function roomTuning(room: RoomRow, session?: Session | null): RoomTuning {
	const delay = frames(room.data.delay);
	const rollback = frames(room.data.rollback);
	return {
		inputDelay: session?.inputDelay ?? delay ?? INPUT_DELAY,
		rollbackFrames: session?.rollbackFrames ?? rollback ?? ROLLBACK_START,
		autoDelay: delay === undefined,
		autoRollback: rollback === undefined,
	};
}

/** Room data for a change made in the room panel. Taking a number off automatic keeps it where it is. */
export function tuningPatch(now: RoomTuning, patch: TuningPatch): Record<string, string | null> {
	const out: Record<string, string | null> = {};
	if (patch.autoDelay !== undefined) out.delay = patch.autoDelay ? null : String(now.inputDelay);
	if (patch.inputDelay !== undefined) out.delay = String(patch.inputDelay);
	if (patch.autoRollback !== undefined) out.rollback = patch.autoRollback ? null : String(now.rollbackFrames);
	if (patch.rollbackFrames !== undefined) out.rollback = String(patch.rollbackFrames);
	return out;
}
