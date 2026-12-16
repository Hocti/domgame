// The **renderer/game** half of steam_api. A game imports only this file: it asks one
// question at startup ("what does Steam say about me and this app?") and gets a plain
// JSON snapshot back, whatever shell it is running in.
//
// Outside the steam shell there is no bridge on `window`, so every call here answers
// `{ available: false }` — a web build, a plain electron build and "Steam is not running"
// are the same case, and no game code needs an `if (isSteam())` around it.
//
// The Steam SDK (steamworks-ffi-node) lives in the main process (steam_api/node), reached
// through the preload's `window.__STEAM_API__`. Nothing in this file knows it exists.
import { emptySnapshot } from './types';
import type { SteamBridge, SteamManifest, SteamNetBridge, SteamSnapshot } from './types';

export * from './types';

/** Minimal, synchronous facts a steam shell puts on `window.__STEAM__` before the page runs. */
export type SteamInfo = {
	available: boolean;
	appId?: number;
	playerName?: string;
	steamId?: string;
};

type SteamWindow = Window & { __STEAM__?: SteamInfo; __STEAM_API__?: SteamBridge };

function win(): SteamWindow | undefined {
	return typeof window === 'undefined' ? undefined : (window as SteamWindow);
}

function bridge(): SteamBridge | undefined {
	const b = win()?.__STEAM_API__;
	return b && typeof b.query === 'function' ? b : undefined;
}

/**
 * Who is signed in, synchronously — available on the very first render, before the async
 * snapshot lands. Everywhere except a steam shell with a live client: `{ available: false }`.
 */
export function steamInfo(): SteamInfo {
	const s = win()?.__STEAM__;
	return s && typeof s.available === 'boolean' ? s : { available: false };
}

/** True when this build can actually talk to Steam (steam shell + live client). */
export function isSteamAvailable(): boolean {
	return steamInfo().available && !!bridge();
}

/**
 * The lobby/P2P bridge, when this is a live Steam shell. A game transport uses this rather
 * than reading `window` so browser and plain-electron builds keep the same unavailable path.
 */
export function steamNetBridge(): SteamNetBridge | undefined {
	const net = bridge()?.net;
	return net && typeof net.init === 'function' && typeof net.onEvent === 'function' ? net : undefined;
}

//the startup snapshot============================================================

let snapshot: SteamSnapshot | undefined;
let pending: Promise<SteamSnapshot> | undefined;
const listeners = new Set<(s: SteamSnapshot) => void>();

/**
 * Ask Steam everything the manifest declares, once per session. Later callers get the same
 * promise (and then the cached snapshot) rather than a second round of SDK calls.
 *
 * Never rejects.
 */
export function loadSteam(manifest: SteamManifest = {}): Promise<SteamSnapshot> {
	if (snapshot) return Promise.resolve(snapshot);
	if (pending) return pending;
	const b = bridge();
	const info = steamInfo();
	if (!b) {
		snapshot = emptySnapshot(info.appId ?? 0, 'no steam shell');
		return Promise.resolve(snapshot);
	}
	pending = b
		.query(manifest)
		.catch((e: unknown) => emptySnapshot(info.appId ?? 0, `steam query failed: ${String(e)}`))
		.then((s) => {
			snapshot = s;
			pending = undefined;
			for (const cb of listeners) {
				try {
					cb(s);
				} catch {
					// one bad listener must not stop the others
				}
			}
			return s;
		});
	return pending;
}

/** The snapshot, if `loadSteam()` has already resolved. Undefined while it is in flight. */
export function steamSnapshot(): SteamSnapshot | undefined {
	return snapshot;
}

/**
 * Called when the snapshot lands (immediately, if it already has). Returns an unsubscribe.
 * A UI that shows Steam data — the player badge, an achievements list — subscribes with this
 * so it can render before the answer arrives and refresh when it does.
 */
export function onSteamSnapshot(cb: (s: SteamSnapshot) => void): () => void {
	if (snapshot) {
		try {
			cb(snapshot);
		} catch {
			// as above
		}
	}
	listeners.add(cb);
	return () => {
		listeners.delete(cb);
	};
}

/** Test seam: drop the cached snapshot/listeners so the next loadSteam() asks again. */
export function resetSteamSession(): void {
	snapshot = undefined;
	pending = undefined;
	listeners.clear();
}

//ownership======================================================================

/**
 * "This player does not own this game" — the only case where a game should refuse to run.
 *
 * Everything that is *not* a definite no is a yes: no Steam shell, no Steam client, a
 * failed query, or a Valve dev appid (480/SpaceWar, which nobody buys — see
 * `SteamOwnership.devAppId`). Family Sharing and free weekends both report `owned: true`.
 */
export function isOwnershipBlocked(s: SteamSnapshot | undefined = snapshot): boolean {
	if (!s?.available || !s.ownership) return false;
	if (s.ownership.devAppId) return false;
	return !s.ownership.owned;
}

//console report=================================================================

const fmtBytes = (n: number): string =>
	n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;

/**
 * Dump a snapshot to the console as one collapsed group — what the player owns, how far
 * through the achievements they are, what is in their workshop subscriptions and cloud.
 * Meant to be called once at startup; it is the fastest way to see what Steam actually
 * answered on a given machine.
 */
export function logSteamSnapshot(s: SteamSnapshot | undefined = snapshot, label = 'Steam'): void {
	if (!s) {
		console.log(`[${label}] no snapshot yet`);
		return;
	}
	if (!s.available) {
		console.log(`[${label}] unavailable (appId=${s.appId || '—'})${s.error ? ` — ${s.error}` : ''}`);
		return;
	}
	const { player, ownership } = s;
	const header = `[${label}] ${player?.name ?? 'unknown player'} — appId ${s.appId}`;
	// Printed flat as well as as the group's title: an electron shell forwards the renderer's
	// console to its terminal, and chromium does not forward group headers — only the lines
	// inside them. Without this the most useful line of the report is the one that vanishes.
	console.log(header);
	console.groupCollapsed(header);

	console.log('player:', {
		name: player?.name,
		steamId: player?.steamId,
		level: player?.level,
		country: player?.country,
		avatar: player?.avatarUrl ? `${player.avatarUrl.slice(0, 32)}… (${fmtBytes(player.avatarUrl.length)})` : '—',
	});

	if (ownership) {
		console.log(
			`ownership: ${ownership.owned ? 'OWNED' : 'NOT OWNED'}` +
				`${ownership.devAppId ? ' (dev appid — gate skipped)' : ''}` +
				`${ownership.freeWeekend ? ' (free weekend)' : ''}` +
				`${ownership.installed ? '' : ' (not installed)'}`,
			{
				buildId: ownership.buildId,
				branch: ownership.betaName || 'default',
				language: ownership.gameLanguage,
				uiLanguage: ownership.uiLanguage,
				availableLanguages: ownership.availableLanguages,
				ownerSteamId: ownership.ownerSteamId,
				steamDeck: ownership.onSteamDeck,
				installDir: ownership.installDir,
			}
		);
	}

	const dlcOwned = s.dlc.filter((d) => d.owned).length;
	console.log(`DLC: ${dlcOwned} / ${s.dlc.length} owned`, s.dlc.length ? s.dlc : '(none declared)');

	console.log(
		`achievements: ${s.achievements.unlocked} / ${s.achievements.total} unlocked`,
		s.achievements.total ? s.achievements.items : '(none declared)'
	);

	const statNames = Object.keys(s.stats);
	console.log(`stats: ${statNames.length} read`, statNames.length ? s.stats : '(none declared)');

	console.log(
		`workshop: ${s.workshop.subscribedCount} subscribed` +
			(s.workshop.catalogCount === undefined ? '' : ` / ${s.workshop.catalogCount} published`),
		s.workshop.subscribed
	);

	const save = s.cloud.save;
	console.log(
		`cloud: account ${s.cloud.accountEnabled ? 'on' : 'off'}, app ${s.cloud.appEnabled ? 'on' : 'off'}, ` +
			`${s.cloud.files.length} file(s)` +
			(save
				? ` — save "${save.name}" ${save.exists ? `loaded (${fmtBytes(save.size ?? save.content?.length ?? 0)})` : 'not found'}`
				: ''),
		s.cloud.files
	);
	if (save?.content) console.log('cloud save contents:', save.content);

	console.groupEnd();
}

//writes (bridged, not implemented yet in the main process)=======================
// Present so game code can be written against them today; each currently resolves false
// and logs in the main process. See steam_api/src/node.ts.

/** Read one file from Steam remote storage. `null` when absent or unavailable. */
export function cloudRead(name: string): Promise<string | null> {
	return bridge()?.cloudRead(name) ?? Promise.resolve(null);
}

/** Write one file to Steam remote storage. **Not implemented yet** — resolves false. */
export function cloudWrite(name: string, content: string): Promise<boolean> {
	return bridge()?.cloudWrite(name, content) ?? Promise.resolve(false);
}

/** Grant an achievement. **Not implemented yet** — resolves false. */
export function unlockAchievement(name: string): Promise<boolean> {
	return bridge()?.unlockAchievement(name) ?? Promise.resolve(false);
}

/** Revoke an achievement (debug). **Not implemented yet** — resolves false. */
export function clearAchievement(name: string): Promise<boolean> {
	return bridge()?.clearAchievement(name) ?? Promise.resolve(false);
}

/** Set an int stat. **Not implemented yet** — resolves false. */
export function setStat(name: string, value: number): Promise<boolean> {
	return bridge()?.setStat(name, value) ?? Promise.resolve(false);
}

/** Flush stats/achievements to Steam. **Not implemented yet** — resolves false. */
export function storeStats(): Promise<boolean> {
	return bridge()?.storeStats() ?? Promise.resolve(false);
}
