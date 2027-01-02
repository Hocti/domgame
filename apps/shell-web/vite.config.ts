import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { visualizer } from 'rollup-plugin-visualizer';
import { resolveGame, sourcePackageNames } from '@mono/configs/gameResolve';
import { gameImports } from '@mono/configs/gameImports';
import { gamePublic } from '@mono/configs/gamePublic';
import { gameTailwind } from '@mono/configs/gameTailwind';
import { assetsDir } from '@mono/configs/assetsDir';
import { cdnModules } from '@mono/configs/cdnModules';
import { gameIdentity } from '@mono/configs/gameIdentity';

// Which game this shell mounts. Set by scripts/shell.mjs (`-Game ui-template`) or `GAME=…`.
// main.ts always imports the bare specifier 'game'; the alias below points it at the choice.
// The game may live anywhere the workspace can see it, including a private game that is its
// own mono repo (games/<game>/<package>) and gitignored by this repo.
const game = resolveGame();
const { version, game: metadata } = JSON.parse(readFileSync(path.join(game.dir, 'package.json'), 'utf8'));
console.log(`[shell-web] GAME=${game.name}`);

// The game's own name, colours and icons — this shell names no game (@mono/configs/gameResolve
// → readGameIdentity). A game that declares no icons gets this shell's neutral ones (public/).
const { identity } = game;
const icons = identity.icons ?? [
	{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
	{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
	{ src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
];

// `pnpm shell … --report`. Its build needs source maps, which must never reach the dist/ that
// gets deployed, so it has a folder of its own.
const sizeReport = !!process.env.SIZE_REPORT;
// Games with optional renderers can defer their chunks, CDN modules and art
// until the first match that uses them. Keep the default offline install intact.
const lazyAssets: string[] = metadata?.lazyAssets ?? [];
const lazy = lazyAssets.length > 0;
const cdn = cdnModules(game.dir, !lazy);

export default defineConfig({
	define: { __PWA_VERSION__: JSON.stringify(version ?? '') },
	resolve: { alias: { game: game.entry } },
	// Vite's own hashed output moves out of `assets/`, which belongs entirely to the game's
	// runtime asset tree below. Otherwise the two share a directory and the generated files.txt
	// lists every JS chunk as though it were a game asset.
	build: {
		outDir: sizeReport ? path.join(game.output.sizeReport, 'build') : game.output.web,
		emptyOutDir: true,
		assetsDir: 'chunks',
		sourcemap: sizeReport,
	},
	// fs.allow: the game entry is outside this shell's root.
	server: { host: true, https: {}, port: 5173, fs: { allow: game.serveRoots } },
	plugins: [
		basicSsl(),
		gameIdentity(identity),
		gameImports(game),
		// Before tailwindcss(): rewrites app.css's game-source marker into an @source for the
		// resolved game, which a wildcard cannot do for a gitignored private game.
		gameTailwind(game.dir),
		tailwindcss(),
		gamePublic(game.publicDir),
		cdn.plugin,
		// The mounted game's own assets/ tree + its generated files.txt. The game reads that
		// manifest through platform_env's openAssetDir() — see docs/agent/assets.md.
		assetsDir(game.assetsDir),
		{
			name: 'game-version',
			apply: 'build',
			generateBundle() {
				this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version }) });
			},
		},
		VitePWA({
			registerType: 'autoUpdate',
			workbox: {
				// Keep the index, level data and icons in the same revision as the code.
				// The version probe must always reach the network.
				globPatterns: ['**/*.{js,css,html}', 'assets/files.txt', 'assets/**/*.{csv,json,svg}'],
				globIgnores: lazyAssets,
				manifestTransforms: lazy ? [] : [cdn.precache],
				runtimeCaching: lazy
					? [
							{
								urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/npm\/.*\.mjs$/,
								handler: 'CacheFirst',
								options: { cacheName: 'cdn-modules' },
							},
							{
								urlPattern: ({ url, sameOrigin }) =>
									sameOrigin && /^\/(chunks|assets)\/.*\.(js|svg|json)$/.test(url.pathname),
								handler: 'CacheFirst',
								options: { cacheName: 'optional-' + game.name + '-' + version },
							},
						]
					: [],
			},
			manifest: {
				name: identity.title,
				short_name: identity.shortName,
				description: identity.description,
				theme_color: identity.themeColor,
				background_color: identity.backgroundColor,
				display: 'fullscreen',
				orientation: 'any',
				icons,
			},
		}),
		sizeReport &&
			visualizer({
				filename: path.join(game.output.sizeReport, 'index.html'),
				title: `${identity.title}: JS bundle size`,
				projectRoot: game.serveRoots[0],
				sourcemap: true,
			}),
	],
	optimizeDeps: {
		// Every workspace package, so vite serves each from its own src/ rather than pre-bundling
		// a copy of it. gamepad_fonts is the reason this matters most: it *installs* a
		// `<style id="gamepad-fonts-face">` and only the first copy to run wins, so it must never
		// exist twice. Derived rather than hand-listed — a new workspace package used to get
		// silently pre-bundled because nobody remembered to add it here.
		exclude: sourcePackageNames(),
	},
});
