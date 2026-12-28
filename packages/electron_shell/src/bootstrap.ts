// Booting an electron shell: the window, the dev tooling and the app lifecycle — everything
// that belongs in every Electron-based shell.
//
// A shell's own main.ts adds only platform-specific work; shell-steam inits Steamworks and passes
// the result down to its preload through argv.
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { applyGpuPrefs, initDisplay } from './display';
import { initDevMenu } from './devMenu';
import { initFileBridge, resolveAssetsDir, watchFileRoots } from './fileBridge';
import { initLobbyServer } from './lobbyServer';
import { openRemoteDevLauncher } from './remoteDevLauncher';
import { WINDOW_SHAPE } from './windowShape';

export type ShellBootOptions = {
	/** absolute path to this shell's compiled preload.js */
	preload: string;
	/**
	 * Absolute path to the built renderer entry, loaded over file:// when there is no dev server.
	 * A promise for the same reason as `gameAssetsDir`.
	 */
	indexHtml: string | Promise<string>;
	/** extra argv the preload should see (shell-steam passes its Steam context this way) */
	extraArguments?: string[];
	/**
	 * The mounted game's own `<game>/assets/` directory, used in an unpackaged run so an edit is
	 * live with no build step. A promise is fine (and expected — only `gameResolve` knows which
	 * game is mounted, and it is ESM). A packaged app ignores this and reads its own `dist/assets`
	 * — see `resolveAssetsDir`.
	 */
	gameAssetsDir?: string | Promise<string | undefined>;
};

// `pnpm dev` starts a vite dev server and passes its URL here (an argv flag rather than an
// env var so it behaves the same under cmd.exe). Two things follow from loading the URL
// instead of the built file://:
//   - DevTools open automatically, and the sources are real TypeScript;
//   - the dev server applies the "development" export condition, so controlwrap / domgameui /
//     game resolve to their src/ — exactly what shell-web dev does. A file:// build resolves
//     them to their dist/ bundles, so a stale dist made the shells behave differently from
//     shell-web. Debug here and every shell runs identical code.
const DEV_SERVER_FLAG = '--dev-server=';
const REMOTE_DEV_MARKER = 'remote-dev-shell.json';

function devServerUrl(): string | undefined {
	return process.argv.find((a) => a.startsWith(DEV_SERVER_FLAG))?.slice(DEV_SERVER_FLAG.length);
}

/** True only for the separately-packaged Remote Dev shell (or an explicit CLI test run). */
function isRemoteDevShell(): boolean {
	return (
		process.argv.includes('--remote-dev') ||
		(app.isPackaged && existsSync(path.join(process.resourcesPath, REMOTE_DEV_MARKER)))
	);
}

/**
 * Vite's development certificate is intentionally self-signed. A Remote Dev build already
 * trusts the chosen server's renderer code, so accept that certificate for that one host/port
 * only; no other HTTPS destination inherits the exception.
 */
function trustRemoteDevCertificate(serverUrl: string): void {
	const server = new URL(serverUrl);
	if (server.protocol !== 'https:') return;
	app.on('certificate-error', (event, _contents, url, _error, _certificate, callback) => {
		try {
			const requested = new URL(url);
			if (
				(requested.protocol === 'https:' || requested.protocol === 'wss:') &&
				requested.hostname === server.hostname &&
				requested.port === server.port
			) {
				event.preventDefault();
				callback(true);
				return;
			}
		} catch {
			// Fall through and let Electron reject an invalid certificate normally.
		}
		callback(false);
	});
}

// What the *page* prints, printed here too — and DevTools opened — for every unpackaged run,
// not only the dev-server one. `pnpm build` + `pnpm start` (and `dev:file`) load the built page
// over file:// with no window to read, so a game that logs its startup checks (Steam ownership,
// DLC, achievements, cloud) was logging them into a console nobody could open. Both are off in a
// packaged build, where the player is not meant to see either.
const LEVELS = ['debug', 'log', 'warn', 'error'];

function attachDevTools(win: BrowserWindow, developerMode: boolean): void {
	if (!developerMode) return;
	win.webContents.openDevTools({ mode: 'detach' });
	// console.group/groupCollapsed are not forwarded by chromium — only the lines inside them
	// are, so a grouped report arrives here flattened rather than not at all.
	win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
		const where = sourceId ? ` (${sourceId.split('/').pop()}:${line})` : '';
		console.log(`[renderer:${LEVELS[level] ?? level}] ${message}${where}`);
	});
	win.webContents.on('did-fail-load', (_e, code, description, url) => {
		console.error(`[renderer] failed to load ${url}: ${description} (${code})`);
	});
	win.webContents.on('render-process-gone', (_e, details) => {
		console.error('[renderer] process gone:', details);
	});
}

/** The ipc every shell answers: the game's Exit button, and links opened in the real browser. */
function registerShellIpc(): void {
	ipcMain.on('app:quit', () => app.quit());
	ipcMain.on('shell:open-external', (_event, url: unknown) => {
		if (typeof url !== 'string') return;
		try {
			const parsed = new URL(url);
			if (parsed.protocol === 'https:' || parsed.protocol === 'http:') void shell.openExternal(parsed.href);
		} catch {
			// Renderer input is untrusted; malformed and non-web URLs are deliberately ignored.
		}
	});
}

/** Create the game window and load the page (dev server if one was passed, else the build). */
export function createShellWindow(opts: ShellBootOptions, pageUrl: string | undefined = devServerUrl()): BrowserWindow {
	const developerMode = !app.isPackaged || isRemoteDevShell();
	const win = new BrowserWindow({
		// The smallest shape the window is allowed to take (display.ts owns that rule) is also
		// what it opens at, so the first thing the developer sees is a legal window.
		width: WINDOW_SHAPE.minWidth,
		height: WINDOW_SHAPE.minHeight,
		minWidth: WINDOW_SHAPE.minWidth,
		minHeight: WINDOW_SHAPE.minHeight,
		// Dev builds show the menu bar — it *is* the dev menu (devMenu.ts). A packaged game has
		// no menu at all, so there is nothing there to hide.
		autoHideMenuBar: !developerMode,
		backgroundColor: '#000000',
		webPreferences: {
			preload: opts.preload,
			contextIsolation: true,
			sandbox: false,
			// argv rather than ipc: the preload needs these before the page's first script runs,
			// and it cannot read app.isPackaged itself.
			additionalArguments: [
				`--dev-mode=${developerMode ? '1' : '0'}`,
				`--system-language=${app.getPreferredSystemLanguages()[0] ?? ''}`,
				...(opts.extraArguments ?? []),
			],
		},
	});
	// Before the page loads: the preload reads the first display snapshot synchronously.
	initDisplay(win);
	initDevMenu(win, developerMode);
	attachDevTools(win, developerMode); // before the load, so the very first startup log is caught
	// Watching an assets tree only pays for itself where a file can plausibly change under a
	// running app, which is a developer's machine. A player's copy is scanned on request and
	// nothing more.
	if (developerMode) watchFileRoots(win);

	if (pageUrl) {
		void win.loadURL(pageUrl);
	} else {
		// The renderer is the vite-built page loaded from disk, so vite's base must be './'
		// and this is loadFile (not loadURL).
		void Promise.resolve(opts.indexHtml).then((file) => win.loadFile(file));
	}
	return win;
}

/**
 * Everything a shell's main.ts needs: gpu prefs, ipc, the window, and the app lifecycle.
 * Call it at the top level of main.ts — the v-sync switch has to be applied before
 * `app.whenReady()`, which this does for you.
 */
export function bootShell(opts: ShellBootOptions): void {
	registerShellIpc();
	// Registration only — nothing listens until the renderer asks to host. See lobbyServer.ts.
	initLobbyServer();
	// Before the window: the renderer asks for its asset listing during startup. The directory
	// itself may still be resolving — nothing needs it until the first scan.
	initFileBridge(resolveAssetsDir(opts.gameAssetsDir).then((assets) => ({ assets })));
	// Before whenReady, not inside createWindow: chromium reads the v-sync switch as it starts.
	applyGpuPrefs();

	const create = () => createShellWindow(opts);
	void app.whenReady().then(() => {
		if (isRemoteDevShell() && !devServerUrl()) {
			openRemoteDevLauncher({
				preload: path.join(__dirname, 'remoteDevPreload.js'),
				onConnect: (url) => {
					trustRemoteDevCertificate(url);
					createShellWindow(opts, url);
				},
				onCancel: () => app.quit(),
			});
		} else {
			create();
		}
	});

	app.on('activate', () => {
		// macOS: re-create a window when the dock icon is clicked and none are open.
		if (BrowserWindow.getAllWindows().length === 0) create();
	});

	app.on('window-all-closed', () => {
		app.quit();
	});
}
