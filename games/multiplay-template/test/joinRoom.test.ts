// The one join path, shared by the room list, the address form and a directory listing.
//
// Worth its own file because the interesting behaviour is not "it joins" — it is what happens
// around a password: cancelling is not a failure, a wrong one is retried rather than punished,
// and everything that is *not* a password question is a flat no.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { joinRoom, onlyRoom } from '../src/screens/joinRoom';
import { NetError, type JoinCheck, type NetSource, type RoomRow } from '../src/net/viewModel';
import { setNetSourceForTest } from '../src/net/transport';
import { nav } from '../src/app';
import '../src/components';
import '../src/screens/ConnectPanel';

const settle = () => new Promise((r) => setTimeout(r, 300));

function room(over: Partial<RoomRow> = {}): RoomRow {
	return {
		id: 'r1',
		name: 'a room',
		hostName: 'peter',
		mode: 'classic',
		level: 'neon',
		members: 1,
		maxMembers: 4,
		region: 'hk',
		lock: 'none',
		state: 'lobby',
		joinable: true,
		private: false,
		createdAt: 0,
		data: {},
		...over,
	};
}

/** Just enough `NetSource` for this one function — everything else it never touches. */
function source(opts: { check: JoinCheck; join: (id: string, pw?: string) => Promise<void> }): NetSource {
	return {
		canJoin: () => opts.check,
		joinRoom: (id: string, pw?: string) => opts.join(id, pw),
	} as unknown as NetSource;
}

/** Type into whatever `TextPrompt` put on screen and press its confirm. */
async function answerPrompt(text: string | null) {
	await settle();
	const prompt = document.querySelector('app-textprompt') as (HTMLElement & { value: string }) | null;
	expect(prompt, 'expected a password prompt on screen').not.toBeNull();
	const input = prompt!.querySelector('input') as HTMLInputElement;
	if (text === null) {
		input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	} else {
		input.value = text;
		input.dispatchEvent(new Event('input', { bubbles: true }));
		input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
	}
	await settle();
}

beforeAll(() => {
	UIMaster._resetForTest();
	const div = document.createElement('div');
	document.body.appendChild(div);
	UIMaster.create(div as HTMLDivElement);
});

beforeEach(() => vi.clearAllMocks());

afterEach(async () => {
	await UIMaster.instance.closeAllPanel();
});

describe('joinRoom', () => {
	it('joins an open room with no prompt at all', async () => {
		const join = vi.fn(async () => {});
		const ok = await joinRoom(source({ check: { ok: true }, join }), room());

		expect(ok).toBe(true);
		expect(join).toHaveBeenCalledWith('r1', undefined);
		expect(document.querySelector('app-textprompt')).toBeNull();
	});

	it('asks for a password, and passes what was typed straight to the source', async () => {
		const join = vi.fn(async () => {});
		const promise = joinRoom(source({ check: { ok: false, reason: 'needPassword' }, join }), room({ lock: 'pw' }));
		await answerPrompt('hunter2');

		expect(await promise).toBe(true);
		expect(join).toHaveBeenCalledWith('r1', 'hunter2');
	});

	it('treats a cancelled prompt as changing your mind, not as a failure', async () => {
		// Nothing on screen afterwards: an error dialog here would be the game telling a player off
		// for pressing Back.
		const join = vi.fn(async () => {});
		const promise = joinRoom(source({ check: { ok: false, reason: 'needPassword' }, join }), room({ lock: 'pw' }));
		await answerPrompt(null);

		expect(await promise).toBe(false);
		expect(join).not.toHaveBeenCalled();
		expect(document.querySelector('app-alert')).toBeNull();
	});

	it('re-asks after a wrong password instead of throwing the player back to the list', async () => {
		// Getting a password wrong is the expected outcome of typing one.
		const join = vi.fn(async (_id: string, pw?: string) => {
			if (pw !== 'right') throw new NetError('Wrong password.', 'wrongPassword');
		});
		const promise = joinRoom(source({ check: { ok: false, reason: 'needPassword' }, join }), room({ lock: 'pw' }));
		await answerPrompt('wrong');
		await answerPrompt('right');

		expect(await promise).toBe(true);
		expect(join).toHaveBeenCalledTimes(2);
	});

	it('gives up after three wrong passwords', async () => {
		const join = vi.fn(async () => {
			throw new NetError('Wrong password.', 'wrongPassword');
		});
		const promise = joinRoom(source({ check: { ok: false, reason: 'needPassword' }, join }), room({ lock: 'pw' }));
		await answerPrompt('a');
		await answerPrompt('b');
		await answerPrompt('c');

		expect(await promise).toBe(false);
		expect(join).toHaveBeenCalledTimes(3);
	});

	it('does not re-prompt when the failure was not the password', async () => {
		// The room filled up while we were typing. Asking for the password again would be asking
		// the player to solve the wrong problem.
		const join = vi.fn(async () => {
			throw new NetError('This room is full.', 'room_full');
		});
		const promise = joinRoom(source({ check: { ok: false, reason: 'needPassword' }, join }), room({ lock: 'pw' }));
		await answerPrompt('hunter2');
		await settle();

		expect(await promise).toBe(false);
		expect(join).toHaveBeenCalledTimes(1);
	});

	it('says no, once, to a room that is not a password question', async () => {
		const join = vi.fn(async () => {});
		const ok = await joinRoom(source({ check: { ok: false, reason: 'full' }, join }), room({ members: 4 }));

		expect(ok).toBe(false);
		expect(join).not.toHaveBeenCalled();
		expect(document.querySelector('app-textprompt')).toBeNull();
	});
});

describe('onlyRoom', () => {
	it('is the single-room case and nothing else', async () => {
		// One room means "this machine is hosting a match and you are meant to be in it". None and
		// several are both ordinary servers, and both get the room list.
		expect(onlyRoom([room()])?.id).toBe('r1');
		expect(onlyRoom([])).toBeNull();
		expect(onlyRoom([room({ id: 'a' }), room({ id: 'b' })])).toBeNull();
	});
});

describe('where connecting lands', () => {
	const enter = async (transport: string): Promise<string[]> => {
		const went: string[] = [];
		vi.spyOn(nav, 'toRoomList').mockImplementation(() => void went.push('list'));
		vi.spyOn(nav, 'toWaitingRoom').mockImplementation(() => void went.push('room'));
		setNetSourceForTest({
			listRooms: async () => [room()],
			canJoin: () => ({ ok: true }),
			joinRoom: async () => {},
			disconnect: () => {},
		} as unknown as NetSource);
		const panel = Object.assign(document.createElement('app-connect-panel'), { transport });
		await (panel as unknown as { enter(): Promise<void> }).enter();
		setNetSourceForTest(null as unknown as NetSource);
		return went;
	};

	it('walks into the one room of a host’s own address, never into the only stranger online', async () => {
		expect(await enter('join')).toEqual(['room']);
		expect(await enter('online')).toEqual(['list']);
	});
});
