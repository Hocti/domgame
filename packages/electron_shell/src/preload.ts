// The preload half, shared by every electron shell.
//
// It exposes `window.__SHELL__` and `window.__SHELL_API__` — quit, open-external, display/window
// control and the dev menu — which together are the whole contract `platform_env` reads. A shell
// calls `exposeShellApi('electron' | 'steam')` from its own preload and adds whatever else it
// has (shell-steam adds the Steam globals); nothing here is shell-specific.
//
// Runs in the preload context, so it must stay importable with `contextIsolation: true` and
// touch only ipcRenderer + contextBridge.
import { contextBridge, ipcRenderer } from 'electron';

/** Which shell this is, as platform_env's ShellTarget spells it. */
export type ShellName = 'electron' | 'steam';

/**
 * Expose the shell contract to the renderer. Call it **first** in a preload: the display state
 * is read synchronously here, so the game never sees an "unknown" state on its first render.
 */
export function exposeShellApi(shell: ShellName): void {
	// platform_env.detectTarget() reads this. Exposing it through the context bridge keeps it
	// available to the renderer under contextIsolation.
	contextBridge.exposeInMainWorld('__SHELL__', shell);

	// Display/window state, mirrored from the main process (display.ts). The first read is
	// synchronous; every later change (monitor plugged in, window moved, Alt+Enter) is pushed and
	// re-broadcast to the renderer's listeners. Shape must match platform_env's DisplayState.
	let displayState = ipcRenderer.sendSync('display:query') as unknown;
	const displayListeners = new Set<(s: unknown) => void>();
	ipcRenderer.on('display:changed', (_e, s: unknown) => {
		displayState = s;
		for (const cb of displayListeners) {
			try {
				cb(s);
			} catch {
				// one bad listener must not stop the others
			}
		}
	});

	// Directory listing from the real filesystem (fileBridge.ts). This is what makes a desktop
	// shell answer "what is in assets/?" from the disk instead of from a manifest baked at build
	// time. Shape must match platform_env's FilesApi.
	const fileListeners = new Set<(payload: unknown) => void>();
	ipcRenderer.on('files:changed', (_e, payload: unknown) => {
		for (const cb of fileListeners) {
			try {
				cb(payload);
			} catch {
				// one bad listener must not stop the others
			}
		}
	});

	// The dev menu bar (devMenu.ts), from the renderer's side: the game declares its dev
	// commands, the menu draws them, and a pick comes back here as an id. `isDev` is passed down
	// through argv by the main process — a preload cannot read app.isPackaged itself.
	const isDev = process.argv.includes('--dev-mode=1');
	const localeFlag = '--system-language=';
	const systemLanguage = process.argv.find((arg) => arg.startsWith(localeFlag))?.slice(localeFlag.length);
	const devListeners = new Set<(id: string) => void>();
	ipcRenderer.on('dev:command', (_e, id: unknown) => {
		if (typeof id !== 'string') return;
		for (const cb of devListeners) {
			try {
				cb(id);
			} catch {
				// one bad listener must not stop the others
			}
		}
	});

	// Shape must match platform_env's ShellApi. Quitting and window control are shell concerns —
	// the game only asks for them (platform_env), it never touches electron itself.
	contextBridge.exposeInMainWorld('__SHELL_API__', {
		systemLanguage,
		quit: () => ipcRenderer.send('app:quit'),
		openExternal: (url: string) => ipcRenderer.send('shell:open-external', url),
		display: {
			state: () => displayState,
			onChange: (cb: (s: unknown) => void) => {
				displayListeners.add(cb);
				return () => {
					displayListeners.delete(cb);
				};
			},
			setWindowSize: (w: number, h: number) => ipcRenderer.send('display:set-window-size', w, h),
			setFullscreen: (on: boolean) => ipcRenderer.send('display:set-fullscreen', on),
			moveToDisplay: (id: number) => ipcRenderer.send('display:move-to', id),
			setVsync: (on: boolean) => ipcRenderer.send('display:set-vsync', on),
		},
		// Hosting a lobby from this machine (lobbyServer.ts). Present in every electron shell and
		// absent in a browser, which is exactly the distinction the game needs: `platform_env`'s
		// `canHostLobby()` is this object existing, and the online screens offer "host here" only
		// where it does. `status` is synchronous because the connect form reads it while rendering.
		lobbyServer: {
			start: (req: unknown) => ipcRenderer.invoke('lobby:start', req),
			stop: () => ipcRenderer.invoke('lobby:stop'),
			status: () => ipcRenderer.sendSync('lobby:status'),
		},
		// A browser gets this from a generated files.txt; here it is a walk of the real directory,
		// per call. `platform_env`'s openAssetDir() puts the same DirList over both.
		files: {
			scan: (root: string) => ipcRenderer.invoke('files:scan', root),
			onChange: (cb: (payload: unknown) => void) => {
				fileListeners.add(cb);
				return () => {
					fileListeners.delete(cb);
				};
			},
		},
		dev: {
			isDev,
			// Dropped in a packaged build rather than merely ignored by the main process: nothing
			// about the game's dev tooling should cross the bridge where there is no menu to draw it.
			setMenu: (items: unknown) => {
				if (isDev) ipcRenderer.send('dev:set-menu', items);
			},
			onCommand: (cb: (id: string) => void) => {
				devListeners.add(cb);
				return () => {
					devListeners.delete(cb);
				};
			},
		},
	});
}
