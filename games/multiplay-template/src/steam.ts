// Game-side Steam glue. Everything Steam *does* lives in the `steam_api` package (and,
// under it, the electron main process); this file holds only the two things that are this
// game's business:
//
//   1. the manifest — what this game has on Steam (DLC ids, achievement API names, stat names,
//      the cloud save file). The SDK can only answer about names it is given, so they have
//      to come from the game.
//   2. the startup check — ask once, print the answer, and refuse to run for someone who
//      does not own the game.
//
// Nothing else in the game imports steam_api directly except the SteamUser badge, which
// wants the player's avatar.
import { AlertPanel, html } from 'domgameui';
import { quitApp } from 'platform_env';
import { loadSteam, logSteamSnapshot, isOwnershipBlocked, type SteamManifest, type SteamSnapshot } from 'steam_api';
import { t } from './i18n';
import { STEAM_CLOUD_SAVE_FILE, logLabel } from './identity';

/**
 * What this game has on Steam.
 *
 * The values below are SpaceWar's (appid 480, the dev default) so a dev run against the
 * test appid returns real achievements and stats instead of empty lists. **Replace them
 * with your own API names when you point `STEAM_APP_ID` at your real app.**
 */
export const STEAM_MANIFEST: SteamManifest = {
	// Each entry is a DLC appid. Reported as owned / installed at startup.
	// e.g. { id: 123460, name: 'Neon Table' }
	dlc: [],
	// Achievement **API names** (Steamworks → Achievements), not display names. Only a
	// fallback: the SDK enumerates this app's achievements, and the snapshot prefers that.
	achievements: ['ACH_WIN_ONE_GAME', 'ACH_WIN_100_GAMES', 'ACH_TRAVEL_FAR_ACCUM', 'ACH_TRAVEL_FAR_SINGLE'],
	// Int stats only — that is what the snapshot carries.
	stats: ['NumGames', 'NumWins', 'NumLosses'],
	// Read from Steam remote storage at startup when it exists.
	cloudSaveFile: STEAM_CLOUD_SAVE_FILE,
	// Also ask how many workshop items exist for this app (one extra network query).
	workshopCatalog: true,
};

let snapshot: SteamSnapshot | undefined;

/** The startup snapshot, once it has arrived. Undefined outside Steam or while in flight. */
export function steamData(): SteamSnapshot | undefined {
	return snapshot;
}

/**
 * The cloud save Steam had for this player, as raw text — already "loaded" in the only
 * sense that applies (Steam syncs remote storage to disk before the process starts, so
 * reading it *is* the load). Undefined when there is none.
 *
 * TODO: feed this into `settings` once the write half of steam_api is implemented —
 * restoring a save you can never write back would lose the player's progress.
 */
export function steamCloudSave(): string | undefined {
	return snapshot?.cloud.save?.content;
}

/**
 * Ask Steam everything, once, at game start: who the player is, whether they own this app,
 * **which DLC exist and which of them they have**, **every achievement and which are
 * unlocked**, **which workshop items they are subscribed to** (plus how many the workshop
 * holds for this app), the declared stats and what is in their cloud storage — all of it
 * printed to the console as one group by `logSteamSnapshot`.
 *
 * Called from `runStartup()` alongside the asset listing, and awaited: it never rejects, and
 * every network part of it (the workshop catalog query, the avatar fetch) is behind a timeout
 * in the main process, so it cannot hang a launch. Outside the steam shell it resolves
 * immediately with `{ available: false }` and prints one line saying so.
 *
 * The ownership *gate* is deliberately not here — it needs a UI to put its alert in. See
 * {@link enforceSteamOwnership}.
 */
export async function loadSteamSnapshot(): Promise<SteamSnapshot> {
	snapshot = await loadSteam(STEAM_MANIFEST);
	logSteamSnapshot(snapshot, logLabel('Steam'));
	return snapshot;
}

/**
 * A player who does **not** own this game gets one alert and the app closes.
 *
 * Valve's test appid (480/SpaceWar) is exempt — nobody buys it, so `owned: false` there means
 * "you are developing", not "you are pirating" (see `SteamOwnership.devAppId`). So is every
 * non-Steam build. Runs after `boot()`, because the alert needs a UIMaster to live in.
 */
export async function enforceSteamOwnership(s: SteamSnapshot | undefined = snapshot): Promise<void> {
	if (!isOwnershipBlocked(s)) return;

	console.error(`[${logLabel('Steam')}] this account does not own appId`, s?.appId, '— closing');
	await AlertPanel.alert(
		html`${t('This copy of the game is not on your Steam account. Please buy it on Steam to play.')}`
	).catch(() => {});
	quitApp();
}
