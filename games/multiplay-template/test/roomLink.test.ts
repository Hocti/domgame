// Sharing a room on the server, coming into one by what was shared, and what the create form asks.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { P2pLobby, type RendezvousHosting } from '@domgame-netkit/netlobby';
import { overridePlatform } from 'platform_env';
import { initGameI18n, changeLanguage } from '../src/i18n';
import { initInput } from '../src/input';
import { LobbySource } from '../src/net/lobbySource';
import { disconnect, netSource, setNetSourceForTest } from '../src/net/transport';
import { NetError, type CreateOpts, type NetSource } from '../src/net/viewModel';
import { TextPrompt } from '../src/components/TextPrompt';
import { enterRoom } from '../src/screens/joinRoom';
import '../src/components';
import '../src/screens';

vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return { ...actual, nav: { ...actual.nav, toWaitingRoom: vi.fn() } };
});

const settle = () => new Promise((r) => setTimeout(r, 120));
const ID = 'abcdefgh23';
const hosting: RendezvousHosting = {
	id: ID,
	update() {},
	close: async () => {},
	release: () => ({ id: ID, secret: '' }),
};

const ROOM: CreateOpts = {
	name: 'den',
	maxMembers: 4,
	visibility: 'public',
	password: '',
	mode: 'classic',
	level: 'neon',
	region: 'hk',
};

async function online(): Promise<LobbySource> {
	const lobby = new P2pLobby({
		name: 'ann',
		rendezvous: {
			list: async () => [],
			host: async () => hosting,
			adopt: () => hosting,
			join: () => Promise.reject(new Error('nobody to join')),
		},
		factory: () => {
			throw new Error('no peer connection in this test');
		},
	});
	await lobby.init();
	const src = new LobbySource(lobby);
	setNetSourceForTest(src);
	return src;
}

async function host(opts: Partial<CreateOpts> = {}): Promise<HTMLElement> {
	await (await online()).createRoom({ ...ROOM, ...opts });
	const el = document.createElement('app-waitingroom');
	await UIMaster.instance.showMain(el as never);
	await settle();
	return el;
}

const writeText = vi.fn(async (_text: string) => {});

beforeAll(() => {
	localStorage.clear();
	initGameI18n();
	changeLanguage('en');
	initInput();
	UIMaster._resetForTest();
	UIMaster.create(document.body.appendChild(document.createElement('div')));
});

beforeEach(() => {
	writeText.mockClear();
	vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
});

afterEach(async () => {
	overridePlatform({ target: undefined });
	vi.restoreAllMocks();
	await UIMaster.instance.closeAllPanel();
	await UIMaster.instance.showMain(undefined);
	disconnect();
});

describe('the invite button of a room on the server', () => {
	const press = async (room: HTMLElement): Promise<string> => {
		const button = room.querySelector('app-btn[name=invite]')!;
		const label = button.textContent!.replace('▶', '').trim();
		button.dispatchEvent(new Event('callback'));
		await settle();
		expect(button.textContent).toContain('Copied');
		expect(document.querySelector('cp-host-invite')).toBeNull();
		return label;
	};

	it('copies a link to the room on the web', async () => {
		const room = await host();
		expect(await press(room)).toBe('Copy invite link');
		expect(writeText).toHaveBeenCalledWith(expect.stringMatching(`#room=${ID}$`));
		expect(room.textContent).not.toContain('Private room');
	});

	it('copies the code alone in an Electron build', async () => {
		overridePlatform({ target: 'electron' });
		expect(await press(await host())).toBe('Copy invite code');
		expect(writeText).toHaveBeenCalledWith(ID);
	});

	it('is joined by the text itself when the room is private', async () => {
		const room = await host({ visibility: 'private' });
		expect(room.textContent).toMatch(new RegExp(`Private room\\s+http\\S+#room=${ID}`));
	});
});

describe('coming in by a code or a link', () => {
	const source = (joinRoom: NetSource['joinRoom']): NetSource => ({ joinRoom }) as unknown as NetSource;

	it('asks for the password once the server says that there is one', async () => {
		const ask = vi.spyOn(TextPrompt, 'ask').mockResolvedValueOnce('sesame');
		const join = vi
			.fn()
			.mockRejectedValueOnce(new NetError('no', 'wrongPassword'))
			.mockResolvedValueOnce(undefined);
		await enterRoom(source(join), ID);
		expect(join.mock.calls).toEqual([
			[ID, undefined],
			[ID, 'sesame'],
		]);
		expect(ask.mock.calls[0]![0].heading).toBe('This room has a password:');
	});

	it('is called off by leaving the password prompt, and stopped by the server’s own limit', async () => {
		vi.spyOn(TextPrompt, 'ask').mockResolvedValueOnce(null).mockResolvedValueOnce('a');
		const needs = vi.fn().mockRejectedValue(new NetError('no', 'wrongPassword'));
		await expect(enterRoom(source(needs), ID)).rejects.toMatchObject({ code: 'cancelled' });
		const limit = new NetError('wait', 'too_many_tries');
		const stopped = vi.fn().mockRejectedValue(limit);
		await expect(enterRoom(source(stopped), ID, { locked: true })).rejects.toBe(limit);
		expect(stopped).toHaveBeenCalledTimes(1);
	});
});

describe('the create form on the room list server', () => {
	const open = async (): Promise<HTMLElement> => {
		const panel = document.createElement('app-createroom-panel');
		await UIMaster.instance.showPanel(panel as never);
		await settle();
		return panel;
	};
	const choose = async (panel: HTMLElement, what: string): Promise<void> => {
		const radio = panel.querySelector('app-radio[name=visibility]') as HTMLElement & { value: string };
		radio.value = what;
		radio.dispatchEvent(new Event('callback'));
		await settle();
	};

	it('offers public and private, and a password for a public room only', async () => {
		await online();
		const panel = await open();
		expect(panel.querySelector('app-radio[name=visibility]')!.getAttribute('options')).toBe('Public,Private');
		expect(panel.querySelector('app-check[name=usePw]')).not.toBeNull();
		await choose(panel, 'Private');
		expect(panel.querySelector('app-check[name=usePw]')).toBeNull();
		expect(panel.textContent).toContain('Only players you give the link to can come in.');
	});

	it('opens the private room that was asked for', async () => {
		await online();
		const panel = await open();
		await choose(panel, 'Private');
		(panel.querySelector('app-btn[name=create]') as unknown as { doPress(): void }).doPress();
		await settle();
		expect(netSource()!.currentRoom()!.room.private).toBe(true);
	});
});
