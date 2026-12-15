// vitest setup: serve the real `assets/` tree — its index and its files — to any test that boots a game.
//
// Every game awaits its runtime asset index before it mounts (root AGENTS.md #21), and on the
// web that index is a `fetch` of `assets/files.txt`. Under happy-dom that is a real request to a
// dev-server URL nothing is listening on — so without this, every test that mounts a game pays
// for a connection-refused round trip and then boots with no assets.
//
// Reading the actual tree rather than a fixture keeps the test honest: what a test sees is what
// the game ships with, so a renamed or deleted asset fails here rather than silently in a build.
//
// The tree is the *package's own* `assets/` — vitest runs from the game's directory — because
// assets are per game. A game with none gets an empty index, which is a real answer, not a
// failure.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { beforeAll } from 'vitest';

const ASSETS_DIR = join(process.cwd(), 'assets');

/** The same `path<TAB>size<TAB>mtime` lines `tracedir` would write for this tree. */
export function manifestText(dir = ASSETS_DIR): string {
	if (!existsSync(dir)) return '';
	const lines: string[] = [];
	const walk = (current: string): void => {
		for (const entry of readdirSync(current, { withFileTypes: true })) {
			const absolute = join(current, entry.name);
			if (entry.isDirectory()) {
				walk(absolute);
			} else if (entry.isFile() && entry.name !== 'files.txt') {
				const info = statSync(absolute);
				const path = relative(dir, absolute).split(sep).join('/');
				lines.push(`${path}\t${info.size}\t${Math.floor(info.mtimeMs / 1000)}`);
			}
		}
	};
	walk(dir);
	return lines.sort().join('\n');
}

beforeAll(() => {
	const text = manifestText();
	const real = globalThis.fetch;
	globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		const path = /\/assets\/([^?#]+)/.exec(url)?.[1];
		if (path === 'files.txt') return Promise.resolve(new Response(text, { status: 200 }));
		if (path !== undefined) {
			const file = join(ASSETS_DIR, ...decodeURIComponent(path).split('/'));
			if (!relative(ASSETS_DIR, file).startsWith('..') && existsSync(file) && statSync(file).isFile())
				return Promise.resolve(new Response(readFileSync(file), { status: 200 }));
			return Promise.resolve(new Response('', { status: 404 }));
		}
		return real(input, init);
	}) as typeof fetch;
});
