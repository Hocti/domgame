// Vite plugin: serve the mounted game's `assets/` tree and keep its `files.txt` manifest current.
//
// Runtime assets are files a game loads *by path*, at the moment it needs them — audio, level
// packs, character folders. They are not modules, so they do not belong in a package's `src/`:
// putting them there means the bundler decides their names, inlines the small ones as data URIs,
// and nothing can ask "what is in this folder?" because after bundling there is no folder. They
// live at `<game>/assets/` — **one tree per game**, because a shared one would put every game's
// audio in every other game's build, and "what is in `characters/`?" would answer with somebody
// else's characters. This plugin is what makes the mounted game's tree reachable:
//
//   dev    — middleware serves /assets/**, and /assets/files.txt is regenerated per request, so
//            a file dropped in while the dev server runs is listed on the next reload
//   build  — the tree is copied into `<outDir>/assets` and one manifest is written beside it
//
// The manifest is what a browser reads instead of listing a directory (webdirlist). A desktop
// shell ignores it and lists the real directory — see packages/electron_shell/src/fileBridge.ts.
//
// This imports `webdirlist/node`, which is built JS: run `pnpm --filter webdirlist build` first.
// Each shell's `deps` script does exactly that.
import fs from 'node:fs';
import path from 'node:path';

/** The URL prefix the tree is served under, in dev and in a build alike. */
export const ASSETS_BASE = '/assets';

const MIME = {
	'.json': 'application/json',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
	'.svg': 'image/svg+xml',
	'.mp3': 'audio/mpeg',
	'.ogg': 'audio/ogg',
	'.wav': 'audio/wav',
	'.m4a': 'audio/mp4',
	'.webm': 'video/webm',
	'.mp4': 'video/mp4',
	'.txt': 'text/plain; charset=utf-8',
	'.atlas': 'text/plain; charset=utf-8',
	'.bin': 'application/octet-stream',
};

async function loadWebdirlist() {
	try {
		return await import('webdirlist/node');
	} catch (cause) {
		throw new Error(
			"[assets] cannot load webdirlist/node — run `pnpm --filter webdirlist build` (each shell's " +
				'`deps` script does this). Original error: ' +
				(cause instanceof Error ? cause.message : String(cause))
		);
	}
}

/**
 * @param {string | null | undefined} dir  the game's assets tree — `resolveGame().assetsDir`
 * @param {object} [options]
 * @param {string} [options.base] the URL prefix (default: `/assets`)
 */
export function assetsDir(dir, { base = ASSETS_BASE } = {}) {
	// A game with no assets/ still gets an index — an empty one. Returning null here instead
	// would 404 the manifest, and every game awaits it before it starts (root AGENTS.md #21), so
	// "this game has no assets" would be indistinguishable from "this build is broken".
	const present = !!dir && fs.existsSync(dir);
	const manifestUrl = `${base}/files.txt`;
	/** @type {string} */
	let outDir;

	return {
		name: 'webdirlist-assets',

		configResolved(config) {
			outDir = path.resolve(config.root, config.build.outDir);
		},

		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const url = decodeURIComponent((req.url || '').split('?')[0]);
				if (url !== base && !url.startsWith(base + '/')) return next();

				// Generated per request rather than watched: it costs one directory walk on a page
				// load, and it means the listing is never stale — which is the whole reason a dev
				// server exists. There is nothing to invalidate and no watcher to leak.
				if (url === manifestUrl) {
					void (async () => {
						try {
							res.setHeader('Content-Type', 'text/plain; charset=utf-8');
							res.setHeader('Cache-Control', 'no-store');
							if (!present) return res.end('\n');
							const { openNodeDir, formatManifest } = await loadWebdirlist();
							const list = await openNodeDir(dir);
							res.end(formatManifest(list.files()) + '\n');
						} catch (err) {
							server.config.logger.error(String(err));
							res.statusCode = 500;
							res.end(String(err));
						}
					})();
					return;
				}

				if (!present) return next();
				// Resolve inside dir and re-check: blocks ../ escapes.
				const file = path.join(dir, url.slice(base.length));
				if (!file.startsWith(dir + path.sep)) return next();
				if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
				res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
				fs.createReadStream(file).pipe(res);
			});
		},

		// `writeBundle`, not `closeBundle`: it also runs after vite has written its own output, but
		// it runs *before* every plugin's closeBundle — including vite-plugin-pwa's, which globs
		// the output directory to build the service worker's precache list. Copy later than that
		// and the assets are invisible to it.
		async writeBundle() {
			if (!outDir) return;
			const target = path.join(outDir, base.replace(/^\//, ''));
			if (!present) {
				// Still write the (empty) manifest: the game awaits one either way.
				fs.mkdirSync(target, { recursive: true });
				fs.writeFileSync(path.join(target, 'files.txt'), '\n');
				return;
			}
			// Copy what the listing accepts, not the whole folder: what ships is then exactly what
			// files.txt names, and a lock file from an editor left open never reaches a build.
			const { openNodeDir, writeManifest } = await loadWebdirlist();
			const source = await openNodeDir(dir);
			for (const entry of source.files()) {
				const to = path.join(target, ...entry.path.split('/'));
				fs.mkdirSync(path.dirname(to), { recursive: true });
				fs.copyFileSync(source.absolute(entry.path), to);
			}
			await writeManifest(target);
		},
	};
}
