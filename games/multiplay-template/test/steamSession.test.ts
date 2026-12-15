// The startup Steam check, as the game wires it: ask once from `runStartup`, print the answer,
// and refuse to run for an account that does not own the app — with the dev-appid escape hatch,
// because nobody buys SpaceWar (480) and every dev run would otherwise close itself.
//
// The judgement itself is steam_api's (and tested there); what is pinned here is this game's
// reaction to it: one alert, then quitApp(). The query and the gate are separate calls because
// only the gate needs a UI to put its alert in.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { emptySnapshot, resetSteamSession, type SteamBridge, type SteamInfo, type SteamSnapshot } from 'steam_api';

const quitApp = vi.fn();
vi.mock('platform_env', async (importOriginal) => ({
	...(await importOriginal<typeof import('platform_env')>()),
	quitApp: () => quitApp(),
}));

// Imported after the mock so the module under test picks it up.
const { loadSteamSnapshot, enforceSteamOwnership, steamCloudSave, steamData, STEAM_MANIFEST } =
	await import('../src/steam');
await import('../src/components'); // app-alert (the app's AlertPanel skin) + friends

const tick = () => new Promise((r) => setTimeout(r, 0));

type TestWindow = Window & { __STEAM__?: SteamInfo; __STEAM_API__?: Partial<SteamBridge> };
const w = () => window as TestWindow;

function serveSnapshot(patch: Partial<SteamSnapshot>): void {
	w().__STEAM__ = { available: true, appId: 480, playerName: 'Gaben' };
	w().__STEAM_API__ = {
		query: async (manifest) => {
			seenManifest = manifest;
			return {
				...emptySnapshot(480),
				available: true,
				error: undefined,
				player: { name: 'Gaben', steamId: '1', level: 1, country: 'US' },
				...patch,
			};
		},
	};
}

let seenManifest: unknown;

const ownership = (owned: boolean, devAppId: boolean) => ({
	owned,
	installed: true,
	devAppId,
	freeWeekend: false,
	ownerSteamId: '1',
	buildId: 1,
	betaName: '',
	installDir: '',
	gameLanguage: 'english',
	availableLanguages: ['english'],
	uiLanguage: 'english',
	vacBanned: false,
	lowViolence: false,
	onSteamDeck: false,
});

/** The visible alert, if one was raised. */
const alertEl = () => document.querySelector('app-alert');

beforeEach(() => {
	quitApp.mockClear();
	seenManifest = undefined;
	resetSteamSession();
	document.body.innerHTML = '<div id="ui"></div>';
	UIMaster._resetForTest(); // the alert needs a live UIMaster, one per test
	UIMaster.create(document.getElementById('ui') as HTMLDivElement);
	vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {});
	vi.spyOn(console, 'groupEnd').mockImplementation(() => {});
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	delete w().__STEAM__;
	delete w().__STEAM_API__;
	resetSteamSession();
	document.body.innerHTML = '';
	vi.restoreAllMocks();
});

/** What `runStartup()` does with the two of them, in the order it does it. */
async function startupSteam(): Promise<void> {
	await enforceSteamOwnership(await loadSteamSnapshot());
}

describe('steam startup', () => {
	it('does nothing at all outside the steam shell', async () => {
		await startupSteam();
		expect(alertEl()).toBeNull();
		expect(quitApp).not.toHaveBeenCalled();
		expect(steamData()?.available).toBe(false);
	});

	// What the startup report is *for*: every catalogue Steam can answer about is on the
	// snapshot before the game exists, even when — as here, and on a real unconfigured app —
	// every one of them is empty.
	it('carries the DLC, achievement and workshop catalogues, empty or not', async () => {
		serveSnapshot({ ownership: ownership(true, false) });
		const s = await loadSteamSnapshot();

		expect(s.dlc).toEqual([]);
		expect(s.achievements).toEqual({ total: 0, unlocked: 0, items: [] });
		expect(s.workshop.subscribed).toEqual([]);
		expect(s.workshop.subscribedCount).toBe(0);
		expect(STEAM_MANIFEST.workshopCatalog).toBe(true); // the catalog count was asked for
	});

	it("sends this game's manifest and keeps the snapshot, including the cloud save", async () => {
		serveSnapshot({
			ownership: ownership(true, false),
			cloud: {
				accountEnabled: true,
				appEnabled: true,
				files: [{ name: STEAM_MANIFEST.cloudSaveFile!, size: 10 }],
				save: { name: STEAM_MANIFEST.cloudSaveFile!, exists: true, size: 10, content: '{"wins":3}' },
			},
		});
		await startupSteam();

		expect(seenManifest).toBe(STEAM_MANIFEST);
		expect(steamCloudSave()).toBe('{"wins":3}');
		expect(alertEl()).toBeNull();
		expect(quitApp).not.toHaveBeenCalled();
	});

	it('alerts and closes the game when the account does not own the app', async () => {
		serveSnapshot({ appId: 1234560, ownership: ownership(false, false) });
		const done = startupSteam();
		await tick();

		const panel = alertEl();
		expect(panel).not.toBeNull();
		expect(panel?.textContent).toContain('not on your Steam account');
		expect(quitApp).not.toHaveBeenCalled(); // waits for the player to acknowledge

		(panel?.querySelector('app-btn') as HTMLElement).click();
		await done;
		expect(quitApp).toHaveBeenCalledTimes(1);
	});

	it('lets a dev run on appid 480 through even though nobody owns SpaceWar', async () => {
		serveSnapshot({ ownership: ownership(false, true) });
		await startupSteam();
		expect(alertEl()).toBeNull();
		expect(quitApp).not.toHaveBeenCalled();
	});
});
