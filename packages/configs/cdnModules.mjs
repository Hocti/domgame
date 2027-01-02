// Vite plugin for a web build: the libraries below come from a CDN instead of the bundle.
//
// The page gets an import map naming each one the game really imports, at exactly the installed
// version. An import map, not a rewritten import, so pixi-filters' own `import 'pixi.js'` reaches
// the same copy of pixi as the game's. The integrity hash is taken from the installed file, so a
// CDN answering with anything else is refused by the browser.
//
// Build only: a dev server uses the installed copies. An electron shell never uses this plugin,
// because a desktop game has to start with no network.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Package → its single-file ES build, which must import nothing but other packages in this table. */
const CDN_FILES = {
	'pixi.js': 'dist/pixi.min.mjs',
	'pixi-filters': 'dist/pixi-filters.mjs',
};

function describe(name, gameDir) {
	const dir = path.join(gameDir, 'node_modules', name);
	if (!fs.existsSync(dir)) throw new Error(`[cdnModules] '${name}' must be a dependency of the game at ${gameDir}`);
	const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
	const bytes = fs.readFileSync(path.join(dir, CDN_FILES[name]));
	return {
		name,
		url: `https://cdn.jsdelivr.net/npm/${name}@${version}/${CDN_FILES[name]}`,
		integrity: `sha384-${createHash('sha384').update(bytes).digest('base64')}`,
		size: bytes.length,
	};
}

/** @param {string} gameDir the mounted game's package directory — `resolveGame().dir` */
export function cdnModules(gameDir, preload = true) {
	/** @type {Map<string, ReturnType<typeof describe>>} */
	const used = new Map();
	const use = (name) => {
		if (!used.has(name)) used.set(name, describe(name, gameDir));
	};

	return {
		plugin: {
			name: 'mono-cdn-modules',
			apply: 'build',
			enforce: 'pre',
			buildStart() {
				used.clear();
			},
			resolveId(source) {
				if (source.startsWith('gamepad_standardizer/db/')) {
					throw new Error(
						`[cdnModules] '${source}' must not be in a web build: gamepad_standardizer downloads it when a non-standard pad appears. Delete the import; only an electron shell ships these files.`
					);
				}
				if (source in CDN_FILES) {
					use('pixi.js');
					use(source);
					return { id: source, external: true };
				}
				const owner = Object.keys(CDN_FILES).find((name) => source.startsWith(`${name}/`));
				if (owner) {
					throw new Error(
						`[cdnModules] '${source}' would bundle a second copy of ${owner}, which a web build loads from a CDN. Import from '${owner}' instead.`
					);
				}
				return null;
			},
			transformIndexHtml: {
				order: 'post',
				handler() {
					const modules = [...used.values()];
					if (!modules.length) return [];
					const importMap = {
						imports: Object.fromEntries(modules.map((m) => [m.name, m.url])),
						integrity: Object.fromEntries(modules.map((m) => [m.url, m.integrity])),
					};
					return [
						...(preload ? modules : []).map((m) => ({
							tag: 'link',
							attrs: { rel: 'modulepreload', crossorigin: true, href: m.url, integrity: m.integrity },
							injectTo: 'head',
						})),
						// Before every module script: an import resolved earlier would not see it.
						{
							tag: 'script',
							attrs: { type: 'importmap' },
							children: JSON.stringify(importMap),
							injectTo: 'head-prepend',
						},
					];
				},
			},
		},
		/** A workbox `manifestTransforms` entry: the installed PWA keeps these files for offline play. */
		precache: (entries) => ({
			manifest: [
				...entries,
				...[...used.values()].map(({ url, integrity, size }) => ({ url, integrity, size, revision: null })),
			],
			warnings: [],
		}),
	};
}
