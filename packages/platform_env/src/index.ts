// Environment detection for the game template. a game must go through this —
// it never reads window.__SHELL__ (or other shell concepts) directly.

export type ShellTarget = 'web' | 'pwa' | 'electron' | 'steam';

const override: { target?: ShellTarget; touch?: boolean } = {};

/** Test / simulation override (session-scoped). Pass `undefined` for a field to clear it. */
export function overridePlatform(patch: Partial<{ target: ShellTarget; touch: boolean }>): void {
	if ('target' in patch) override.target = patch.target;
	if ('touch' in patch) override.touch = patch.touch;
}

function readShell(): ShellTarget | undefined {
	const s = typeof window !== 'undefined' ? (window as { __SHELL__?: string }).__SHELL__ : undefined;
	if (s === 'web' || s === 'pwa' || s === 'electron' || s === 'steam') return s;
	return undefined;
}

function mm(query: string): boolean {
	try {
		return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches;
	} catch {
		return false;
	}
}

export function isStandalonePWA(): boolean {
	return mm('(display-mode: standalone)');
}

/**
 * Which shell we run in. Priority: explicit override → window.__SHELL__ (set by the shell)
 * → heuristics (standalone display-mode ⇒ pwa, otherwise web).
 */
export function detectTarget(): ShellTarget {
	if (override.target) return override.target;
	const shell = readShell();
	if (shell) return shell;
	if (isStandalonePWA()) return 'pwa';
	return 'web';
}

export function isElectron(): boolean {
	const t = detectTarget();
	return t === 'electron' || t === 'steam';
}

export function isSteam(): boolean {
	return detectTarget() === 'steam';
}

export function isTouchDevice(): boolean {
	if (override.touch !== undefined) return override.touch;
	if (mm('(pointer: coarse)')) return true;
	return typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;
}

/**
 * A phone or tablet — iOS/iPadOS/Android — as opposed to a desktop that merely has a
 * touchscreen. Ask this (not `isTouchDevice()`) for things that only make sense with no
 * keyboard in the room, like offering the on-screen pad as *the* way to play.
 *
 * iPadOS reports itself as "Macintosh", so it is recognised the only way it can be: a Mac
 * that reports touch points is an iPad.
 */
export function isMobileDevice(): boolean {
	if (override.touch === false) return false;
	if (typeof navigator === 'undefined') return false;
	const ua = navigator.userAgent ?? '';
	if (/Android|iPhone|iPod|iPad/i.test(ua)) return true;
	const iPadOS = /Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
	return iPadOS && isTouchDevice();
}

//quitting=====================================================================

/** Electron reports the OS preference even when Chromium ships only English locale data. */
export function systemLanguage(): string | undefined {
	return typeof window === 'undefined'
		? undefined
		: (window as { __SHELL_API__?: ShellApi }).__SHELL_API__?.systemLanguage || undefined;
}

type ShellApi = {
	systemLanguage?: string;
	quit?: () => void;
	openExternal?: (url: string) => void;
	display?: DisplayApi;
	dev?: DevApi;
	lobbyServer?: LobbyServerApi;
};

function shellApi(): ShellApi | undefined {
	return typeof window !== 'undefined' ? (window as { __SHELL_API__?: ShellApi }).__SHELL_API__ : undefined;
}

/**
 * True when the shell can actually close the app — i.e. an electron preload exposed
 * window.__SHELL_API__.quit. A browser tab can't, so a web build must not offer an Exit
 * button; the game asks this rather than assuming from detectTarget().
 */
export function canQuitApp(): boolean {
	return typeof shellApi()?.quit === 'function';
}

/** Ask the shell to close the app. No-op where that isn't possible (web/pwa). */
export function quitApp(): void {
	shellApi()?.quit?.();
}

/**
 * Open a URL in the user's normal browser. Native shells provide this through their main
 * process, which uses Electron's shell.openExternal rather than making an Electron popup.
 * Web/PWA retains the normal new-tab fallback.
 */
export function openExternal(url: string): void {
	const api = shellApi();
	if (typeof api?.openExternal === 'function') {
		api.openExternal(url);
		return;
	}
	window.open(url, '_blank', 'noopener,noreferrer');
}

//hosting a lobby===============================================================
//
// A desktop shell carries a node runtime, so it can run the lobby server itself and let other
// players connect straight to it — no relay to deploy, and a LAN game with the internet
// unplugged. A browser tab cannot, which is the whole reason this is a capability question and
// not a `detectTarget()` one: the game asks whether it *can* host and offers the option only
// where the answer is yes, exactly as it does for Exit.

export type LobbyHostOpts = {
	/** Accept players from outside this machine. False binds loopback only — no firewall prompt. */
	lan?: boolean;
	/** `0` (the default) takes any free port, so two copies of the game can both host. */
	port?: number;
	maxMembers?: number;
	/**
	 * Carry exactly one room — what a game hosting its own match wants, and the default.
	 *
	 * With it, there is nothing to browse: whoever connects finds the only room there is and goes
	 * straight into it, and nobody who reaches the port can open a second one beside it. Pass
	 * `false` to run a general-purpose relay from inside the app instead.
	 */
	singleRoom?: boolean;
};

/**
 * Null when nothing is being hosted right now.
 *
 * `url` is always something this machine can connect to; `lanUrl` is the one to *read out to
 * another player*, and is null when the server is bound to loopback or when no address could be
 * found. They are separate because `ws://0.0.0.0:54123` — which is what binding widely produces —
 * is a valid bind and a useless thing to tell a friend.
 */
export type LobbyHostStatus = { url: string; lanUrl: string | null; port: number; lan: boolean } | null;

type LobbyServerApi = {
	start: (opts: LobbyHostOpts) => Promise<LobbyHostStatus>;
	stop: () => Promise<void>;
	status: () => LobbyHostStatus;
};

/** True where this build can host a lobby itself. Electron shells only. */
export function canHostLobby(): boolean {
	return typeof shellApi()?.lobbyServer?.start === 'function';
}

/**
 * Start hosting, or return the running server unchanged. Resolves to null where hosting is
 * impossible or the server failed to bind — "you cannot host from here" is something the UI shows,
 * not an exception it catches.
 */
export async function hostLobby(opts: LobbyHostOpts = {}): Promise<LobbyHostStatus> {
	const api = shellApi()?.lobbyServer;
	if (!api) return null;
	try {
		return await api.start(opts);
	} catch {
		return null;
	}
}

export async function stopHostingLobby(): Promise<void> {
	await shellApi()?.lobbyServer?.stop?.();
}

/** Synchronous, so a screen can read it while rendering. */
export function hostedLobby(): LobbyHostStatus {
	try {
		return shellApi()?.lobbyServer?.status?.() ?? null;
	} catch {
		return null;
	}
}

export type SteamInfo = {
	/** true only when the steam shell actually managed to init the Steam SDK. */
	available: boolean;
	/** appid the shell inited with (480 = SpaceWar dev default); 0 when unknown. */
	appId?: number;
	playerName?: string;
	/** 64-bit steam id as a decimal string (bigint doesn't survive contextBridge). */
	steamId?: string;
};

/**
 * Steam client info, if the steam shell managed to init the Steam SDK.
 * The shell's preload exposes it on window.__STEAM__; every other environment
 * (web/pwa/plain electron/steam-without-client) reports { available: false }.
 *
 * This is the *env probe* — "are we on Steam, and who is signed in" — and nothing more.
 * For anything else Steam (ownership, DLC, achievements, workshop, cloud saves, the
 * player's avatar) use the **`steam_api`** package, which owns that whole surface and
 * exports the same `steamInfo()` reading the same global.
 */
export function steamInfo(): SteamInfo {
	const s = typeof window !== 'undefined' ? (window as { __STEAM__?: SteamInfo }).__STEAM__ : undefined;
	if (s && typeof s.available === 'boolean') return s;
	return { available: false };
}

//display / window==============================================================
// Only a native shell can answer these (how many monitors there are, what the window size
// really is, whether the GPU is v-syncing). An electron preload exposes them as
// window.__SHELL_API__.display; web/pwa has none, so hasDisplayControl() is false there and a
// game hides its display options rather than offering something that cannot work.
// Everything below is *window* control — the game never resizes a monitor's mode.

export type DisplayInfo = {
	/** OS/electron screen id — stable while the app runs; persist it to reopen on this screen. */
	id: number;
	/**
	 * Name the OS gives the monitor ("DELL U2720Q", "Built-in Retina Display"), or `''` when it
	 * reports none. The fallback text is the game's to choose — only it can translate one.
	 */
	label: string;
	/** logical (DIP) size of the screen */
	width: number;
	height: number;
	/**
	 * The part of the screen a window may cover (the screen less a taskbar or dock), in DIP. A
	 * window's size is measured against this; `width`/`height` are what fullscreen fills.
	 */
	workWidth: number;
	workHeight: number;
	/** Hz, 0 when the OS doesn't report it */
	refreshRate: number;
	scaleFactor: number;
	primary: boolean;
};

/**
 * The shapes the shell's window is allowed to take. The shell owns this rule — it is the half
 * that has to enforce it when the player drags a corner — and reports it so the game can stop
 * offering sizes the window could never actually adopt.
 *
 * Aspect is width/height: `minAspect` is the *tallest* window allowed, `maxAspect` the widest.
 * `aspects` is the stronger statement, and the one a modern shell makes: not a band but a short
 * list of exact shapes (4:3, 16:10, 16:9, 21:9), because a drag snaps to the nearest of them
 * rather than anywhere between the two ends. Absent from a shell that only enforces the band.
 */
export type WindowShape = {
	minWidth: number;
	minHeight: number;
	minAspect: number;
	maxAspect: number;
	/** The exact shapes allowed, narrowest first. Absent = anything inside min/maxAspect. */
	aspects?: readonly number[];
};

export type DisplayState = {
	displays: DisplayInfo[];
	/** id of the screen the window is currently on */
	currentDisplayId: number;
	fullscreen: boolean;
	/** current window *content* size in DIP */
	windowSize: [number, number];
	/**
	 * V-sync actually in force this session. It is a GPU switch read while the process starts,
	 * so only a restart can change it — `vsyncPending` is what the next launch will use.
	 */
	vsync: boolean;
	vsyncPending: boolean;
	/** Size/aspect limits the shell enforces on the window. Absent when the shell has none. */
	windowShape?: WindowShape;
	/**
	 * May the app put its own window somewhere — i.e. does `moveToDisplay` do anything? False
	 * under Wayland, where the protocol has no "put yourself at x,y" and the compositor ignores
	 * the request. Absent = yes (a shell that doesn't report it, or nothing to move at all).
	 * Resizing is a separate question and stays allowed either way.
	 */
	canPlaceWindow?: boolean;
};

type DisplayApi = {
	state(): DisplayState;
	onChange(cb: (s: DisplayState) => void): () => void;
	setWindowSize(w: number, h: number): void;
	setFullscreen(on: boolean): void;
	moveToDisplay(id: number): void;
	setVsync(on: boolean): void;
};

function displayApi(): DisplayApi | undefined {
	return shellApi()?.display;
}

/**
 * True when the shell can control the window/screen — i.e. an electron (or steam) shell that
 * actually answered. A shell whose bridge is present but silent counts as no control, so the
 * game hides the same rows it hides on web rather than offering ones that would do nothing.
 */
export function hasDisplayControl(): boolean {
	return !!displayState();
}

/** Current screens + window state, or undefined where the shell can't tell us (web/pwa). */
export function displayState(): DisplayState | undefined {
	try {
		const s = displayApi()?.state();
		return s && Array.isArray(s.displays) ? s : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Watch screens being plugged/unplugged, the window being moved, resized or made fullscreen
 * (including by the shell's own Alt+Enter). Returns an unsubscribe function; a no-op where
 * there is no display control.
 */
export function onDisplayChange(cb: (s: DisplayState) => void): () => void {
	return displayApi()?.onChange(cb) ?? (() => {});
}

/**
 * Size/aspect limits the shell puts on its window, or undefined where nothing constrains it
 * (web/pwa, or a shell that doesn't report any).
 */
export function windowShape(): WindowShape | undefined {
	return displayState()?.windowShape;
}

/**
 * Could the window actually take this size? False for anything the shell would snap away from
 * (too small, too tall, too wide) — ask before *offering* a size, so the player is never given
 * a choice the window will silently refuse. Always true where nothing constrains the window.
 */
export function fitsWindowShape(w: number, h: number): boolean {
	const s = windowShape();
	if (!s) return true;
	if (w < s.minWidth || h < s.minHeight) return false;
	const aspect = w / h;
	// Half a pixel of slack, in both readings. A shape list is exact, but the sizes measured
	// against it are whole pixels — 1422x800 *is* the shell's own 16:9 minimum and must not fail
	// a float compare against 1.7777…; and 1280x800 is exactly 16:10 for the band reading.
	if (s.aspects?.length) return s.aspects.some((a) => Math.abs(w - h * a) <= 0.5 + a / 2);
	return aspect >= s.minAspect - 1e-6 && aspect <= s.maxAspect + 1e-6;
}

/**
 * Resize the window's content area. Ignored on web, and while the window is fullscreen. The
 * shell may snap the result to its `windowShape()`, so read the size back from `displayState()`
 * rather than assuming the request was taken literally.
 */
export function setWindowSize(w: number, h: number): void {
	displayApi()?.setWindowSize(w, h);
}

/**
 * Can the window be moved to another screen at all? Ask before *offering* a screen row: under
 * Wayland the answer is no — the compositor places windows, an app may not — and `moveToDisplay`
 * there is accepted and then does nothing, which reads as a broken setting rather than a missing
 * one. True where there is no shell to ask (web), where the row is dropped for its own reasons.
 */
export function canPlaceWindow(): boolean {
	return displayState()?.canPlaceWindow !== false;
}

/** Move the window to the screen with this id (see DisplayInfo.id). Ignored on web. */
export function moveToDisplay(id: number): void {
	displayApi()?.moveToDisplay(id);
}

/**
 * Ask for v-sync on/off. Takes effect on the **next launch** (chromium reads the switch while
 * starting), so a UI offering this must say so — compare `vsync` with `vsyncPending`.
 */
export function setVsync(on: boolean): void {
	displayApi()?.setVsync(on);
}

/**
 * Fullscreen, whichever way this platform does it: the native window under electron/steam
 * (so the shell's Alt+Enter and this agree), the Fullscreen API on web/pwa.
 */
export function isFullscreen(): boolean {
	const s = displayState();
	if (s) return s.fullscreen;
	return typeof document !== 'undefined' && !!document.fullscreenElement;
}

/**
 * Enter/leave fullscreen. On web this needs a user gesture — call it from the click/keypress
 * that asked for it, and treat a refusal as "still windowed" (onFullscreenChange never fires).
 */
export function setFullscreen(on: boolean): void {
	const api = displayApi();
	if (api) {
		api.setFullscreen(on);
		return;
	}
	if (typeof document === 'undefined') return;
	if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
	else if (!on && document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}

/**
 * Fires whenever fullscreen changes — including changes we did not ask for (Esc, F11,
 * Alt+Enter, the OS). Returns an unsubscribe function.
 */
export function onFullscreenChange(cb: (on: boolean) => void): () => void {
	const api = displayApi();
	if (api) {
		let last = isFullscreen();
		return api.onChange((s) => {
			if (s.fullscreen !== last) {
				last = s.fullscreen;
				cb(s.fullscreen);
			}
		});
	}
	if (typeof document === 'undefined') return () => {};
	const onChange = () => cb(!!document.fullscreenElement);
	document.addEventListener('fullscreenchange', onChange);
	return () => document.removeEventListener('fullscreenchange', onChange);
}

//dev menu======================================================================
// A development build gets an extra surface for the things only a developer needs: dumping
// state, resetting settings, opening the inspector. *Where* that surface is drawn differs per
// shell — electron has a real menu bar (dev builds only; a packaged game has none), web has the
// game's own F9 dev panel — but the commands themselves belong to the game and are identical in
// both. So the game declares them once, here, and each shell renders them its own way.

export type DevMenuItem = {
	/** stable id the shell echoes back when the player picks it */
	id: string;
	label: string;
	/** submenu / section to file it under; items without one sit at the top level */
	group?: string;
	/** shown as a checkbox when set; the game re-declares the list to update it */
	checked?: boolean;
};

type DevApi = {
	/** true in an unpackaged (development) shell — the only place the menu exists */
	isDev?: boolean;
	setMenu?: (items: DevMenuItem[]) => void;
	onCommand?: (cb: (id: string) => void) => () => void;
};

function devApi(): DevApi | undefined {
	return shellApi()?.dev;
}

/**
 * True in a development build of a native shell — an unpackaged electron/steam run. False in a
 * packaged game (the player must never see dev tooling) and on web, where dev-ness is the
 * bundler's business (`import.meta.env.DEV`) and the game answers it for itself.
 */
export function isDevShell(): boolean {
	return devApi()?.isDev === true;
}

/**
 * A development build, on any target: `isDevShell()` under a native shell, `import.meta.env.DEV`
 * on web. A game gates every dev-only surface (shortcuts, debug overlays, editable state) on
 * this — none of it may exist for a player, and a packaged build must answer `false` here.
 */
export function isDevMode(): boolean {
	return isDevShell() || viteDev();
}

function viteDev(): boolean {
	try {
		// `import.meta.env` exists under Vite; typeof-guarded for any consumer that is not it.
		return (import.meta as { env?: { DEV?: boolean } }).env?.DEV ?? false;
	} catch {
		return false;
	}
}

/**
 * Hand the shell the game's dev commands so it can draw them in its own menu. Call it again
 * with the full list whenever a `checked` flag changes — the shell rebuilds from what it is
 * given. A no-op where the shell has no menu (web/pwa, packaged builds), so the game can call
 * it unconditionally and let its own dev panel render the same list.
 */
export function setDevMenu(items: DevMenuItem[]): void {
	devApi()?.setMenu?.(items);
}

/**
 * Run `cb` when a dev command is picked from the shell's menu. Returns an unsubscribe function;
 * a no-op where there is no shell menu — there the game's dev panel invokes commands directly.
 */
export function onDevCommand(cb: (id: string) => void): () => void {
	return devApi()?.onCommand?.(cb) ?? (() => {});
}

//video controller===============================================================
// Composed on top of the display primitives above — see videoController.ts.
export { makeVideoController } from './videoController';
export type { VideoSettings, VideoStore, VideoControllerOptions } from './videoController';

//window size / shape============================================================
// "How much of the screen, and what shape" — the arithmetic behind a settings panel that offers
// a percentage and an aspect instead of a list of resolutions. See windowScale.ts.
export {
	ASPECT_KEYS,
	ASPECT_RATIOS,
	CUSTOM_ASPECT,
	PERCENT_STEP,
	aspectChoices,
	fullSizeFor,
	matchedAspectKey,
	minPercent,
	minSizeFor,
	nearestAspectKey,
	percentOfScreen,
	ratioOf,
	sizeAtPercent,
	type AspectChoice,
	type AspectKey,
	type ScreenSize,
} from './windowScale';

//runtime assets=================================================================
// Listing a folder of files the game loads by path — a generated manifest in a browser, the
// live filesystem in a desktop shell. `loadAssets()` is awaited by every game before it builds
// any UI, so `assets()` is synchronous everywhere afterwards. See assets.ts.
export {
	assetUrl,
	assets,
	assetsBaseUrl,
	assetsIfReady,
	createAssetManager,
	hasLiveFileListing,
	loadAssets,
	openAssetDir,
	resetAssets,
	type FilesApi,
} from './assets';
export type { AssetGroup, Requirements, Resource, Progress as AssetProgress } from '@hocti/domgame-assets';
export type { DirChange, DirList, FileEntry, ListOptions } from 'webdirlist';
