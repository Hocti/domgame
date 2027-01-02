// Steam wiring for this shell. All Steam *behaviour* lives in the `steam_api` package
// (steam_api/node — the only module in the workspace that requires steamworks-ffi-node);
// this file does the three things a shell is allowed to do: init the platform service at
// startup, bridge it to the renderer over ipc, and shut it down on quit.
//
// Keeping it declarative is the point — a second game, or a different electron app, gets the
// same Steam integration by depending on `steam_api` and forwarding the same IPC surface.
import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import {
	initSteam,
	shutdownSteam,
	initSteamGamepads,
	readSteamGamepads,
	rumbleSteamGamepad,
	writeSteamInputLayout,
	querySteam,
	cloudRead,
	cloudWrite,
	unlockAchievement,
	clearAchievement,
	setStat,
	storeStats,
	setSteamNetEventSink,
	steamNetInit,
	steamNetListRooms,
	steamNetGetRoom,
	steamNetCreateRoom,
	steamNetJoinRoom,
	steamNetLeaveRoom,
	steamNetSetRoomData,
	steamNetSetSelfData,
	steamNetSetJoinable,
	steamNetTransferHost,
	steamNetInvite,
	steamNetTakeJoinRequest,
	steamNetSend,
	type SteamInitResult,
	type SteamManifest,
} from 'steam_api/node';
import { env, envInt } from './env';

const DEBUG = !app.isPackaged;
const debugLog = (...a: unknown[]): void => {
	if (DEBUG) console.log('[shell-steam]', ...a);
};

/** SpaceWar — Valve's public test appid, used when STEAM_APP_ID is unset. */
const DEFAULT_APP_ID = 480;

export type SteamContext = SteamInitResult & { gamepads: boolean };

/** The appid the SDK inits with: STEAM_APP_ID (process env or .env) → 480. */
export function steamAppId(): number {
	return envInt('STEAM_APP_ID', DEFAULT_APP_ID);
}

/**
 * Where Valve's redistributables live — the folder that contains `redistributable_bin/`.
 *
 * steamworks-ffi-node loads `steam_api64.dll` / `libsteam_api.dylib` / `libsteam_api.so`
 * through FFI and, unlike steamworks.js, ships **no copy of its own**: Valve's licence
 * forbids redistributing them on npm. So they have to come from this repo (dev) or from the
 * packaged app's resources (shipping), and the path has to be explicit in the packaged case
 * because the SDK's own search starts at `process.cwd()` — wherever the player launched from.
 *
 * `STEAMWORKS_SDK_PATH` (process env or .env) overrides both.
 */
function steamSdkPath(): string | undefined {
	const override = env('STEAMWORKS_SDK_PATH');
	if (override) return path.resolve(override);
	if (app.isPackaged) return path.join(process.resourcesPath, 'steamworks_sdk');
	// Unpackaged: let the SDK's own search find `<repo>/steamworks_sdk` from cwd. Returning
	// undefined keeps a dev run working whether it starts in the shell or at the repo root.
	return undefined;
}

/**
 * Init the SDK and register the ipc handlers the renderer's `window.__STEAM_API__` calls.
 * Never throws: no Steam client, no SDK redistributable, wrong appid — all degrade to a
 * plain electron launch, and the game sees `{ available: false }`.
 *
 * `restartIfNecessary` is off here on purpose: in dev it would kill the vite session and
 * relaunch the *installed* copy. Turn it on for a shipping build (see README).
 */
export function initSteamShell(appId: number = steamAppId()): SteamContext {
	// resolveFrom: steamworks-ffi-node is *this app's* optional dependency, so pnpm links it
	// under apps/shell-steam/node_modules and nowhere else — steam_api cannot see it from its
	// own tree and has to be told where to look. Without this the SDK never loads and the game
	// runs as a plain electron app with `{ available: false }` and no explanation.
	const ctx = initSteam({
		appId,
		log: debugLog,
		restartIfNecessary: false,
		resolveFrom: __dirname,
		sdkPath: steamSdkPath(),
	});

	// SteamAPI_Shutdown, and stop the callback pump steam_api started. Steam's async results
	// (workshop queries today, P2P connections later) only arrive while that pump runs, so it
	// has to outlive startup — and be stopped deliberately.
	app.on('before-quit', shutdownSteam);

	const gamepads = ctx.available && startSteamGamepads(ctx.appId);
	if (gamepads) {
		ipcMain.handle('steam:gamepads', () => readSteamGamepads());
		ipcMain.handle('steam:gamepad-rumble', (_event, handle: unknown, ...args: unknown[]) => {
			if (
				typeof handle !== 'string' ||
				args.length !== 4 ||
				!args.every((arg) => typeof arg === 'number' && Number.isFinite(arg))
			)
				return 'preempted';
			const [duration, delay, strong, weak] = args as number[];
			return rumbleSteamGamepad(handle, duration, delay, strong, weak);
		});
	}

	// One round trip per game start; the renderer sends what it has (DLC ids, achievement
	// API names, its cloud save file) because the SDK can only answer about names it is given.
	ipcMain.handle('steam:query', (_e, manifest: unknown) => querySteam(sanitiseManifest(manifest)));

	ipcMain.handle('steam:cloud-read', (_e, name: unknown) => (typeof name === 'string' ? cloudRead(name) : null));
	ipcMain.handle('steam:cloud-write', (_e, name: unknown, content: unknown) =>
		typeof name === 'string' && typeof content === 'string' ? cloudWrite(name, content) : false
	);
	ipcMain.handle('steam:achievement-unlock', (_e, name: unknown) =>
		typeof name === 'string' ? unlockAchievement(name) : false
	);
	ipcMain.handle('steam:achievement-clear', (_e, name: unknown) =>
		typeof name === 'string' ? clearAchievement(name) : false
	);
	ipcMain.handle('steam:stat-set', (_e, name: unknown, value: unknown) =>
		typeof name === 'string' && typeof value === 'number' ? setStat(name, value) : false
	);
	ipcMain.handle('steam:stats-store', () => storeStats());

	// Networking stays in steam_api/node with the FFI and callback pump. This shell merely
	// gives its one renderer a typed IPC doorway and forwards pushed lobby/P2P events.
	setSteamNetEventSink((event) => {
		const windows = BrowserWindow.getAllWindows();
		for (const window of windows) window.webContents.send('steam:net-event', event);
	});
	ipcMain.handle('steam:net-init', () => steamNetInit());
	ipcMain.handle('steam:net-list', (_e, raw: unknown) => steamNetListRooms({ protocol: sanitiseProtocol(raw) }));
	ipcMain.handle('steam:net-room', (_e, id: unknown) =>
		typeof id === 'string' ? steamNetGetRoom(id) : Promise.reject(new Error('Invalid Steam lobby id.'))
	);
	ipcMain.handle('steam:net-create', (_e, raw: unknown) => steamNetCreateRoom(sanitiseNetCreate(raw)));
	ipcMain.handle('steam:net-join', (_e, id: unknown) =>
		typeof id === 'string' ? steamNetJoinRoom(id) : Promise.reject(new Error('Invalid Steam lobby id.'))
	);
	ipcMain.handle('steam:net-leave', () => steamNetLeaveRoom());
	ipcMain.handle('steam:net-room-data', (_e, patch: unknown) => steamNetSetRoomData(sanitisePatch(patch)));
	ipcMain.handle('steam:net-self-data', (_e, patch: unknown) => steamNetSetSelfData(sanitisePatch(patch)));
	ipcMain.handle('steam:net-joinable', (_e, joinable: unknown) =>
		typeof joinable === 'boolean'
			? steamNetSetJoinable(joinable)
			: Promise.reject(new Error('Invalid joinable flag.'))
	);
	ipcMain.handle('steam:net-transfer-host', (_e, id: unknown) =>
		typeof id === 'string' ? steamNetTransferHost(id) : Promise.reject(new Error('Invalid Steam peer id.'))
	);
	ipcMain.handle('steam:net-invite', (_e, id: unknown) =>
		id === undefined || typeof id === 'string'
			? steamNetInvite(id)
			: Promise.reject(new Error('Invalid Steam peer id.'))
	);
	ipcMain.handle('steam:net-take-join-request', () => steamNetTakeJoinRequest());
	ipcMain.handle('steam:net-send', (_e, to: unknown, ch: unknown, bytes: unknown, mode: unknown) =>
		typeof to === 'string' &&
		typeof ch === 'number' &&
		Array.isArray(bytes) &&
		(mode === 'reliable' || mode === 'unreliable')
			? steamNetSend(to, ch, bytes, mode)
			: Promise.reject(new Error('Invalid Steam message.'))
	);

	return { ...ctx, gamepads };
}

function startSteamGamepads(appId: number): boolean {
	try {
		const manifest = app.isPackaged
			? path.join(process.resourcesPath, 'steam-input', 'manifest.vdf')
			: writeSteamInputLayout(path.join(app.getPath('userData'), 'steam-input', String(appId)));
		return initSteamGamepads(manifest);
	} catch (error) {
		debugLog('Steam Input layout unavailable:', error);
		return false;
	}
}

function sanitisePatch(raw: unknown): Record<string, string | null> {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid Steam data patch.');
	const out: Record<string, string | null> = {};
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		if (
			!key ||
			key.length > 255 ||
			(typeof value !== 'string' && value !== null) ||
			(typeof value === 'string' && value.length > 8192)
		)
			throw new Error('Invalid Steam data patch.');
		out[key] = value;
	}
	return out;
}

/**
 * The game's lobby protocol tag from `{ protocol }`, or undefined for the bridge's default. It
 * becomes a Steam lobby data value and a list filter, so it obeys the same limits as one.
 */
function sanitiseProtocol(raw: unknown): string | undefined {
	if (raw === undefined || raw === null) return undefined;
	if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid Steam lobby options.');
	const protocol = (raw as Record<string, unknown>).protocol;
	if (protocol === undefined) return undefined;
	if (typeof protocol !== 'string' || !protocol || protocol.length > 255)
		throw new Error('Invalid Steam lobby protocol.');
	return protocol;
}

function sanitiseNetCreate(raw: unknown): {
	name: string;
	maxMembers: number;
	visibility: 'public' | 'friends' | 'private';
	data: Record<string, string>;
	protocol?: string;
} {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid Steam lobby options.');
	const opts = raw as Record<string, unknown>;
	if (
		typeof opts.name !== 'string' ||
		typeof opts.maxMembers !== 'number' ||
		(opts.visibility !== 'public' && opts.visibility !== 'friends' && opts.visibility !== 'private')
	)
		throw new Error('Invalid Steam lobby options.');
	const data = sanitisePatch(opts.data);
	if (Object.values(data).some((value) => value === null))
		throw new Error('Steam lobby creation data cannot delete a key.');
	return {
		name: opts.name,
		maxMembers: opts.maxMembers,
		visibility: opts.visibility,
		data: data as Record<string, string>,
		protocol: sanitiseProtocol(opts),
	};
}

/** Renderer input is untrusted: keep only the fields (and types) the manifest declares. */
function sanitiseManifest(raw: unknown): SteamManifest {
	const m = (raw ?? {}) as Record<string, unknown>;
	const strings = (v: unknown): string[] =>
		Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
	return {
		dlc: Array.isArray(m.dlc)
			? m.dlc
					.filter(
						(d): d is { id: number; name?: string } => !!d && typeof (d as { id?: unknown }).id === 'number'
					)
					.map((d) => ({ id: d.id, name: typeof d.name === 'string' ? d.name : undefined }))
			: [],
		achievements: strings(m.achievements),
		stats: strings(m.stats),
		cloudSaveFile: typeof m.cloudSaveFile === 'string' ? m.cloudSaveFile : undefined,
		workshopCatalog: m.workshopCatalog === true,
	};
}
