// Which machines of a room are in the match being set up or played. The others wait in the waiting
// room for the next one: they came while it was running, or their player quit it.
//
// Each machine says for itself where it is (`at`, member data). The host freezes the answer when a
// match starts (`machines`, room data), so every machine builds its session from the same list.
import type { MemberRow, RoomRow } from './viewModel';

/** `room`: on the waiting room screen. `match`: anywhere from character select to the result. */
export type Whereabouts = 'room' | 'match';

export const atPatch = (at: Whereabouts): { at: string } => ({ at });

export const isInMatch = (m: MemberRow): boolean => m.data.at === 'match';

/** Everybody choosing or playing with this machine, itself included, from character select on. */
export const inMatch = (members: readonly MemberRow[]): MemberRow[] => members.filter((m) => m.isSelf || isInMatch(m));

/** The host's write that goes with every `phase: 'starting'`. */
export const rosterPatch = (members: readonly MemberRow[]): { machines: string } => ({
	machines: JSON.stringify(inMatch(members).map((m) => m.id)),
});

function machinesOf(room: RoomRow): string[] {
	try {
		const v = JSON.parse(room.data.machines ?? '[]') as unknown;
		return Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string') : [];
	} catch {
		return [];
	}
}

/** The machines of the match that was started last, in the host's order. One that left the room is gone. */
export function matchMembers(r: { room: RoomRow; members: readonly MemberRow[] }): MemberRow[] {
	return machinesOf(r.room).flatMap((id) => r.members.find((m) => m.id === id) ?? []);
}
