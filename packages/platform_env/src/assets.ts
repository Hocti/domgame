// "What files are in this folder, and how big are they?" — the same question in a browser tab
// and on a desktop, answered two different ways, which is exactly the kind of difference this
// package exists to hide.
//
//   web / pwa   a build step wrote `assets/files.txt` (see packages/configs/assetsDir.mjs) and
//               the page fetches it — a browser cannot list a directory at all.
//   electron    the main process walks the real directory per request (electron_shell's
//               fileBridge), so a `.wav` replaced while the game is running is current the next
//               time anything refreshes, and a watcher reports the change as it happens.
//
// The tree is the mounted game's own `<game>/assets/`, whichever shell is running. Only one game
// is ever bundled, so from inside the page it is simply "the assets", served at `assets/`.
//
// Both arrive as `webdirlist`'s `DirList`. A game calls `openAssetDir()` and never learns which
// it got — the shell rule (root AGENTS.md #3) in its usual shape.
import { DirectoryAssets, type Loader } from '@hocti/domgame-assets';
import { SnapshotDirList, openManifestDir, type DirChange, type DirList, type FileEntry } from 'webdirlist';
import { isDevMode } from './index';

/** Shape must match electron_shell's preload (`__SHELL_API__.files`). */
export type FilesApi = {
	scan: (root: string) => Promise<FileEntry[]>;
	onChange: (cb: (payload: unknown) => void) => () => void;
};

/**
 * Where the assets tree is served from, relative to the page. `assets/` under the document base
 * covers every case the shells produce: a dev server at any port, a site deployed under a
 * sub-path, and the packaged electron page loaded over `file://`. An absolute `/assets` would
 * break the last of those, which is the one nobody tests until it ships.
 */
export function assetsBaseUrl(): string {
	const base =
		(typeof document !== 'undefined' && document.baseURI) || (typeof location !== 'undefined' ? location.href : '');
	try {
		if (base) return new URL('assets/', base).href.replace(/\/$/, '');
	} catch {
		// A document with no usable base — fall through.
	}
	// No document at all (a worker, a node-environment test). A bare relative path is the only
	// honest answer, and the desktop bridge does not use this at all.
	return 'assets';
}

/** The URL a given asset is loaded from — what an `<audio>`, an `Image` or howler wants. */
export function assetUrl(path: string): string {
	return `${assetsBaseUrl()}/${path.replace(/^\/+/, '')}`;
}

function filesApi(): FilesApi | undefined {
	const api =
		typeof window !== 'undefined' ? (window as { __SHELL_API__?: { files?: FilesApi } }).__SHELL_API__ : undefined;
	return typeof api?.files?.scan === 'function' ? api.files : undefined;
}

/** True where listings come from the live filesystem rather than a manifest baked at build time. */
export function hasLiveFileListing(): boolean {
	return filesApi() !== undefined;
}

/**
 * A `DirList` whose scan is one ipc round trip to the shell's main process. Everything else —
 * the queries, the folder index, the watcher fan-out — is `webdirlist`'s, so this class is only
 * the two methods that differ.
 */
class BridgeDirList extends SnapshotDirList {
	private stop?: () => void;

	constructor(
		private readonly api: FilesApi,
		private readonly rootId: string
	) {
		super(rootId);
	}

	protected async scan(): Promise<FileEntry[]> {
		return this.api.scan(this.rootId);
	}

	protected onWatchersChanged(count: number): void {
		if (count > 0 && !this.stop) {
			this.stop = this.api.onChange((payload) => {
				const message = payload as { root?: string; change?: DirChange } | undefined;
				if (message?.root !== this.rootId || !message.change) return;
				this.emit(message.change);
			});
		}
		if (count === 0) {
			this.stop?.();
			this.stop = undefined;
		}
	}
}

/**
 * Open the runtime assets tree. Await this once during startup; every later query is synchronous.
 *
 * `refresh()` means something different in each shell, and that is the point: on the web it
 * re-fetches the manifest (which only a rebuild changes), on a desktop it re-walks the directory.
 */
export async function openAssetDir(rootId = 'assets'): Promise<DirList> {
	const api = filesApi();
	if (api) {
		const list = new BridgeDirList(api, rootId);
		await list.refresh();
		return list;
	}
	return openManifestDir(assetsBaseUrl());
}

//the app's own listing==========================================================
//
// One listing per process — the mounted game's — loaded before the game starts and never again
// unless something asks. It lives here rather than in a game because **every** game built on this
// framework has one, and has it on the same terms: by the time `mountGame` puts anything on
// screen, the whole tree — every file, its size, its mtime — is already known. A game that had to
// check "is the index in yet?" at each call site would be a game where half the call sites forgot
// to.

let listing: DirList | undefined;
let loading: Promise<DirList> | undefined;

/**
 * Load the asset listing, once. Every later call gets the same promise, then the same listing.
 *
 * **A game awaits this before it builds any UI** — see each game's `src/index.ts`. It rejects
 * only when the listing genuinely cannot be read (on the web: the build never generated
 * `assets/files.txt`), which is a broken build and should be loud.
 */
export function loadAssets(): Promise<DirList> {
	loading ??= openAssetDir().then((list) => {
		listing = list;
		if (isDevMode()) {
			const kb = (list.totalSize() / 1024).toFixed(0);
			const how = hasLiveFileListing() ? 'live filesystem' : 'manifest';
			console.log(`[assets] ${list.files().length} files, ${kb} KB, ${list.folders().length} folders (${how})`);
			reportChanges(list);
		}
		return list;
	});
	return loading;
}

/**
 * The listing. Synchronous, and throws if it is somehow asked for before `loadAssets()` resolved —
 * which cannot happen from game code, because the game does not exist until it has.
 */
export function assets(): DirList {
	if (!listing) throw new Error('[assets] not loaded — a game must await loadAssets() before it starts');
	return listing;
}

/** The listing if it is loaded, else undefined — for code that may run either side of startup. */
export function assetsIfReady(): DirList | undefined {
	return listing;
}

/**
 * Report files changed underneath a running app. A desktop shell can see this; a browser cannot,
 * and its listing simply never reports — so there is no environment check here.
 *
 * Reporting only, on purpose: nothing is reloaded. An asset already decoded into memory (a `Howl`
 * mid-play, a texture in a live scene) would have to be rebuilt and re-pointed while it is in
 * use, and getting that wrong is worse than the developer pressing F5. The console line is what
 * tells them to.
 */
function reportChanges(list: DirList): void {
	list.watch((change) => {
		const size = change.entry ? ` (${change.entry.size} bytes)` : '';
		console.log(`[assets] ${change.type}: ${change.path}${size}`);
	});
}

/** Test seam: drop the cached listing so the next `loadAssets()` reads again. */
export function resetAssets(): void {
	listing = undefined;
	loading = undefined;
}

/** Create once after loadAssets(). Pass Pixi's Assets or a compatible loader. */
export function createAssetManager(loader: Loader): DirectoryAssets {
	return new DirectoryAssets(assets(), loader, assetUrl);
}
