import { describe, it, expect } from 'vitest';
import { inMatch, matchMembers, rosterPatch } from '../src/net/roster';
import { roomTuning, tuningPatch } from '../src/net/roomTuning';
import type { MemberRow, RoomRow } from '../src/net/viewModel';

const member = (id: string, at: string, over: Partial<MemberRow> = {}): MemberRow => ({
	id,
	name: id,
	isHost: false,
	ready: false,
	link: 'connected',
	isSelf: false,
	data: { at },
	...over,
});
const room = (data: Record<string, string>) => ({ data }) as unknown as RoomRow;

describe('which machines are in the match', () => {
	const members = [member('a', 'match'), member('b', 'room'), member('c', 'match')];

	it('leaves out whoever is in the waiting room, but never this machine', () => {
		expect(inMatch(members).map((m) => m.id)).toEqual(['a', 'c']);
		const self = [member('a', 'room', { isSelf: true }), ...members.slice(1)];
		expect(inMatch(self).map((m) => m.id)).toEqual(['a', 'c']);
	});

	it('every machine gets the same list in the host’s order, whoever came or went since', () => {
		const { machines } = rosterPatch(members);
		const later = [member('d', 'match'), member('c', 'match'), member('a', 'match'), member('b', 'match')];
		expect(matchMembers({ room: room({ machines }), members: later }).map((m) => m.id)).toEqual(['a', 'c']);
		expect(matchMembers({ room: room({ machines }), members: [later[1]!] }).map((m) => m.id)).toEqual(['c']);
	});

	it('is nobody when the room says nothing, or nonsense', () => {
		for (const machines of ['', '{', '"a"', '[1]'])
			expect(matchMembers({ room: room({ machines }), members })).toEqual([]);
		expect(matchMembers({ room: room({}), members })).toEqual([]);
	});
});

describe('the room’s netcode settings', () => {
	it('are automatic until the host sets a number', () => {
		expect(roomTuning(room({}))).toMatchObject({ autoDelay: true, autoRollback: true });
		expect(roomTuning(room({ delay: '4', rollback: '0' }))).toEqual({
			inputDelay: 4,
			rollbackFrames: 0,
			autoDelay: false,
			autoRollback: false,
		});
		expect(roomTuning(room({ delay: '-1', rollback: 'x' }))).toMatchObject({ autoDelay: true, autoRollback: true });
	});

	it('show what the running match is at, and freeze that when automatic goes off', () => {
		const now = roomTuning(room({}), { inputDelay: 7, rollbackFrames: 3 });
		expect(now).toMatchObject({ inputDelay: 7, rollbackFrames: 3 });
		expect(tuningPatch(now, { autoDelay: false })).toEqual({ delay: '7' });
		expect(tuningPatch(now, { autoRollback: true })).toEqual({ rollback: null });
		expect(tuningPatch(now, { inputDelay: 2 })).toEqual({ delay: '2' });
	});
});
