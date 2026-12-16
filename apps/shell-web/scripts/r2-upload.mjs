// Upload a game's web build to a Cloudflare R2 bucket: `node scripts/r2-upload.mjs <game> <bucket>`.
// Build first (`pnpm shell -F shell-web -Game <game> --build`). Needs `wrangler login`.
import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { resolveGame } from '@mono/configs/gameResolve';

const [game, bucket] = process.argv.slice(2);
if (!game || !bucket) {
	console.error('usage: node scripts/r2-upload.mjs <game> <bucket>');
	process.exit(1);
}

const dist = resolveGame(game).output.web;

const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.webmanifest': 'application/manifest+json',
	'.txt': 'text/plain; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.webp': 'image/webp',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
	'.ttf': 'font/ttf',
	'.mp3': 'audio/mpeg',
	'.ogg': 'audio/ogg',
	'.wav': 'audio/wav',
	'.m4a': 'audio/mp4',
	'.csv': 'text/csv; charset=utf-8',
};

// Hashed chunks never change under one name; everything else must be re-read on the next visit,
// or a player keeps the previous build (and its room list) after a deploy.
const cacheControl = (key) => (key.startsWith('chunks/') ? 'public, max-age=31536000, immutable' : 'no-cache');

function walk(dir) {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? walk(path) : [path];
	});
}

const files = walk(dist);
for (const path of files) {
	const key = relative(dist, path).split('\\').join('/');
	const type = TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
	execFileSync(
		'npx',
		[
			'-y',
			'wrangler@latest',
			'r2',
			'object',
			'put',
			`${bucket}/${key}`,
			'--remote',
			'--file',
			path,
			'--content-type',
			type,
			'--cache-control',
			cacheControl(key),
		],
		{ stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } }
	);
	console.log(`${key}  (${type})`);
}
console.log(`${files.length} files → r2://${bucket}`);
