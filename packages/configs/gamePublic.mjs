// Vite plugin: serve/copy a game's own `public/` folder.
//
// Vite has exactly one publicDir and the shell already owns it (shell-web keeps its PWA icons
// there). A game that ships assets which must NOT go through the JS module graph — streamed
// bgm, level packs, texture atlases loaded by path at runtime — puts them in
// `<game>/public/**` and this plugin serves them in dev and copies them into the build.
//
// Returns null when the game has no public/ dir, so `plugins: [..., gamePublic(game.publicDir)]`
// is a no-op for the template games.
import fs from 'node:fs';
import path from 'node:path';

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

/** @param {string | null | undefined} publicDir */
export function gamePublic(publicDir) {
	if (!publicDir || !fs.existsSync(publicDir)) return null;

	/** @type {string} */
	let outDir;

	return {
		name: 'game-public',

		configResolved(config) {
			outDir = path.resolve(config.root, config.build.outDir);
		},

		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const url = decodeURIComponent((req.url || '').split('?')[0]);
				// Resolve inside publicDir and re-check: blocks ../ escapes.
				const file = path.join(publicDir, url);
				if (!file.startsWith(publicDir + path.sep)) return next();
				if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
				res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
				fs.createReadStream(file).pipe(res);
			});
		},

		// Runs after the bundle is written, so it never races vite's own emit.
		closeBundle() {
			if (outDir) fs.cpSync(publicDir, outDir, { recursive: true, force: true });
		},
	};
}
