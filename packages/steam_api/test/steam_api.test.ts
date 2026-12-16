// The renderer half's contract: outside a steam shell everything answers "unavailable"
// without throwing, the snapshot is fetched exactly once per session, and the ownership
// gate only ever fires on a *definite* no.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
	cloudWrite,
	isOwnershipBlocked,
	isSteamAvailable,
	loadSteam,
	logSteamSnapshot,
	onSteamSnapshot,
	resetSteamSession,
	steamInfo,
	steamSnapshot,
	unlockAchievement,
	emptySnapshot,
	type SteamBridge,
	type SteamInfo,
	type SteamOwnership,
	type SteamSnapshot,
} from '../src/index';
import { pickAvatarUrl } from '../src/avatar';

type TestWindow = Window & { __STEAM__?: SteamInfo; __STEAM_API__?: Partial<SteamBridge> };
const w = () => window as TestWindow;

/** A snapshot as the main process would return it. */
function snap(patch: Partial<SteamSnapshot> = {}): SteamSnapshot {
	const base = emptySnapshot(480);
	return {
		...base,
		available: true,
		error: undefined,
		player: { name: 'Gaben', steamId: '76561197960287930', level: 42, country: 'US' },
		ownership: ownership(),
		...patch,
	};
}

function ownership(patch: Partial<SteamOwnership> = {}): SteamOwnership {
	return {
		owned: true,
		installed: true,
		devAppId: false,
		freeWeekend: false,
		ownerSteamId: '76561197960287930',
		buildId: 1,
		betaName: '',
		installDir: '/games/my-game',
		gameLanguage: 'english',
		availableLanguages: ['english'],
		uiLanguage: 'english',
		vacBanned: false,
		lowViolence: false,
		onSteamDeck: false,
		...patch,
	};
}

beforeEach(() => {
	resetSteamSession();
});

afterEach(() => {
	delete w().__STEAM__;
	delete w().__STEAM_API__;
	resetSteamSession();
	vi.restoreAllMocks();
});

describe('steam_api without a steam shell', () => {
	it('reports unavailable rather than throwing', async () => {
		expect(steamInfo()).toEqual({ available: false });
		expect(isSteamAvailable()).toBe(false);
		const s = await loadSteam({ achievements: ['ACH'] });
		expect(s.available).toBe(false);
		expect(s.error).toBe('no steam shell');
		expect(s.achievements).toEqual({ total: 0, unlocked: 0, items: [] });
	});

	it('resolves the write half as "did nothing" instead of pretending', async () => {
		await expect(unlockAchievement('ACH')).resolves.toBe(false);
		await expect(cloudWrite('save.json', '{}')).resolves.toBe(false);
	});

	it('never blocks a launch it cannot judge', () => {
		expect(isOwnershipBlocked(undefined)).toBe(false);
		expect(isOwnershipBlocked(emptySnapshot(480, 'no steam shell'))).toBe(false);
	});
});

describe('steam_api with a steam shell', () => {
	it('queries once per session and shares the answer', async () => {
		w().__STEAM__ = { available: true, appId: 480, playerName: 'Gaben' };
		const query = vi.fn(async () => snap());
		w().__STEAM_API__ = { query };

		expect(isSteamAvailable()).toBe(true);
		const [a, b] = await Promise.all([loadSteam({}), loadSteam({})]);
		const c = await loadSteam({});

		expect(query).toHaveBeenCalledTimes(1);
		expect(a).toBe(b);
		expect(c).toBe(a);
		expect(steamSnapshot()?.player?.name).toBe('Gaben');
	});

	it('notifies subscribers when the snapshot lands, and late subscribers immediately', async () => {
		w().__STEAM__ = { available: true, appId: 480, playerName: 'Gaben' };
		w().__STEAM_API__ = {
			query: async () =>
				snap({
					player: {
						name: 'Gaben',
						steamId: '1',
						level: 0,
						country: '',
						avatarUrl: 'data:image/png;base64,AA',
					},
				}),
		};

		const early = vi.fn();
		onSteamSnapshot(early);
		expect(early).not.toHaveBeenCalled();

		await loadSteam({});
		expect(early).toHaveBeenCalledTimes(1);
		expect(early.mock.calls[0][0].player.avatarUrl).toBe('data:image/png;base64,AA');

		const late = vi.fn();
		onSteamSnapshot(late);
		expect(late).toHaveBeenCalledTimes(1);
	});

	it('survives a failed query', async () => {
		w().__STEAM__ = { available: true, appId: 480, playerName: 'Gaben' };
		w().__STEAM_API__ = { query: () => Promise.reject(new Error('ipc gone')) };
		const s = await loadSteam({});
		expect(s.available).toBe(false);
		expect(s.error).toContain('ipc gone');
		expect(isOwnershipBlocked(s)).toBe(false);
	});
});

describe('the ownership gate', () => {
	it('passes an owner, a family-shared copy and a free weekend', () => {
		expect(isOwnershipBlocked(snap())).toBe(false);
		expect(isOwnershipBlocked(snap({ ownership: ownership({ ownerSteamId: '999' }) }))).toBe(false);
		expect(isOwnershipBlocked(snap({ ownership: ownership({ freeWeekend: true }) }))).toBe(false);
	});

	it('blocks a player who does not own the app', () => {
		expect(isOwnershipBlocked(snap({ ownership: ownership({ owned: false }) }))).toBe(true);
	});

	it('never blocks on a Valve dev appid — nobody buys SpaceWar', () => {
		expect(isOwnershipBlocked(snap({ ownership: ownership({ owned: false, devAppId: true }) }))).toBe(false);
	});
});

describe('logSteamSnapshot', () => {
	it('prints a group for a live snapshot and one line otherwise', () => {
		const group = vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {});
		const line = vi.spyOn(console, 'log').mockImplementation(() => {});
		vi.spyOn(console, 'groupEnd').mockImplementation(() => {});

		logSteamSnapshot(
			snap({
				cloud: {
					accountEnabled: true,
					appEnabled: true,
					files: [{ name: 'save.json', size: 12 }],
					save: { name: 'save.json', exists: true, size: 12, content: '{"wins":3}' },
				},
			})
		);
		expect(group).toHaveBeenCalledTimes(1);

		line.mockClear();
		logSteamSnapshot(emptySnapshot(0, 'no steam shell'));
		expect(line).toHaveBeenCalledTimes(1);
		expect(String(line.mock.calls[0][0])).toContain('unavailable');
	});
});

describe('avatar url parsing', () => {
	it('prefers the largest picture', () => {
		const xml = `<profile><avatarIcon><![CDATA[https://x/1.jpg]]></avatarIcon>
			<avatarMedium><![CDATA[https://x/2.jpg]]></avatarMedium>
			<avatarFull><![CDATA[https://x/3.jpg]]></avatarFull></profile>`;
		expect(pickAvatarUrl(xml)).toBe('https://x/3.jpg');
	});

	it('reads a document without CDATA, and falls back down the sizes', () => {
		expect(pickAvatarUrl('<avatarMedium>https://x/2.jpg</avatarMedium>')).toBe('https://x/2.jpg');
	});

	it('returns nothing for a private profile / error document', () => {
		expect(
			pickAvatarUrl('<response><error>The specified profile could not be found.</error></response>')
		).toBeUndefined();
		expect(pickAvatarUrl('<avatarFull><![CDATA[javascript:alert(1)]]></avatarFull>')).toBeUndefined();
	});
});
