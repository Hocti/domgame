// A `NetSource` with no network behind it — the one the lobby screens are built against.
//
// Its job is not to be plausible; it is to be *hostile*, on purpose and reproducibly. A layout
// that only ever sees "Bob's room · 2/4" looks finished and then falls apart the first time a
// real player calls their room 「無敵最強最勁最勁最勁的對戰房間」. So the generated set
// deliberately contains the cases that break layouts: a name far past the column width, an
// all-emoji name, CJK, a full room, both locks at once, a match already in progress. §11 of the
// plan lists them; they are asserted present by the tests rather than left to the seed.
//
// There is deliberately no per-room ping here (and none in the room list UI): a ping is a
// round trip to a peer you are connected to, and nobody is connected to anyone until they are
// actually in the room together. `MemberRow.pingMs` exists for exactly that reason — it only
// ever appears once you have joined (`currentRoom()`), never while merely browsing.
//
// Everything is generated from a **fixed seed**, so the list is byte-identical on every launch.
// That is what makes "the third row is too tall" a bug you can look at twice.
//
// The awkward *states* — one room, no rooms, the fetch itself failing — cannot be generated,
// because they are the absence of data. They are `Scenario`, switched from the room list's dev
// row (dev shells only). All of it is deleted at M3 when `LobbySource` takes over.
import { t2 } from '../i18n';
import { MODES, LEVELS, REGIONS, guessRegion } from './catalog';
import {
	NetError,
	type CreateOpts,
	type JoinCheck,
	type MemberRow,
	type NetEvent,
	type NetSource,
	type RoomRow,
	type SelfInfo,
	type SourceCaps,
} from './viewModel';

/** Which of the six awkward list states the fake source is currently pretending to be in. */
export type Scenario = 'normal' | 'single' | 'empty' | 'error';

const SEED = 0x50_4f_4e_47; // arbitrary but fixed: the generated set must be the same every run
const ROOM_COUNT = 30;

/** Deterministic PRNG (mulberry32). Small, fast, and identical in node and every browser. */
function rng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const HOSTS = [
	'Hocti',
	'Alice',
	'Bob',
	'Carmen',
	'Dmitri',
	'Emi',
	'花田少年',
	'ぷにぷに',
	'Ωmega',
	'xX_n0sc0p3_Xx',
	'Jean-Luc',
	'Ravi',
];

/** Names chosen to be the wrong shape, not the wrong words. Placed at fixed indices. */
const NASTY_NAMES: Record<number, string> = {
	0: 'The Absolutely Definitive Grand Championship Match Room, Round Two, Bring Snacks',
	1: '🎯🔥🐉🎮✨🍜🚀🌈🥇🎉',
	2: '無敵最強最勁最勁最勁的對戰房間',
	3: 'ぷにぷにの部屋',
	4: 'a',
};

export class FakeNetSource implements NetSource {
	private _self: SelfInfo;
	private _rooms: RoomRow[];
	private _scenario: Scenario = 'normal';
	private _current: { room: RoomRow; members: MemberRow[] } | null = null;
	private _listeners = new Map<NetEvent, Set<() => void>>();
	private _timers: ReturnType<typeof setInterval>[] = [];
	private _nextGuest = 0;

	constructor(userName: string) {
		this._self = { id: 'self', name: userName || 'Player' };
		this._rooms = this.generate();
		// Ping drifts and rooms fill up on their own — a list that never moves hides every bug
		// in "re-fetch without stealing the cursor" (§7.5), which is the hard part of the screen.
		this._timers.push(setInterval(() => this.drift(), 1000));
		this._timers.push(setInterval(() => this.churn(), 4000));
	}

	//scenario (M0 only)=======================================================

	get scenario(): Scenario {
		return this._scenario;
	}
	set scenario(v: Scenario) {
		this._scenario = v;
		this.emit('rooms');
	}

	//generation===============================================================

	private generate(): RoomRow[] {
		const r = rng(SEED);
		const pick = <T>(arr: readonly T[]): T => arr[Math.floor(r() * arr.length)];
		const now = Date.now();
		const rooms: RoomRow[] = [];
		for (let i = 0; i < ROOM_COUNT; i++) {
			const host = HOSTS[Math.floor(r() * HOSTS.length)];
			const maxMembers = [2, 4, 6, 8][Math.floor(r() * 4)];
			// Index 5 is the full room, 6 is the match in progress — fixed so a screenshot of
			// "what a locked-out row looks like" is always the same screenshot.
			const full = i === 5;
			const playing = i === 6;
			const lock = i === 7 ? 'pw+friend' : i === 8 ? 'friend' : r() < 0.25 ? 'pw' : ('none' as RoomRow['lock']);
			rooms.push({
				id: `room-${i.toString().padStart(2, '0')}`,
				name: NASTY_NAMES[i] ?? `${host}'s room`,
				hostName: host,
				mode: pick(MODES),
				level: pick(LEVELS),
				members: full ? maxMembers : 1 + Math.floor(r() * Math.max(1, maxMembers - 1)),
				maxMembers,
				region: pick(REGIONS),
				lock,
				state: playing ? 'playing' : 'lobby',
				joinable: !full && !playing,
				createdAt: now - Math.floor(r() * 45 * 60_000),
				data: {},
			});
		}
		return rooms;
	}

	/** Ping wanders the way a real EWMA does — small steps, clamped, never a fresh random. Only
	 *  the room we are actually in has anyone to measure a round trip to. */
	private drift(): void {
		if (!this._current) return;
		for (const m of this._current.members) {
			if (m.pingMs === undefined) continue;
			m.pingMs = Math.max(4, Math.min(999, m.pingMs + Math.round((Math.random() - 0.5) * 20)));
		}
		this.emit('members');
	}

	/** People come and go. Only in rooms we are not in — our own room churns on its own timer. */
	private churn(): void {
		for (const room of this._rooms) {
			if (room.id === this._current?.room.id) continue;
			if (!room.joinable || Math.random() > 0.3) continue;
			const delta = Math.random() < 0.5 ? -1 : 1;
			room.members = Math.max(1, Math.min(room.maxMembers, room.members + delta));
		}
		if (this._current && this._current.members.length < this._current.room.maxMembers && Math.random() < 0.4) {
			this.addGuest();
		}
		this.emit('rooms');
	}

	private addGuest(): void {
		if (!this._current) return;
		const name = HOSTS[(this._nextGuest++ + 3) % HOSTS.length];
		this._current.members.push({
			id: `guest-${this._nextGuest}`,
			name,
			isHost: false,
			ready: false,
			pingMs: 20 + Math.floor(Math.random() * 200),
			link: 'connecting',
			isSelf: false,
			data: {},
		});
		this._current.room.members = this._current.members.length;
		this.emit('members');
		// Two-stage on purpose: 'connecting' has to be visible for long enough to have been
		// designed, because on a real link it is where a joiner spends their first second.
		const id = `guest-${this._nextGuest}`;
		setTimeout(() => {
			const m = this._current?.members.find((x) => x.id === id);
			if (!m) return;
			m.link = 'connected';
			this.emit('members');
		}, 1200);
		setTimeout(
			() => {
				const m = this._current?.members.find((x) => x.id === id);
				if (!m) return;
				m.ready = true;
				this.emit('members');
			},
			3000 + Math.random() * 4000
		);
	}

	//NetSource================================================================

	self(): SelfInfo | null {
		return this._self;
	}

	caps(): SourceCaps {
		// The dev server is a relay pretending to be a mesh, and the fake source pretends the
		// same thing — so the "⟲ via relay" marker is exercised from day one instead of
		// appearing for the first time when a real number looks wrong.
		return { listRooms: true, createRoom: true, invite: true, kick: true, transferHost: true, topology: 'relay' };
	}

	async listRooms(): Promise<RoomRow[]> {
		await wait(120); // a fetch is never instant; the screen must survive the gap
		if (this._scenario === 'error') throw new NetError(t2('Could not reach the server.'), 'unreachable');
		if (this._scenario === 'empty') return [];
		if (this._scenario === 'single') return [clone(this._rooms[0])];
		return this._rooms.map(clone);
	}

	async roomDetail(id: string): Promise<{ room: RoomRow; members: MemberRow[] }> {
		await wait(80);
		const room = this._rooms.find((r) => r.id === id);
		if (!room) throw new NetError(t2('That room is gone.'), 'gone');
		// No ping on these members: this is the pre-join detail pane, and nobody is connected to
		// anyone here yet — there is nothing to have measured a round trip with.
		return { room: clone(room), members: this.membersFor(room, { ping: false }) };
	}

	/**
	 * The *local* half of §8.2: enough to grey out [Join] and say why, never enough to be
	 * trusted. The host re-checks all of it after the join and kicks if it does not hold — a
	 * check that runs on the joiner's own machine is a courtesy, not a gate.
	 */
	canJoin(room: RoomRow): JoinCheck {
		if (room.state === 'playing' && room.data.allowMidgameJoin !== 'true') return { ok: false, reason: 'playing' };
		if (room.members >= room.maxMembers) return { ok: false, reason: 'full' };
		if (room.lock === 'friend' || room.lock === 'pw+friend') return { ok: false, reason: 'needFriend' };
		if (room.lock === 'pw') return { ok: false, reason: 'needPassword' };
		return { ok: true };
	}

	async createRoom(opts: CreateOpts): Promise<string> {
		await wait(200);
		const id = `room-mine-${Date.now().toString(36)}`;
		const room: RoomRow = {
			id,
			name: opts.name,
			hostName: this._self.name,
			mode: opts.mode,
			level: opts.level,
			members: 1,
			maxMembers: opts.maxMembers,
			region: opts.region || guessRegion(),
			lock: opts.password ? 'pw' : 'none',
			state: 'lobby',
			joinable: true,
			createdAt: Date.now(),
			data: { allowMidgameJoin: opts.allowMidgameJoin ? 'true' : 'false' },
		};
		this._rooms.unshift(room);
		this._current = { room, members: [self(this._self, true)] };
		this.emit('rooms');
		this.emit('members');
		return id;
	}

	async joinRoom(id: string, password?: string): Promise<void> {
		await wait(250);
		const room = this._rooms.find((r) => r.id === id);
		if (!room) throw new NetError(t2('That room is gone.'), 'gone');
		if (room.members >= room.maxMembers) throw new NetError(t2('That room is full.'), 'full');
		if (room.state === 'playing' && room.data.allowMidgameJoin !== 'true')
			throw new NetError(t2('That match has already started.'), 'playing');
		// 'hunter2' is the fake password for every locked room; the create panel writes a real
		// one but the fake source has nowhere to keep it, and M3 replaces this whole branch.
		if ((room.lock === 'pw' || room.lock === 'pw+friend') && password !== 'hunter2') {
			throw new NetError(t2('Wrong password.'), 'wrongPassword');
		}
		room.members += 1;
		// Now we really are connected to these people, so — unlike roomDetail()'s preview —
		// they get a ping.
		this._current = {
			room,
			members: [...this.membersFor(room, { excludeSelfSlot: true }), self(this._self, false)],
		};
		room.members = this._current.members.length;
		this.emit('members');
		this.emit('rooms');
	}

	async leaveRoom(): Promise<void> {
		if (!this._current) return;
		const room = this._current.room;
		room.members = Math.max(0, room.members - 1);
		// Our own room dies with us — §12.2's room TTL, in its simplest possible form.
		if (room.hostName === this._self.name) this._rooms = this._rooms.filter((r) => r.id !== room.id);
		this._current = null;
		this.emit('members');
		this.emit('rooms');
	}

	/** The fixtures' room dies with its host either way — see {@link leaveRoom}. */
	async closeRoom(): Promise<void> {
		await this.leaveRoom();
	}

	async kick(id: string): Promise<void> {
		await wait(200);
		if (!this._current) return;
		const room = this._current.room;
		this._current = { room, members: this._current.members.filter((m) => m.id !== id) };
		room.members = this._current.members.length;
		this.emit('members');
	}

	/** The fixture's whole job is to exercise the UI, so handing over really moves the crown. */
	async transferHost(id: string): Promise<void> {
		await wait(200);
		if (!this._current) return;
		const members = this._current.members.map((m) => ({ ...m, isHost: m.id === id }));
		this._current = { room: this._current.room, members };
		this.emit('members');
	}

	async invite(): Promise<string | null> {
		return this._current?.room.id ?? null;
	}

	currentRoom(): { room: RoomRow; members: MemberRow[] } | null {
		return this._current;
	}

	async setReady(v: boolean): Promise<void> {
		const me = this._current?.members.find((m) => m.isSelf);
		if (!me) return;
		me.ready = v;
		this.emit('members');
	}

	/**
	 * Not wired to anything a fake-data UI test exercises today (see this file's header — those
	 * tests are about the room *list*, not what a real char-select screen would layer on top).
	 * Implemented for real rather than left a no-op anyway: a stub that silently drops writes
	 * would make `data` lie about what was just set, which is worse than not having the method.
	 */
	async setSelfData(patch: Record<string, string | null>): Promise<void> {
		const me = this._current?.members.find((m) => m.isSelf);
		if (!me) return;
		me.data = applyPatch(me.data, patch);
		this.emit('members');
	}

	async setRoomData(patch: Record<string, string | null>): Promise<void> {
		if (!this._current) return;
		this._current.room.data = applyPatch(this._current.room.data, patch);
		this.emit('room');
	}

	async begin(): Promise<void> {
		// Stands in for the three-phase SyncBarrier('lockRoster'): propose, wait for every ack,
		// commit. The delay is the point — the [Start] button must be unpressable while it runs,
		// and the waiting room has to have somewhere to say so.
		await wait(600);
		// Matches LobbySource.begin()'s real, observable effect (see its own comment for what
		// this is *not*): the room locks and shows as `playing` to anyone still browsing the list.
		if (this._current) {
			this._current.room.state = 'playing';
			this._current.room.joinable = this._current.room.data.allowMidgameJoin === 'true';
			this.emit('room');
			this.emit('rooms');
		}
	}

	/** The undo of {@link begin}, with the same observable effect as `LobbySource.reopen`. */
	async reopen(): Promise<void> {
		if (!this._current) return;
		this._current.room.state = 'lobby';
		this._current.room.joinable = true;
		for (const k of ['phase', 'countdownStart', 'hoverIdx', 'cpus'])
			delete (this._current.room.data as Record<string, string>)[k];
		this.emit('room');
		this.emit('rooms');
	}

	/** A fixture has no wire. A match cannot be played against `FakeNetSource`, and never could. */
	link(): null {
		return null;
	}

	//events===================================================================

	on(ev: NetEvent, cb: () => void): () => void {
		let set = this._listeners.get(ev);
		if (!set) {
			set = new Set();
			this._listeners.set(ev, set);
		}
		set.add(cb);
		return () => set!.delete(cb);
	}

	private emit(ev: NetEvent): void {
		for (const cb of this._listeners.get(ev) ?? []) cb();
	}

	dispose(): void {
		for (const t of this._timers) clearInterval(t);
		this._timers = [];
		this._listeners.clear();
		this._current = null;
	}

	//helpers==================================================================

	/** A plausible member list for a room. Seeded off the room id, so it is the same every time. */
	private membersFor(room: RoomRow, opts: { excludeSelfSlot?: boolean; ping?: boolean } = {}): MemberRow[] {
		const { excludeSelfSlot = false, ping = true } = opts;
		const r = rng(hash(room.id));
		const count = Math.max(1, room.members - (excludeSelfSlot ? 1 : 0));
		const out: MemberRow[] = [];
		for (let i = 0; i < count; i++) {
			out.push({
				id: `${room.id}-m${i}`,
				name: i === 0 ? room.hostName : HOSTS[Math.floor(r() * HOSTS.length)],
				isHost: i === 0,
				ready: r() < 0.6,
				pingMs: ping ? 20 + Math.floor(r() * 200) : undefined,
				// One member in a handful of rooms is on a bad line, so the amber/red states are
				// reachable without unplugging anything.
				link: r() < 0.12 ? 'unstable' : 'connected',
				isSelf: false,
				data: {},
			});
		}
		return out;
	}
}

const wait = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
const clone = <T>(v: T): T => ({ ...v });

function self(info: SelfInfo, isHost: boolean): MemberRow {
	return { id: info.id, name: info.name, isHost, ready: isHost, link: 'connected', isSelf: true, data: {} };
}

/** `Record<string, string | null>` merge — `null` deletes the key, same convention `INetLobby`
 *  uses. A fresh object every time: `MemberRow.data`/`RoomRow.data` are handed out as `Readonly`,
 *  so nothing downstream may be holding the old one and expecting it to change under them. */
function applyPatch(
	data: Readonly<Record<string, string>>,
	patch: Record<string, string | null>
): Record<string, string> {
	const next = { ...data };
	for (const [k, v] of Object.entries(patch)) {
		if (v === null) delete next[k];
		else next[k] = v;
	}
	return next;
}

/** Stable string → int, so a room's member list is the same every time it is opened. */
function hash(s: string): number {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}
