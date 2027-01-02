// The electron **main-process** half of steam_api — the only file in the workspace that
// touches steamworks-ffi-node. A shell requires it, inits it once at startup and forwards
// the renderer's requests to it over ipc; no game and no renderer ever sees the SDK.
//
// Why steamworks-ffi-node and not steamworks.js: steamworks.js still binds the **deprecated**
// `ISteamNetworking` P2P interface, which Valve has said may be removed, and it has no plan to
// expose `ISteamNetworkingSockets` / `ISteamNetworkingMessages`. steamworks-ffi-node calls the
// shipped `steam_api` shared library through koffi (FFI), so it covers the modern interfaces —
// which is what the netplay work is built on. It is also a
// much wider surface: real achievement enumeration, matchmaking lobbies, Steam Input, auth
// tickets. Nothing here needs to be a native addon rebuilt per electron version.
//
// The one cost: the Steamworks SDK **redistributables are not bundled** (Valve's licence
// forbids it), so `steamworks_sdk/redistributable_bin/` has to be present — see the shell's
// README and `SteamInitOptions.sdkPath`. A missing SDK is just another `available: false`.
//
// Rules this file lives by:
//   - **Never throw.** Steam is optional. A missing module, a missing SDK redistributable, a
//     Steam client that is not running, an API that a given appid does not support — all
//     degrade to a snapshot with `available: false` (or a missing section), never to a
//     crashed launch.
//   - **Nothing but JSON leaves.** bigints become decimal strings, Buffers become strings,
//     class instances become plain objects, so everything survives ipc + contextBridge and
//     console.log.
//
// It is compiled to CommonJS (`pnpm --filter steam_api build` → dist-node/) because the
// electron shells compile their own `electron/` folder with plain tsc and cannot pull a
// workspace package's TypeScript source into that program.
import { pickAvatarUrl } from './avatar';
import { SteamGamepads, type SteamInput, type SteamInputSnapshot } from './gamepads';
import { emptySnapshot } from './types';
import type {
	SteamAchievements,
	SteamCloud,
	SteamDlcInfo,
	SteamManifest,
	SteamOwnership,
	SteamPlayer,
	SteamSnapshot,
	SteamWorkshop,
	SteamWorkshopItem,
	SteamNetEvent,
	SteamNetMember,
	SteamNetMode,
	SteamNetRoom,
	SteamNetRoomBrief,
	SteamNetVisibility,
} from './types';

export * from './types';
export { pickAvatarUrl } from './avatar';

/** SpaceWar — Valve's public test appid. Owning it is not a purchase, so it skips the gate. */
export const DEV_APP_IDS: readonly number[] = [480];

/** ISteamUGC item-state bits we care about. */
const ITEM_INSTALLED = 4;
const ITEM_NEEDS_UPDATE = 8;

/** ISteamUGC query enums, spelled out so this file needs no import from the SDK package. */
const UGC_QUERY_RANKED_BY_PUBLICATION_DATE = 1; // EUGCQuery.RankedByPublicationDate
const UGC_MATCHING_ITEMS = 0; // EUGCMatchingUGCType.Items
const UGC_QUERY_HANDLE_INVALID = BigInt('0xffffffffffffffff');

/** How long a *network* Steam query (workshop catalog, avatar) may take before we give up. */
const NET_TIMEOUT_MS = 6000;

/** Default gap between `SteamAPI_RunCallbacks()` calls — see `startCallbackPump`. */
const DEFAULT_CALLBACK_INTERVAL_MS = 50;

//the slice of steamworks-ffi-node this package uses==============================
// Declared structurally rather than imported: steamworks-ffi-node is an optionalDependency of
// the steam shell only, and this package must typecheck (and build) without it present.

type SteamStat = { name: string; value: number; type: 'int' | 'float' };
type SteamAchievement = { apiName: string; displayName: string; description: string; unlocked: boolean };
type CloudFileInfo = { name: string; size: number; timestamp: number };
type CloudFileReadResult = { success: boolean; data: Buffer | null; bytesRead: number };
type ItemInstallInfo = { folder: string; sizeOnDisk: bigint; timestamp: number };

/**
 * `SteamworksSDK`, the singleton the package's default export is. Only the members this
 * file calls are listed; the real object also carries matchmaking, networkingSockets,
 * networkingUtils, input, leaderboards, screenshots and more (see the package's docs) —
 * that is the surface the netplay adapter will build on.
 */
type SteamworksApi = {
	input?: SteamInput;
	init(options: { appId: number }): boolean;
	shutdown(): void;
	getStatus(): { initialized: boolean; appId: number; steamId: string };
	runCallbacks(): void;
	restartAppIfNecessary(appId: number): boolean;
	setSdkPath(customSdkPath: string): void;
	setDebug(enabled: boolean): void;
	friends: {
		getPersonaName(): string;
		getFriendPersonaName(steamId: string): string;
		getFriendSteamLevel(steamId: string): number;
	};
	apps: {
		isSubscribedApp(appId: number): boolean;
		isAppInstalled(appId: number): boolean;
		isDlcInstalled(appId: number): boolean;
		isSubscribedFromFreeWeekend(): boolean;
		isVACBanned(): boolean;
		isLowViolence(): boolean;
		getAppBuildId(): number;
		getAppInstallDir(appId: number): string;
		getAppOwner(): bigint;
		getAvailableGameLanguages(): string;
		getCurrentGameLanguage(): string;
		getCurrentBetaName(): string;
	};
	achievements: {
		getAllAchievements(): Promise<SteamAchievement[]>;
		isAchievementUnlocked(name: string): Promise<boolean>;
		unlockAchievement(name: string): Promise<boolean>;
		clearAchievement(name: string): Promise<boolean>;
	};
	stats: {
		getStatInt(name: string): Promise<SteamStat | null>;
		setStatInt(name: string, value: number): Promise<boolean>;
	};
	cloud: {
		isCloudEnabledForAccount(): boolean;
		isCloudEnabledForApp(): boolean;
		fileExists(name: string): boolean;
		fileRead(name: string): CloudFileReadResult;
		fileWrite(name: string, data: Buffer): boolean;
		getAllFiles(): CloudFileInfo[];
	};
	workshop: {
		getSubscribedItems(): bigint[];
		getItemState(itemId: bigint): number;
		getItemInstallInfo(itemId: bigint): ItemInstallInfo | null;
		createQueryAllUGCRequest(
			queryType: number,
			matchingType: number,
			creatorAppId: number,
			consumerAppId: number,
			page: number
		): bigint;
		sendQueryUGCRequest(handle: bigint): Promise<{ numResults: number; totalResults: number } | null>;
		releaseQueryUGCRequest(handle: bigint): boolean;
	};
	utils: {
		getIPCountry(): string;
		getSteamUILanguage(): string;
		isSteamRunningOnSteamDeck(): boolean;
	};
	overlay: {
		activateGameOverlayInviteDialog(lobbyId: string): void;
	};
	matchmaking: SteamMatchmaking;
	networkingSockets: SteamNetworkingSockets;
};

/** The parts of steamworks-ffi-node's modern lobby/socket API used by the transport below. */
type SteamMatchmaking = {
	createLobby(type: number, maxMembers: number): Promise<{ success: boolean; lobbyId?: string; error?: string }>;
	joinLobby(id: string): Promise<{ success: boolean; lobbyId?: string; error?: string }>;
	leaveLobby(id: string): void;
	requestLobbyList(): Promise<{ success: boolean; lobbies: string[] }>;
	addRequestLobbyListStringFilter(key: string, value: string, comparison: number): void;
	getAllLobbyData(id: string): Record<string, string>;
	setLobbyData(id: string, key: string, value: string): boolean;
	deleteLobbyData(id: string, key: string): boolean;
	getLobbyMembers(id: string): string[];
	getLobbyOwner(id: string): string;
	setLobbyOwner(id: string, owner: string): boolean;
	getLobbyMemberLimit(id: string): number;
	setLobbyJoinable(id: string, joinable: boolean): boolean;
	getLobbyMemberData(id: string, member: string, key: string): string;
	setLobbyMemberData(id: string, key: string, value: string): void;
	inviteUserToLobby(id: string, invitee: string): boolean;
};

type SteamConnectionChange = {
	connection: number;
	newState: number;
	info: { identityRemote: string; endDebug?: string };
};

type SteamNetworkingSockets = {
	createListenSocketP2P(port?: number): number;
	closeListenSocket(socket: number): boolean;
	connectP2P(peer: string, port?: number): number;
	acceptConnection(connection: number): number;
	closeConnection(connection: number, reason?: number, message?: string, linger?: boolean): boolean;
	sendReliable(connection: number, data: Buffer): { success: boolean };
	sendUnreliable(connection: number, data: Buffer): { success: boolean };
	createPollGroup(): number;
	destroyPollGroup(group: number): boolean;
	setConnectionPollGroup(connection: number, group: number): boolean;
	receiveMessagesOnPollGroup(
		group: number,
		max?: number
	): Array<{ data: Buffer; identityPeer: string; flags: number }>;
	getConnectionRealTimeStatus(connection: number): { ping: number } | null;
	onConnectionRequest(cb: (request: { connection: number; identityRemote: string }) => void): () => void;
	onConnectionStateChange(cb: (change: SteamConnectionChange) => void): () => void;
	runCallbacks(): void;
};

type SteamworksModule = {
	SteamworksSDK?: { getInstance(): SteamworksApi };
	default?: { getInstance(): SteamworksApi };
};

//session state==================================================================

let api: SteamworksApi | undefined;
let gamepads: SteamGamepads | undefined;
let appId = 0;
let initError: string | undefined;
let log: (...args: unknown[]) => void = () => {};
/** One avatar fetch per launch, shared by every snapshot. */
let avatarOnce: Promise<string | undefined> | undefined;
/** Handle of the `runCallbacks` interval, so `shutdownSteam` can stop it. */
let pump: ReturnType<typeof setInterval> | undefined;
/** Resolved while loading the optional SDK; its dependency tree owns the matching Koffi instance. */
let steamworksEntry: string | undefined;

export type SteamInitOptions = {
	appId: number;
	/** Where this module's diagnostics go. Defaults to silence. */
	log?: (...args: unknown[]) => void;
	/**
	 * Call `restartAppIfNecessary` — Steam's DRM re-launch. When it returns true the process
	 * must exit immediately, because Steam is starting a fresh copy. Keep it **off** in dev
	 * (it would relaunch the packaged build instead of your vite session) and on in shipping
	 * builds; see the shell's README.
	 */
	restartIfNecessary?: boolean;
	/** Turn on the SDK's own (very chatty) diagnostics. Off unless you are debugging loading. */
	debug?: boolean;
	/**
	 * A directory to resolve the optional `steamworks-ffi-node` from — pass the shell's
	 * `__dirname`.
	 *
	 * The SDK wrapper is declared by the **shell** (it is the shell that ships the Steam
	 * redistributables and the appid), not by this package, and pnpm links a package only its
	 * own declared dependencies. So a plain `require('steamworks-ffi-node')` from
	 * `packages/steam_api/dist-node/node.js` fails with "Cannot find module" even though the
	 * module is installed under `apps/shell-steam/node_modules` — the lookup walks up from the
	 * *wrong* tree. Resolving from a directory inside the shell walks up the right one.
	 */
	resolveFrom?: string;
	/**
	 * Absolute path to the folder holding `redistributable_bin/` (i.e. the `steamworks_sdk`
	 * folder you copied out of Valve's SDK zip).
	 *
	 * Valve's licence forbids npm packages from bundling `steam_api64.dll` /
	 * `libsteam_api.dylib` / `libsteam_api.so`, so unlike steamworks.js there is **no prebuilt
	 * binary in node_modules** — the app has to ship them. Left unset, the SDK searches
	 * `process.cwd()` and two levels above it for `steamworks_sdk/redistributable_bin/`, which
	 * is enough in a dev run from the repo but not in a packaged app, where cwd is wherever
	 * the player launched from. Always pass an explicit path in a packaged build.
	 */
	sdkPath?: string;
	/**
	 * How often (ms) to call `SteamAPI_RunCallbacks`. Steam delivers *everything* asynchronous
	 * — workshop queries, lobby results, connection state — through that pump, and unlike
	 * steamworks.js this SDK does not run one for you. 0 disables it (you are pumping
	 * yourself, e.g. from a netcode tick). Defaults to 50 ms.
	 */
	callbackIntervalMs?: number;
};

/** The little bit of the session a shell can hand to its preload synchronously (argv). */
export type SteamInitResult = {
	available: boolean;
	appId: number;
	playerName?: string;
	steamId?: string;
	error?: string;
	/** True when the caller must quit *now* — Steam is relaunching the app itself. */
	restarting?: boolean;
};

function requireSteamworks(from?: string): SteamworksApi {
	// require, not import: an absent optional dependency must not break the build.
	/* eslint-disable @typescript-eslint/no-require-imports */
	let mod: SteamworksModule;
	try {
		steamworksEntry = require.resolve('steamworks-ffi-node');
		mod = require(steamworksEntry) as SteamworksModule;
	} catch (notHere) {
		// Not in *this* package's tree — see SteamInitOptions.resolveFrom. Try the shell's.
		const paths = [from, process.cwd(), require.main?.path].filter((p): p is string => !!p);
		if (!paths.length) throw notHere;
		steamworksEntry = require.resolve('steamworks-ffi-node', { paths });
		mod = require(steamworksEntry) as SteamworksModule;
	}
	/* eslint-enable @typescript-eslint/no-require-imports */
	// The package exports the class as both `default` and `SteamworksSDK`; which one a given
	// bundler/interop hands back depends on the module system, so accept either.
	const ctor = mod.SteamworksSDK ?? mod.default;
	if (!ctor?.getInstance) throw new Error('steamworks-ffi-node exported no SteamworksSDK');
	return ctor.getInstance();
}

/** Matches steamworks-ffi-node's own wording when a symbol is missing from `libsteam_api`. */
const MISSING_SYMBOL = /Cannot find function '(SteamAPI_\w+)' in shared library/;

/**
 * Call `steam.init` and recover the reason it failed.
 *
 * steamworks-ffi-node throws that reason away: `init()` catches, writes the message to
 * `console.error` and returns a bare `false`, with no accessor left behind. But the reason *is*
 * the diagnosis, and the two common ones need completely different fixes —
 *
 *   - `SteamAPI_Init() failed` — no Steam client, not signed in, or an appid this account has no
 *     access to (which is not a code problem at all);
 *   - `Cannot find function 'SteamAPI_SteamUtils_v010'` — the client and the appid are fine, and
 *     `steamworks_sdk/redistributable_bin/` simply belongs to a *different SDK generation* than
 *     this package. It goes both ways: an older redistributable never exported the symbol yet, a
 *     newer one has already renamed it (Valve bumps `_v010` → `_v011` when an interface changes),
 *     and only the shared library's own export table says which. Every appid fails this way,
 *     including Valve's 480, so it reads exactly like "Steam is not running" while being the
 *     opposite of it. See the shell README for the version the patched package expects.
 *
 * — and both arrive here as the same `false`. So the console is borrowed for the length of one
 * synchronous call and given straight back. The SDK's output still reaches the terminal; this only
 * copies it.
 */
function initWithReason(steam: SteamworksApi): { ok: boolean; reason?: string } {
	const lines: string[] = [];
	const forward = console.error;
	console.error = (...args: unknown[]): void => {
		lines.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
		forward.apply(console, args as Parameters<typeof console.error>);
	};
	let ok = false;
	try {
		ok = steam.init({ appId });
	} finally {
		console.error = forward;
	}
	if (ok) return { ok };
	// The SDK prints one line carrying the real message, then three lines of generic advice.
	const first = lines.find((line) => line.includes('ERROR'))?.replace(/^\[Steamworks\]\s*ERROR:\s*/, '');
	const symbol = first?.match(MISSING_SYMBOL)?.[1];
	return {
		ok,
		reason: symbol
			? `${first} — steamworks_sdk/redistributable_bin/ is from a different Steamworks SDK ` +
				`generation than steamworks-ffi-node (it asks for ${symbol}, which this redistributable ` +
				`does not export). Check the library's exports ` +
				`(\`nm -D libsteam_api.so | grep ${symbol.replace(/_v\d+$/, '')}\`): a lower version number ` +
				`means the SDK is too old, a higher one means it is too new for the package.`
			: first,
	};
}

/**
 * Initialise the Steam SDK. Safe to call once per process; every failure mode returns
 * `{ available: false, error }` instead of throwing.
 */
export function initSteam(options: SteamInitOptions): SteamInitResult {
	appId = options.appId;
	log = options.log ?? (() => {});
	try {
		const steam = requireSteamworks(options.resolveFrom);
		if (options.debug) steam.setDebug(true);
		// Before restartAppIfNecessary and init: both load the native library.
		if (options.sdkPath) steam.setSdkPath(options.sdkPath);
		if (options.restartIfNecessary && steam.restartAppIfNecessary(appId)) {
			log(`steam is relaunching the app through the client (appId=${appId})`);
			return { available: false, appId, restarting: true };
		}
		const started = initWithReason(steam);
		if (!started.ok) throw new Error(started.reason ?? 'SteamAPI init returned false');
		api = steam;
		registerLobbyJoinCallback();
		const launchLobby = lobbyIdFromLaunchArgs();
		if (launchLobby) noteLobbyJoinRequested(launchLobby);
		startCallbackPump(options.callbackIntervalMs ?? DEFAULT_CALLBACK_INTERVAL_MS);
		const name = safe(() => steam.friends.getPersonaName(), '');
		const id = safe(() => steam.getStatus().steamId, '');
		log(`steam ready (appId=${appId}, player=${name})`);
		return {
			available: true,
			appId,
			playerName: name || undefined,
			steamId: id && id !== '0' ? id : undefined,
		};
	} catch (e) {
		api = undefined;
		initError = String(e);
		log(`steamworks init failed (appId=${appId}), running as plain electron:`, e);
		return { available: false, appId, error: initError };
	}
}

/**
 * Start pumping Steam's callback queue. Nothing asynchronous in the SDK — a workshop query,
 * a lobby join, a P2P connection changing state — resolves until this runs, and this SDK
 * (unlike steamworks.js's native addon) has no pump of its own.
 */
function startCallbackPump(intervalMs: number): void {
	stopCallbackPump();
	if (intervalMs <= 0) return;
	pump = setInterval(() => {
		try {
			api?.runCallbacks();
		} catch (e) {
			log('runCallbacks threw (ignored):', e);
		}
	}, intervalMs);
	// Do not hold electron's event loop open on our account.
	pump.unref?.();
}

function stopCallbackPump(): void {
	if (pump) clearInterval(pump);
	pump = undefined;
}

/** Pump the callback queue once, for a caller driving it from its own tick. */
export function runSteamCallbacks(): void {
	safe(() => api?.runCallbacks(), undefined);
}

/**
 * Release the SDK — stops the pump and calls `SteamAPI_Shutdown`. Call it from the shell's
 * `before-quit`; skipping it leaks the loaded library and any open P2P connections.
 */
export function shutdownSteam(): void {
	safe(() => gamepads?.close(), undefined);
	gamepads = undefined;
	shutdownSteamNet();
	stopCallbackPump();
	const steam = api;
	api = undefined;
	if (!steam) return;
	try {
		steam.shutdown();
	} catch (e) {
		log('steam shutdown failed (ignored):', e);
	}
}

export function isSteamReady(): boolean {
	return !!api;
}

export { writeSteamInputLayout } from './inputLayout';
export type { SteamInputSnapshot } from './gamepads';

export function initSteamGamepads(manifestPath: string): boolean {
	if (gamepads) return true;
	try {
		const input = api?.input;
		if (!input) return false;
		// A Steam depot may already declare its own manifest. Try the local override too.
		if (!input.setInputActionManifestFilePath(manifestPath)) log('Steam Input did not accept the local manifest');
		if (!input.init(true)) return false;
		gamepads = new SteamGamepads(input);
		return true;
	} catch (error) {
		log('Steam Input initialization failed:', error);
		return false;
	}
}

export function readSteamGamepads(): SteamInputSnapshot[] {
	return safe(() => gamepads?.read() ?? [], []);
}

export function rumbleSteamGamepad(handle: string, duration: number, delay: number, strong: number, weak: number) {
	return safe(() => gamepads?.play(handle, duration, delay, strong, weak), Promise.resolve('preempted' as const));
}

export function steamAppId(): number {
	return appId;
}

//reads==========================================================================

/** Run a Steam call that may be unsupported for this appid; never let it escape. */
function safe<T>(fn: () => T, fallback: T): T {
	try {
		const v = fn();
		return v === undefined || v === null ? fallback : v;
	} catch {
		return fallback;
	}
}

/** `safe` for the SDK's promise-returning calls (achievements, stats, workshop queries). */
async function safeAsync<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
	try {
		const v = await fn();
		return v === undefined || v === null ? fallback : v;
	} catch {
		return fallback;
	}
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
	return Promise.race([
		p.catch(() => undefined),
		new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms)),
	]);
}

function readPlayer(): SteamPlayer {
	const a = api!;
	const steamId = safe(() => a.getStatus().steamId, '');
	return {
		name: safe(() => a.friends.getPersonaName(), ''),
		steamId: steamId === '0' ? '' : steamId,
		// Steam has no "my level" call — GetFriendSteamLevel answers for your own id too.
		level: steamId ? safe(() => a.friends.getFriendSteamLevel(steamId), 0) : 0,
		country: safe(() => a.utils.getIPCountry(), ''),
	};
}

function readOwnership(): SteamOwnership {
	const a = api!;
	// ISteamApps reports the default branch as "public"; the snapshot's contract is '' there.
	const beta = safe(() => a.apps.getCurrentBetaName(), '');
	return {
		owned: safe(() => a.apps.isSubscribedApp(appId), false),
		installed: safe(() => a.apps.isAppInstalled(appId), false),
		devAppId: DEV_APP_IDS.includes(appId),
		freeWeekend: safe(() => a.apps.isSubscribedFromFreeWeekend(), false),
		ownerSteamId: safe(() => a.apps.getAppOwner().toString(), ''),
		buildId: safe(() => a.apps.getAppBuildId(), 0),
		betaName: beta === 'public' ? '' : beta,
		installDir: safe(() => a.apps.getAppInstallDir(appId), ''),
		gameLanguage: safe(() => a.apps.getCurrentGameLanguage(), ''),
		// GetAvailableGameLanguages answers one comma-separated string, not a list.
		availableLanguages: safe(() => a.apps.getAvailableGameLanguages(), '')
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean),
		uiLanguage: safe(() => a.utils.getSteamUILanguage(), ''),
		vacBanned: safe(() => a.apps.isVACBanned(), false),
		lowViolence: safe(() => a.apps.isLowViolence(), false),
		onSteamDeck: safe(() => a.utils.isSteamRunningOnSteamDeck(), false),
	};
}

function readDlc(manifest: SteamManifest): SteamDlcInfo[] {
	const a = api!;
	return (manifest.dlc ?? []).map((d) => ({
		...d,
		owned: safe(() => a.apps.isSubscribedApp(d.id), false),
		installed: safe(() => a.apps.isDlcInstalled(d.id), false),
	}));
}

/**
 * Every achievement Steam knows this app has, unlocked or not.
 *
 * The SDK can enumerate them (`GetNumAchievements` + `GetAchievementName`), so `total` is a
 * number Steam returned rather than the manifest's length — the manifest's `achievements`
 * list is only the fallback for when enumeration comes back empty, which happens when the
 * stats request has not landed yet on a cold client.
 */
async function readAchievements(manifest: SteamManifest): Promise<SteamAchievements> {
	const a = api!;
	const all = await safeAsync(() => a.achievements.getAllAchievements(), [] as SteamAchievement[]);
	const items = all.length
		? all.map((x) => ({ name: x.apiName, unlocked: x.unlocked }))
		: await Promise.all(
				(manifest.achievements ?? []).map(async (name) => ({
					name,
					unlocked: await safeAsync(() => a.achievements.isAchievementUnlocked(name), false),
				}))
			);
	return { total: items.length, unlocked: items.filter((i) => i.unlocked).length, items };
}

async function readStats(manifest: SteamManifest): Promise<Record<string, number | null>> {
	const a = api!;
	const out: Record<string, number | null> = {};
	for (const name of manifest.stats ?? []) {
		const stat = await safeAsync(() => a.stats.getStatInt(name), null);
		out[name] = stat ? stat.value : null;
	}
	return out;
}

function readCloud(manifest: SteamManifest): SteamCloud {
	const a = api!;
	const files = safe(() => a.cloud.getAllFiles(), [] as CloudFileInfo[]).map((f) => ({
		name: f.name,
		size: f.size,
	}));
	const cloud: SteamCloud = {
		accountEnabled: safe(() => a.cloud.isCloudEnabledForAccount(), false),
		appEnabled: safe(() => a.cloud.isCloudEnabledForApp(), false),
		files,
	};
	const saveName = manifest.cloudSaveFile;
	if (!saveName) return cloud;
	const exists = safe(() => a.cloud.fileExists(saveName), false);
	// "Loading" a cloud save is exactly this read — Steam has already synced the file to disk
	// before the process started, so there is nothing to wait for. Remote storage is bytes;
	// the snapshot carries text, so it is decoded here (the save is JSON in practice).
	const read = exists
		? safe<CloudFileReadResult | undefined>(() => a.cloud.fileRead(saveName), undefined)
		: undefined;
	cloud.save = {
		name: saveName,
		exists,
		size: files.find((f) => f.name === saveName)?.size,
		content: read?.success && read.data ? read.data.toString('utf8') : undefined,
	};
	return cloud;
}

function readSubscribedWorkshop(): SteamWorkshopItem[] {
	const a = api!;
	const ids = safe(() => a.workshop.getSubscribedItems(), [] as bigint[]);
	return ids.map((id) => {
		const state = safe(() => a.workshop.getItemState(id), 0);
		const info = safe<ItemInstallInfo | null>(() => a.workshop.getItemInstallInfo(id), null);
		return {
			id: id.toString(),
			state,
			installed: (state & ITEM_INSTALLED) !== 0,
			needsUpdate: (state & ITEM_NEEDS_UPDATE) !== 0,
			folder: info?.folder,
			sizeOnDisk: info ? Number(info.sizeOnDisk) : undefined,
		};
	});
}

async function readWorkshop(manifest: SteamManifest): Promise<SteamWorkshop> {
	const a = api!;
	const subscribed = readSubscribedWorkshop();
	const workshop: SteamWorkshop = { subscribed, subscribedCount: subscribed.length };
	if (!manifest.workshopCatalog) return workshop;
	// How many items exist for this app at all. A network + Steam-side query, hence the
	// timeout — and a handle that must be released whatever happens, or ISteamUGC leaks it.
	const handle = safe(
		() =>
			a.workshop.createQueryAllUGCRequest(
				UGC_QUERY_RANKED_BY_PUBLICATION_DATE,
				UGC_MATCHING_ITEMS,
				appId,
				appId,
				1
			),
		UGC_QUERY_HANDLE_INVALID
	);
	if (handle === UGC_QUERY_HANDLE_INVALID) return workshop;
	try {
		const result = await withTimeout(a.workshop.sendQueryUGCRequest(handle), NET_TIMEOUT_MS);
		if (result) workshop.catalogCount = result.totalResults;
	} finally {
		safe(() => a.workshop.releaseQueryUGCRequest(handle), false);
	}
	return workshop;
}

//avatar=========================================================================

/**
 * The player's profile picture, as a `data:` URL.
 *
 * Fetched from the public community profile, which serves an XML view carrying the avatar
 * URLs. It happens **in the main process** — the renderer would be blocked by CORS — and is
 * inlined as a data URL so a `file://` page can show it with no remote request of its own.
 *
 * The SDK could also answer this locally (`friends.getLargeFriendAvatar` → a handle,
 * `utils.getImageRGBA` → raw RGBA), which would work offline and for private profiles; it
 * needs an RGBA→PNG encode before it can become a data URL, so it is left as a follow-up.
 *
 * Fails soft: a private profile, an offline machine or a slow reply simply means no picture,
 * and the caller falls back to the Steam logo mark.
 */
export async function fetchAvatarDataUrl(steamId64: string): Promise<string | undefined> {
	if (!steamId64) return undefined;
	try {
		const xml = await fetchText(`https://steamcommunity.com/profiles/${steamId64}?xml=1`);
		if (!xml) return undefined;
		const url = pickAvatarUrl(xml);
		if (!url) return undefined;
		return await fetchAsDataUrl(url);
	} catch (e) {
		log('avatar fetch failed (harmless):', e);
		return undefined;
	}
}

async function fetchText(url: string): Promise<string | undefined> {
	const res = await fetch(url, { signal: AbortSignal.timeout(NET_TIMEOUT_MS) });
	return res.ok ? await res.text() : undefined;
}

async function fetchAsDataUrl(url: string): Promise<string | undefined> {
	const res = await fetch(url, { signal: AbortSignal.timeout(NET_TIMEOUT_MS) });
	if (!res.ok) return undefined;
	const type = res.headers.get('content-type') ?? 'image/jpeg';
	const base64 = Buffer.from(await res.arrayBuffer()).toString('base64');
	return `data:${type};base64,${base64}`;
}

//the one call a shell forwards===================================================

/**
 * Everything the game asks Steam at startup, in one round trip. Never rejects: without a
 * live SDK it resolves to `{ available: false }` and the game carries on.
 */
export async function querySteam(manifest: SteamManifest = {}): Promise<SteamSnapshot> {
	if (!api) return emptySnapshot(appId, initError ?? 'steam not initialised');
	const player = readPlayer();
	const snapshot: SteamSnapshot = {
		available: true,
		appId,
		player,
		ownership: readOwnership(),
		dlc: readDlc(manifest),
		achievements: await readAchievements(manifest),
		stats: await readStats(manifest),
		workshop: await readWorkshop(manifest),
		cloud: readCloud(manifest),
		fetchedAt: Date.now(),
	};
	avatarOnce ??= fetchAvatarDataUrl(player.steamId);
	player.avatarUrl = await avatarOnce;
	return snapshot;
}

//writes (deliberately not implemented yet)======================================
// The call signatures are final and already bridged, so switching them on later is a change
// to this file only. Each one logs and reports failure rather than pretending it worked —
// a stub that returned `true` would make a game think an achievement was granted.
//
// This is a product decision, not a gap in the SDK: steamworks-ffi-node implements all five.
// The TODO on each is the exact call to make.

function notYet(what: string): false {
	log(`steam write ignored — ${what} is not implemented yet (steam_api/node.ts)`);
	return false;
}

/** Write the string to Steam remote storage. TODO: `api.cloud.fileWrite(name, Buffer.from(content))`. */
export function cloudWrite(name: string, _content: string): boolean {
	return notYet(`cloudWrite("${name}")`);
}

/** Grant an achievement. TODO: `api.achievements.unlockAchievement(name)`. */
export function unlockAchievement(name: string): Promise<boolean> {
	return Promise.resolve(notYet(`unlockAchievement("${name}")`));
}

/** Revoke an achievement (test/debug only). TODO: `api.achievements.clearAchievement(name)`. */
export function clearAchievement(name: string): Promise<boolean> {
	return Promise.resolve(notYet(`clearAchievement("${name}")`));
}

/** Set an int stat. TODO: `api.stats.setStatInt(name, value)`. */
export function setStat(name: string, _value: number): Promise<boolean> {
	return Promise.resolve(notYet(`setStat("${name}")`));
}

/**
 * Flush stats/achievements to Steam. TODO: `SteamAPI_ISteamUserStats_StoreStats`.
 *
 * Note that steamworks-ffi-node's `unlockAchievement` / `setStatInt` already store on your
 * behalf, so this stays a no-op explicit "flush" for call sites that want one.
 */
export function storeStats(): Promise<boolean> {
	return Promise.resolve(notYet('storeStats()'));
}

//reads a game may want on demand=================================================

/** Re-read one cloud file (the startup snapshot already carries the declared save). */
export function cloudRead(name: string): string | null {
	if (!api) return null;
	if (!safe(() => api!.cloud.fileExists(name), false)) return null;
	const read = safe<CloudFileReadResult | undefined>(() => api!.cloud.fileRead(name), undefined);
	return read?.success && read.data ? read.data.toString('utf8') : null;
}

// Steam lobby + P2P transport ==================================================
//
// steamworks-ffi-node 0.10.4 exposes ISteamMatchmaking and ISteamNetworkingSockets,
// not ISteamNetworkingMessages. Sockets has no public nChannel argument on SendMessage, so
// this bridge deliberately owns one leading byte for the netlobby channel. Keeping that detail
// in the main process means every renderer still sees the exact INetLobby byte-channel contract.

const NET_PORT = 4800;
const NET_PUMP_MS = 50;
const NET_ROOM_REFRESH_MS = 250;
const NET_MAX_BYTES = 1199; // one byte is reserved above for the channel header.
// Lobby metadata keys this bridge reserves for itself. The `__steamnet_` prefix names this
// bridge, never a game: the same main-process code serves every game a shell mounts.
const NET_KEYS = '__steamnet_member_keys';
const NET_NAME = '__steamnet_room_name';
const NET_JOINABLE = '__steamnet_joinable';
const NET_PROTOCOL_KEY = '__steamnet_protocol';
/**
 * The protocol tag a lobby is created with and listed by when the caller names none. A game
 * should pass its own (`netlobby_steam`'s `createSteamLobby({ protocol })`) so that two games —
 * or two incompatible builds of one — sharing an appid (480 during development) never list each
 * other's lobbies. This default only keeps unrelated SpaceWar lobbies out.
 */
const NET_DEFAULT_PROTOCOL = 'steamnet-v1';
/** ISteamFriends callback id for GameLobbyJoinRequested_t. */
const GAME_LOBBY_JOIN_REQUESTED = 333;

let netRoomId: string | undefined;
let netListenSocket: number | undefined;
let netPollGroup: number | undefined;
let netPump: ReturnType<typeof setInterval> | undefined;
let netRefreshAt = 0;
let netLastRoomJson = '';
let netRequestOff: (() => void) | undefined;
let netStateOff: (() => void) | undefined;
let netEventSink: ((event: SteamNetEvent) => void) | undefined;
/** An invite can arrive before Electron has created the renderer; it must survive that gap. */
let pendingLobbyJoin: string | undefined;
const netConnections = new Map<string, number>();

type Koffi = {
	struct(name: string, fields: Record<string, unknown>): unknown;
	array(type: string, length: number): unknown;
	proto(signature: string): unknown;
	pointer(type: unknown): unknown;
	register(cb: (...args: unknown[]) => unknown, type: unknown): unknown;
	unregister(fn: unknown): void;
	alloc(type: unknown, length: number): unknown;
	encode(ptr: unknown, type: unknown, value: unknown): void;
	decode(ptr: unknown, type: unknown): Record<string, unknown>;
};

let joinCallback: { koffi: Koffi; object: unknown; functions: unknown[]; registered: true } | undefined;

/**
 * steamworks-ffi-node exposes the lobby invite dialog but not GameLobbyJoinRequested_t. Register
 * the documented native callback against its already-loaded SDK instance, using its own Koffi
 * dependency and callback layout. This is intentionally in steam_api, not in a game or shell:
 * every Steam game needs the same accept-invite bridge.
 */
function registerLobbyJoinCallback(): void {
	if (joinCallback || !api || !steamworksEntry) return;
	try {
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const path = require('node:path') as typeof import('node:path');
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const koffi = require(require.resolve('koffi', { paths: [path.dirname(steamworksEntry)] })) as Koffi;
		const loader = (api as unknown as { libraryLoader?: Record<string, (...args: unknown[]) => void> })
			.libraryLoader;
		if (!loader?.SteamAPI_RegisterCallback || !loader.SteamAPI_UnregisterCallback)
			throw new Error('steamworks-ffi-node did not expose callback registration.');

		const base = koffi.struct('SteamNetCallbackBase', {
			vfptr: 'void*',
			m_nCallbackFlags: 'uint8',
			_pad: koffi.array('uint8', 3),
			m_iCallback: 'int32',
		});
		const requested = koffi.struct('SteamNetGameLobbyJoinRequested', {
			m_steamIDLobby: 'uint64',
			m_steamIDFriend: 'uint64',
		});
		const runType = koffi.proto('void SteamNetCallbackRun(void *self, void *param)');
		const runResultType = koffi.proto(
			'void SteamNetCallbackRunResult(void *self, void *param, bool ioFailure, uint64 call)'
		);
		const sizeType = koffi.proto('int SteamNetCallbackSize(void *self)');
		const run = koffi.register((_self, param) => {
			try {
				const value = koffi.decode(param, requested);
				noteLobbyJoinRequested(String(value.m_steamIDLobby));
			} catch (err) {
				log('could not decode Steam lobby join request:', err);
			}
		}, koffi.pointer(runType));
		const runResult = koffi.register((_self, param) => {
			try {
				const value = koffi.decode(param, requested);
				noteLobbyJoinRequested(String(value.m_steamIDLobby));
			} catch (err) {
				log('could not decode Steam lobby join request:', err);
			}
		}, koffi.pointer(runResultType));
		const size = koffi.register(() => 16, koffi.pointer(sizeType));
		const functions = [run, runResult, size];
		const vtable = koffi.alloc('void*', 3);
		koffi.encode(vtable, koffi.array('void*', 3), functions);
		const object = koffi.alloc(base, 1);
		koffi.encode(object, base, {
			vfptr: vtable,
			m_nCallbackFlags: 0,
			_pad: [0, 0, 0],
			m_iCallback: GAME_LOBBY_JOIN_REQUESTED,
		});
		loader.SteamAPI_RegisterCallback(object, GAME_LOBBY_JOIN_REQUESTED);
		joinCallback = { koffi, object, functions, registered: true };
	} catch (err) {
		// Steam's ordinary lobby UI must continue working if a future FFI package changes its
		// private callback layout; the cold-launch +connect_lobby route still remains available.
		log('could not register Steam lobby join callback:', err);
	}
}

function unregisterLobbyJoinCallback(): void {
	if (!joinCallback || !api) return;
	try {
		const loader = (api as unknown as { libraryLoader?: Record<string, (...args: unknown[]) => void> })
			.libraryLoader;
		loader?.SteamAPI_UnregisterCallback?.(joinCallback.object);
		for (const fn of joinCallback.functions) joinCallback.koffi.unregister(fn);
	} catch (err) {
		log('could not unregister Steam lobby join callback:', err);
	} finally {
		joinCallback = undefined;
	}
}

function lobbyIdFromLaunchArgs(): string | undefined {
	const at = process.argv.indexOf('+connect_lobby');
	const id = at >= 0 ? process.argv[at + 1] : undefined;
	return id && /^\d+$/.test(id) ? id : undefined;
}

function noteLobbyJoinRequested(roomId: string): void {
	if (!/^\d+$/.test(roomId)) return;
	pendingLobbyJoin = roomId;
	emitNet({ type: 'joinRequested', roomId });
}

/** Called by the shell, never by a game: Electron is kept out of this package. */
export function setSteamNetEventSink(sink: ((event: SteamNetEvent) => void) | undefined): void {
	netEventSink = sink;
	if (netRoomId) emitNet({ type: 'room', room: readNetRoom(netRoomId) });
}

function emitNet(event: SteamNetEvent): void {
	try {
		netEventSink?.(event);
	} catch (err) {
		log('steam net event sink failed (ignored):', err);
	}
}

function netApi(): SteamworksApi {
	if (!api) throw new Error('Steam is not available. Start this build through a signed-in Steam client.');
	return api;
}

function netSelf(): { id: string; name: string } {
	const a = netApi();
	const id = a.getStatus().steamId;
	if (!id || id === '0') throw new Error('Steam did not provide a valid user id.');
	return { id, name: safe(() => a.friends.getPersonaName(), '') || id };
}

function visibilityType(v: SteamNetVisibility): number {
	// ELobbyType: Private=0, FriendsOnly=1, Public=2.
	return v === 'public' ? 2 : v === 'friends' ? 1 : 0;
}

function memberKeys(id: string, member: string): string[] {
	const raw = safe(() => netApi().matchmaking.getLobbyMemberData(id, member, NET_KEYS), '');
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((key): key is string => typeof key === 'string' && key.length > 0 && key.length <= 255)
			: [];
	} catch {
		return [];
	}
}

function readNetMember(id: string, member: string, hostId: string): SteamNetMember {
	const a = netApi();
	const self = netSelf();
	const data: Record<string, string> = {};
	for (const key of memberKeys(id, member))
		data[key] = safe(() => a.matchmaking.getLobbyMemberData(id, member, key), '');
	const name = member === self.id ? self.name : safe(() => a.friends.getFriendPersonaName(member), '') || member;
	return { id: member, name, isHost: member === hostId, data };
}

function readNetRoom(id: string): SteamNetRoom {
	const a = netApi();
	const data = safe(() => a.matchmaking.getAllLobbyData(id), {} as Record<string, string>);
	const hostId = safe(() => a.matchmaking.getLobbyOwner(id), '');
	const members = safe(() => a.matchmaking.getLobbyMembers(id), [] as string[]).map((member) =>
		readNetMember(id, member, hostId)
	);
	return {
		id,
		name: data[NET_NAME] || id,
		maxMembers: safe(() => a.matchmaking.getLobbyMemberLimit(id), 0),
		joinable: data[NET_JOINABLE] !== 'false',
		hostId,
		data,
		members,
	};
}

function roomBrief(id: string): SteamNetRoomBrief {
	const room = readNetRoom(id);
	const { members, hostId: _hostId, ...brief } = room;
	return { ...brief, memberCount: members.length };
}

function ensureNetPump(): void {
	if (netPump) return;
	const sockets = netApi().networkingSockets;
	netListenSocket = sockets.createListenSocketP2P(NET_PORT);
	netPollGroup = sockets.createPollGroup();
	if (netListenSocket === 0 || netPollGroup === 0) {
		shutdownSteamNet(false);
		throw new Error('Steam could not open the P2P listen socket.');
	}
	netRequestOff = sockets.onConnectionRequest(({ connection, identityRemote }) => {
		const room = netRoomId ? readNetRoom(netRoomId) : undefined;
		if (!room?.members.some((member) => member.id === identityRemote)) {
			sockets.closeConnection(connection, 1, 'not in this lobby', false);
			return;
		}
		sockets.acceptConnection(connection);
		if (netPollGroup !== undefined) sockets.setConnectionPollGroup(connection, netPollGroup);
		netConnections.set(identityRemote, connection);
		emitNet({ type: 'peer', id: identityRemote, state: 'connecting' });
	});
	netStateOff = sockets.onConnectionStateChange((change) => handleNetConnectionState(change));
	netPump = setInterval(pumpSteamNet, NET_PUMP_MS);
	netPump.unref?.();
}

function handleNetConnectionState(change: SteamConnectionChange): void {
	const id = change.info.identityRemote;
	if (!id) return;
	if (change.newState === 3) {
		netConnections.set(id, change.connection);
		if (netPollGroup !== undefined)
			netApi().networkingSockets.setConnectionPollGroup(change.connection, netPollGroup);
		emitNet({ type: 'peer', id, state: 'connected', rttMs: netRtt(change.connection) });
		return;
	}
	if (change.newState === 1 || change.newState === 2) {
		netConnections.set(id, change.connection);
		emitNet({ type: 'peer', id, state: 'connecting' });
		return;
	}
	if (change.newState === 4 || change.newState === 5 || change.newState < 0) {
		if (netConnections.get(id) === change.connection) netConnections.delete(id);
		emitNet({ type: 'peer', id, state: 'lost' });
	}
}

function netRtt(connection: number): number | undefined {
	const ping = safe(() => netApi().networkingSockets.getConnectionRealTimeStatus(connection)?.ping, undefined);
	return typeof ping === 'number' && Number.isFinite(ping) && ping >= 0 ? ping : undefined;
}

function ensureRoomPeers(room: SteamNetRoom): void {
	const self = netSelf();
	const sockets = netApi().networkingSockets;
	const allowed = new Set(room.members.map((member) => member.id));
	for (const [id, connection] of netConnections) {
		if (!allowed.has(id)) {
			sockets.closeConnection(connection, 0, 'left lobby', false);
			netConnections.delete(id);
		}
	}
	for (const peer of room.members) {
		if (peer.id === self.id || netConnections.has(peer.id)) continue;
		// Exactly one side dials. The other has a listen socket before it sees a lobby, so this
		// keeps a full mesh without duplicate sockets or a host relay.
		if (self.id < peer.id) {
			const connection = sockets.connectP2P(peer.id, NET_PORT);
			if (connection !== 0) {
				netConnections.set(peer.id, connection);
				if (netPollGroup !== undefined) sockets.setConnectionPollGroup(connection, netPollGroup);
				emitNet({ type: 'peer', id: peer.id, state: 'connecting' });
			}
		}
	}
}

function pumpSteamNet(): void {
	if (!api) return;
	const sockets = api.networkingSockets;
	try {
		sockets.runCallbacks();
		if (netPollGroup !== undefined) {
			for (const message of sockets.receiveMessagesOnPollGroup(netPollGroup, 64)) {
				if (message.data.length < 1) continue;
				const mode: SteamNetMode = (message.flags & 8) !== 0 ? 'reliable' : 'unreliable';
				emitNet({
					type: 'message',
					from: message.identityPeer,
					ch: message.data[0],
					data: [...message.data.subarray(1)],
					mode,
				});
			}
		}
		if (netRoomId && Date.now() >= netRefreshAt) {
			netRefreshAt = Date.now() + NET_ROOM_REFRESH_MS;
			const room = readNetRoom(netRoomId);
			ensureRoomPeers(room);
			const json = JSON.stringify(room);
			if (json !== netLastRoomJson) {
				netLastRoomJson = json;
				emitNet({ type: 'room', room });
			}
		}
	} catch (err) {
		emitNet({ type: 'error', code: 'transport', message: String(err), fatal: false });
	}
}

/** Start the main-process Steam networking service and return the local Steam identity. */
export async function steamNetInit(): Promise<{ id: string; name: string }> {
	const self = netSelf();
	registerLobbyJoinCallback();
	ensureNetPump();
	return self;
}

/** Reads the one invite that arrived before the renderer was ready, then clears it. */
export async function steamNetTakeJoinRequest(): Promise<string | null> {
	const id = pendingLobbyJoin ?? null;
	pendingLobbyJoin = undefined;
	return id;
}

export async function steamNetListRooms(opts: { protocol?: string } = {}): Promise<SteamNetRoomBrief[]> {
	await steamNetInit();
	// App 480 is shared by unrelated SpaceWar tests. A Steam-side filter keeps their lobbies
	// out of this game's browser before the renderer ever sees them (Equal = 0).
	netApi().matchmaking.addRequestLobbyListStringFilter(NET_PROTOCOL_KEY, opts.protocol || NET_DEFAULT_PROTOCOL, 0);
	const result = await netApi().matchmaking.requestLobbyList();
	if (!result.success) throw new Error('Steam could not retrieve the lobby list.');
	return result.lobbies.map(roomBrief);
}

export async function steamNetGetRoom(id: string): Promise<SteamNetRoom> {
	await steamNetInit();
	if (!id) throw new Error('Missing Steam lobby id.');
	return readNetRoom(id);
}

export async function steamNetCreateRoom(opts: {
	name: string;
	maxMembers: number;
	visibility: SteamNetVisibility;
	data: Record<string, string>;
	protocol?: string;
}): Promise<SteamNetRoom> {
	await steamNetInit();
	const maxMembers = Math.max(1, Math.min(8, Math.floor(opts.maxMembers)));
	const result = await netApi().matchmaking.createLobby(visibilityType(opts.visibility), maxMembers);
	if (!result.success || !result.lobbyId) throw new Error(result.error || 'Steam could not create the lobby.');
	netRoomId = result.lobbyId;
	netLastRoomJson = '';
	const data = {
		...opts.data,
		[NET_PROTOCOL_KEY]: opts.protocol || NET_DEFAULT_PROTOCOL,
		[NET_NAME]: opts.name,
		[NET_JOINABLE]: 'true',
	};
	for (const [key, value] of Object.entries(data)) netApi().matchmaking.setLobbyData(netRoomId, key, value);
	// This key makes arbitrary member metadata enumerable on another machine. Steam itself has
	// GetLobbyMemberData but no count/by-index API for those keys.
	netApi().matchmaking.setLobbyMemberData(netRoomId, NET_KEYS, '[]');
	const room = readNetRoom(netRoomId);
	netLastRoomJson = JSON.stringify(room);
	emitNet({ type: 'room', room });
	return room;
}

export async function steamNetJoinRoom(id: string): Promise<SteamNetRoom> {
	await steamNetInit();
	const result = await netApi().matchmaking.joinLobby(id);
	if (!result.success || !result.lobbyId) throw new Error(result.error || 'Steam could not join the lobby.');
	netRoomId = result.lobbyId;
	netLastRoomJson = '';
	netApi().matchmaking.setLobbyMemberData(netRoomId, NET_KEYS, '[]');
	const room = readNetRoom(netRoomId);
	ensureRoomPeers(room);
	netLastRoomJson = JSON.stringify(room);
	emitNet({ type: 'room', room });
	return room;
}

export async function steamNetLeaveRoom(): Promise<void> {
	if (!netRoomId || !api) return;
	const id = netRoomId;
	netRoomId = undefined;
	netLastRoomJson = '';
	for (const connection of netConnections.values())
		api.networkingSockets.closeConnection(connection, 0, 'left lobby', false);
	netConnections.clear();
	api.matchmaking.leaveLobby(id);
	emitNet({ type: 'room', room: null });
}

function requireNetRoom(): string {
	if (!netRoomId) throw new Error('Not in a Steam lobby.');
	return netRoomId;
}

export async function steamNetSetRoomData(patch: Record<string, string | null>): Promise<void> {
	const id = requireNetRoom();
	for (const [key, value] of Object.entries(patch)) {
		const ok =
			value === null
				? netApi().matchmaking.deleteLobbyData(id, key)
				: netApi().matchmaking.setLobbyData(id, key, value);
		if (!ok) throw new Error(`Steam rejected lobby data "${key}" (only the lobby owner may write it).`);
	}
}

export async function steamNetSetSelfData(patch: Record<string, string | null>): Promise<void> {
	const id = requireNetRoom();
	const self = netSelf();
	const keys = new Set(memberKeys(id, self.id));
	for (const [key, value] of Object.entries(patch)) {
		if (key === NET_KEYS) throw new Error('Reserved Steam member-data key.');
		if (value === null) keys.delete(key);
		else keys.add(key);
		netApi().matchmaking.setLobbyMemberData(id, key, value ?? '');
	}
	netApi().matchmaking.setLobbyMemberData(id, NET_KEYS, JSON.stringify([...keys].sort()));
}

export async function steamNetSetJoinable(joinable: boolean): Promise<void> {
	const id = requireNetRoom();
	if (!netApi().matchmaking.setLobbyJoinable(id, joinable))
		throw new Error('Steam rejected the lobby joinability change.');
	await steamNetSetRoomData({ [NET_JOINABLE]: joinable ? 'true' : 'false' });
}

export async function steamNetTransferHost(peer: string): Promise<void> {
	const id = requireNetRoom();
	if (!netApi().matchmaking.setLobbyOwner(id, peer)) throw new Error('Steam rejected the host transfer.');
}

export async function steamNetInvite(peer?: string): Promise<string | null> {
	const id = requireNetRoom();
	if (!peer) {
		netApi().overlay.activateGameOverlayInviteDialog(id);
		return null;
	}
	if (!netApi().matchmaking.inviteUserToLobby(id, peer)) throw new Error('Steam could not send the lobby invite.');
	return null;
}

export async function steamNetSend(to: string | 'all', ch: number, data: number[], mode: SteamNetMode): Promise<void> {
	const room = readNetRoom(requireNetRoom());
	if (!Number.isInteger(ch) || ch < 0 || ch > 255) throw new Error('Invalid Steam channel.');
	if (
		!Array.isArray(data) ||
		data.length > NET_MAX_BYTES ||
		data.some((b) => !Number.isInteger(b) || b < 0 || b > 255)
	)
		throw new Error(`Steam messages are limited to ${NET_MAX_BYTES} bytes.`);
	const self = netSelf();
	const targets = to === 'all' ? room.members.map((member) => member.id).filter((id) => id !== self.id) : [to];
	const bytes = Buffer.from([ch, ...data]);
	for (const peer of targets) {
		const connection = netConnections.get(peer);
		if (connection === undefined) throw new Error(`Steam P2P connection to ${peer} is not ready.`);
		const result =
			mode === 'reliable'
				? netApi().networkingSockets.sendReliable(connection, bytes)
				: netApi().networkingSockets.sendUnreliable(connection, bytes);
		if (!result.success) throw new Error(`Steam could not queue a ${mode} message to ${peer}.`);
	}
}

function shutdownSteamNet(clearSink = true): void {
	unregisterLobbyJoinCallback();
	if (netPump) clearInterval(netPump);
	netPump = undefined;
	netRequestOff?.();
	netRequestOff = undefined;
	netStateOff?.();
	netStateOff = undefined;
	const steam = api;
	if (steam) {
		for (const connection of netConnections.values())
			safe(() => steam.networkingSockets.closeConnection(connection, 0, 'shutdown', false), false);
		if (netPollGroup !== undefined) safe(() => steam.networkingSockets.destroyPollGroup(netPollGroup!), false);
		if (netListenSocket !== undefined)
			safe(() => steam.networkingSockets.closeListenSocket(netListenSocket!), false);
	}
	netConnections.clear();
	netPollGroup = undefined;
	netListenSocket = undefined;
	netRoomId = undefined;
	pendingLobbyJoin = undefined;
	netLastRoomJson = '';
	if (clearSink) netEventSink = undefined;
}
