// The Steam badge must be invisible everywhere except the steam shell with a live Steam
// client. That is the whole contract: web/pwa/plain-electron builds show nothing, and the
// game learns the answer from `steam_api` rather than from the Steam SDK.
//
// Its picture is the second half: the name is known synchronously, the player's profile
// picture only arrives with the async startup snapshot, so the badge shows the Steam logo
// until (and unless) one turns up.
import { describe, it, expect, afterEach } from 'vitest';
import {
	emptySnapshot,
	loadSteam,
	resetSteamSession,
	type SteamBridge,
	type SteamInfo,
	type SteamSnapshot,
} from 'steam_api';
import { SteamUser } from '../src/components/SteamUser';

const flush = () => new Promise((r) => setTimeout(r, 0));

type TestWindow = Window & { __STEAM__?: SteamInfo; __STEAM_API__?: Partial<SteamBridge> };
const w = () => window as TestWindow;

/** Stand in for the steam preload's contextBridge exposure. */
function setSteam(info: SteamInfo | undefined): void {
	w().__STEAM__ = info;
}

/** Stand in for the main process answering the startup query. */
function setBridge(avatarUrl?: string): void {
	const s: SteamSnapshot = {
		...emptySnapshot(480),
		available: true,
		error: undefined,
		player: { name: 'Gaben', steamId: '76561197960287930', level: 1, country: 'US', avatarUrl },
	};
	w().__STEAM_API__ = { query: async () => s };
}

async function mount(): Promise<HTMLElement> {
	const el = document.createElement(SteamUser.tag);
	document.body.appendChild(el);
	await flush();
	return el;
}

describe('steam user badge', () => {
	afterEach(() => {
		setSteam(undefined);
		delete w().__STEAM_API__;
		resetSteamSession();
		document.body.innerHTML = '';
	});

	it('renders nothing without a steam shell', async () => {
		const el = await mount();
		expect(el.textContent?.trim()).toBe('');
		expect(el.querySelector('svg')).toBeNull();
	});

	it('renders nothing when the steam shell could not reach the Steam client', async () => {
		setSteam({ available: false, appId: 480 });
		const el = await mount();
		expect(el.textContent?.trim()).toBe('');
	});

	it('shows the player name and the Steam logo before the snapshot lands', async () => {
		setSteam({ available: true, appId: 480, playerName: 'Gaben', steamId: '76561197960287930' });
		const el = await mount();
		expect(el.textContent).toContain('Gaben');
		expect(el.querySelector('svg')).not.toBeNull();
		expect(el.querySelector('img')).toBeNull();
	});

	it('swaps the logo for the profile picture when the snapshot brings one', async () => {
		setSteam({ available: true, appId: 480, playerName: 'Gaben', steamId: '76561197960287930' });
		setBridge('data:image/jpeg;base64,AAAA');
		const el = await mount();

		await loadSteam({}); // what loadSteamSnapshot() does at game start
		await flush();

		const img = el.querySelector('img');
		expect(img?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
		expect(el.querySelector('svg')).toBeNull();
		expect(el.textContent).toContain('Gaben');
	});

	it('keeps the logo when Steam has no picture for the player', async () => {
		setSteam({ available: true, appId: 480, playerName: 'Gaben', steamId: '76561197960287930' });
		setBridge(undefined); // private profile / offline / fetch failed
		const el = await mount();

		await loadSteam({});
		await flush();

		expect(el.querySelector('img')).toBeNull();
		expect(el.querySelector('svg')).not.toBeNull();
	});
});
