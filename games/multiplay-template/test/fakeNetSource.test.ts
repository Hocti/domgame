// The fake source's value is entirely in what it *guarantees*, so those guarantees are pinned
// here rather than left to a seed that a later edit could quietly shift.
//
// Two properties matter:
//   • determinism — the same list every launch, or "row 3 is too tall" is not reproducible;
//   • the hostile cases — §11's list of layout-breakers must be present, because a room list
//     that has only ever been seen with tidy data looks finished and is not.
import { describe, it, expect, afterEach } from 'vitest';
import { FakeNetSource } from '../src/net/fakeSource';

const sources: FakeNetSource[] = [];
const make = (name = 'Tester') => {
	const s = new FakeNetSource(name);
	sources.push(s);
	return s;
};

afterEach(() => {
	// The source runs two intervals; leaking them across tests makes later ones flaky.
	while (sources.length) sources.pop()!.dispose();
});

describe('FakeNetSource', () => {
	it('generates the same rooms every time', async () => {
		const a = await make().listRooms();
		const b = await make().listRooms();
		expect(a.map((r) => r.id)).toEqual(b.map((r) => r.id));
		expect(a.map((r) => r.name)).toEqual(b.map((r) => r.name));
		expect(a.map((r) => `${r.mode}/${r.level}/${r.region}`)).toEqual(
			b.map((r) => `${r.mode}/${r.level}/${r.region}`)
		);
	});

	it('includes every layout-breaking case the plan lists', async () => {
		const rooms = await make().listRooms();
		expect(rooms.some((r) => r.name.length > 60)).toBe(true); // far past the column width
		expect(rooms.some((r) => /\p{Extended_Pictographic}/u.test(r.name))).toBe(true); // all-emoji
		expect(rooms.some((r) => /[一-鿿]/.test(r.name))).toBe(true); // CJK
		expect(rooms.some((r) => r.members >= r.maxMembers)).toBe(true); // full
		expect(rooms.some((r) => r.state === 'playing')).toBe(true); // already started
		expect(rooms.some((r) => r.lock === 'pw+friend')).toBe(true); // both locks at once
	});

	it('never gives a room a ping — nobody is connected to anyone until they join it', async () => {
		const s = make();
		const rooms = await s.listRooms();
		expect(rooms.every((r) => !('pingMs' in r))).toBe(true);
		const { members } = await s.roomDetail(rooms[0].id);
		expect(members.every((m) => m.pingMs === undefined)).toBe(true);
	});

	it('gives members a ping once we have actually joined the room', async () => {
		const s = make();
		const open = (await s.listRooms()).find((r) => r.joinable && r.lock === 'none')!;
		await s.joinRoom(open.id);
		const members = s.currentRoom()!.members.filter((m) => !m.isSelf);
		expect(members.length).toBeGreaterThan(0);
		expect(members.every((m) => typeof m.pingMs === 'number')).toBe(true);
	});

	it('serves the three states that cannot be generated', async () => {
		const s = make();
		s.scenario = 'single';
		expect(await s.listRooms()).toHaveLength(1);
		s.scenario = 'empty';
		expect(await s.listRooms()).toHaveLength(0);
		s.scenario = 'error';
		await expect(s.listRooms()).rejects.toThrow();
		s.scenario = 'normal';
		expect((await s.listRooms()).length).toBeGreaterThan(1);
	});

	it('refuses a join the local pre-check already rejected', async () => {
		const s = make();
		const rooms = await s.listRooms();
		const full = rooms.find((r) => r.members >= r.maxMembers)!;
		expect(s.canJoin(full)).toEqual({ ok: false, reason: 'full' });
		await expect(s.joinRoom(full.id)).rejects.toThrow();

		const playing = rooms.find((r) => r.state === 'playing')!;
		expect(s.canJoin({ ...playing, lock: 'none' })).toEqual({ ok: true });

		const locked = rooms.find((r) => r.lock === 'pw')!;
		expect(s.canJoin(locked)).toEqual({ ok: false, reason: 'needPassword' });
		await expect(s.joinRoom(locked.id, 'nope')).rejects.toThrow();
	});

	it('makes the creator the host of a room that then holds only them', async () => {
		const s = make('Hocti');
		await s.createRoom({
			name: 'My room',
			maxMembers: 4,
			visibility: 'public',
			password: '',
			mode: 'classic',
			level: 'neon',
			region: 'hk',
		});
		const cur = s.currentRoom()!;
		expect(cur.room.hostName).toBe('Hocti');
		expect(cur.members).toHaveLength(1);
		expect(cur.members[0]).toMatchObject({ isSelf: true, isHost: true });

		// Leaving our own room takes it off the list — the simplest form of §12.2's room TTL.
		await s.leaveRoom();
		expect(s.currentRoom()).toBeNull();
		expect((await s.listRooms()).some((r) => r.name === 'My room')).toBe(false);
	});

	it('joins an open room and seats us in it as a non-host', async () => {
		const s = make('Guest');
		const open = (await s.listRooms()).find((r) => r.joinable && r.lock === 'none')!;
		await s.joinRoom(open.id);
		const cur = s.currentRoom()!;
		const me = cur.members.find((m) => m.isSelf)!;
		expect(me.isHost).toBe(false);
		expect(cur.members.some((m) => m.isHost)).toBe(true);

		await s.setReady(true);
		expect(cur.members.find((m) => m.isSelf)!.ready).toBe(true);
	});
});
