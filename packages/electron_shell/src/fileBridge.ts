// Directory listing for the renderer, backed by the real filesystem.
//
// The web has no way to list a directory, so a build step writes a `files.txt` and the page reads
// that. A desktop shell has no such excuse: it carries a node runtime, so it should answer from
// the disk as it is *now*, not from what a manifest said at build time. That is the whole
// difference this bridge exists to create — swap a `.wav` while the game is running, ask for the
// folder again, and the new size is there.
//
// The renderer never sees `node:fs`; it asks through `window.__SHELL_API__.files`, and
// `platform_env`'s `openAssetDir()` wraps that in the same `DirList` a browser gets from a
// manifest. A game cannot tell which one it holds.
import { app, ipcMain, type BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
// `resolution-mode` because webdirlist is an ESM package and this file is CommonJS: the *types*
// have to be read the way ESM would read them. The runtime side uses `import()` below, which is
// how a CommonJS module loads ESM — the same shape `lobbyServer.ts` uses for `netlobby`.
import type { DirChange, FileEntry } from 'webdirlist' with { 'resolution-mode': 'import' };
import type { NodeDirList } from 'webdirlist/node' with { 'resolution-mode': 'import' };

/**
 * The named trees a renderer may ask about. One per id; `assets` is the only one so far.
 *
 * A promise, because a shell may not know the answer synchronously: in an unpackaged run the
 * tree belongs to *whichever game is mounted*, and only `@mono/configs/gameResolve` knows where
 * that is — an ESM module a CommonJS main process reaches with `import()`. Nothing needs the
 * answer until the renderer's first scan, which is long after startup.
 */
export type FileRoots = Record<string, string>;

let roots: Promise<FileRoots> = Promise.resolve({});
const lists = new Map<string, Promise<NodeDirList>>();
const stopWatching: (() => void)[] = [];

/**
 * Where the runtime assets tree actually is, which is three different places:
 *
 *  - `pnpm dev` — the **mounted game's** own `<game>/assets/`, so an edit is live with no build
 *    step at all. Each game has its own tree; there is no shared one;
 *  - a packaged app — `dist/assets` inside the asar (the one game this build shipped), redirected
 *    to `app.asar.unpacked` when electron-builder was told to unpack it (it must be, or
 *    `fs.watch` has nothing to watch);
 *  - `pnpm build && pnpm start` — `dist/assets` on disk.
 *
 * All three are the same files the renderer loads with a relative URL, which is what keeps the
 * listing and the loading honest about each other.
 */
export async function resolveAssetsDir(gameAssetsDir?: string | Promise<string | undefined>): Promise<string> {
	if (!app.isPackaged) {
		const dir = await gameAssetsDir;
		if (dir && existsSync(dir)) return dir;
	}
	const inApp = path.join(app.getAppPath(), 'dist', 'assets');
	const unpacked = inApp.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
	return existsSync(unpacked) ? unpacked : inApp;
}

/** The listing for one root, created on first use. Memoised, including while it is still loading. */
function listFor(id: string): Promise<NodeDirList> {
	const existing = lists.get(id);
	if (existing) return existing;
	const created = roots.then(async (all) => {
		const dir = all[id];
		if (!dir) throw new Error(`[files] unknown root '${id}'`);
		const { NodeDirList } = await import('webdirlist/node');
		return new NodeDirList(dir);
	});
	lists.set(id, created);
	return created;
}

/**
 * Register the `files:*` ipc handlers. Call before the window is created, like the other
 * `init*` functions — the renderer asks for its assets during startup.
 */
export function initFileBridge(newRoots: FileRoots | Promise<FileRoots>): void {
	roots = Promise.resolve(newRoots).then((all) => {
		const usable: FileRoots = {};
		for (const [id, dir] of Object.entries(all)) {
			if (!existsSync(dir)) {
				console.warn(`[files] root '${id}' does not exist: ${dir}`);
				continue;
			}
			console.log(`[files] root '${id}' → ${dir}`);
			usable[id] = dir;
		}
		return usable;
	});

	// A scan per request, deliberately. It is one directory walk, it is what makes the answer
	// current, and a renderer that wanted a cached answer would have kept its own snapshot —
	// which is exactly what `DirList` on the other side of this call does.
	ipcMain.handle('files:scan', async (_event, id: unknown): Promise<FileEntry[]> => {
		const list = await listFor(String(id));
		await list.refresh();
		return list.files();
	});
}

/**
 * Start watching every registered root and push changes to `window`'s renderer.
 *
 * Separate from `initFileBridge` because it needs a window to push to, and because watching is
 * only worth doing where a file can plausibly change under a running app — see `bootShell`,
 * which turns it on for a dev run.
 */
export function watchFileRoots(window: BrowserWindow): void {
	void roots.then((all) => {
		for (const id of Object.keys(all)) {
			void listFor(id).then((list) => {
				if (window.isDestroyed()) return;
				stopWatching.push(
					list.watch((change: DirChange) => {
						console.log(`[files] ${change.type}: ${id}/${change.path}`);
						if (!window.isDestroyed()) window.webContents.send('files:changed', { root: id, change });
					})
				);
			});
		}
	});
	window.on('closed', () => {
		for (const stop of stopWatching.splice(0)) stop();
	});
}
