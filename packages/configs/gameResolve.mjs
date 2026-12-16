// The one place that answers "where does a game live?".
//
// Every shell's main.ts imports the bare specifier `game`; each shell's vite.config.ts aliases
// it to whatever this module resolves. The old code did `new URL('../' + GAME + '/src/index.ts',
// import.meta.url)` from inside the shell folder, which hardcoded "a sibling directory under
// apps/" — that stopped being true the moment the games moved to games/, and again once a game
// was allowed to be a mono repo of its own (games/<game>/<package>). Everything here works off
// the workspace roots instead, so a game can sit anywhere the pnpm workspace can see it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * The workspace root, or null in an installed `@hocti/domgame` package, where this file lives at
 * `<@hocti/domgame>/node_modules/@mono/configs/` and there is no workspace.
 */
export const repoRoot = (() => {
	const root = path.resolve(here, '..', '..');
	return fs.existsSync(path.join(root, 'pnpm-workspace.yaml')) ? root : null;
})();

/**
 * The directory every framework module can be resolved from: the `@hocti/domgame` package. A game
 * outside the workspace declares one dependency, `@hocti/domgame`, so its imports of `controlwrap`,
 * `platform_env` and the rest are resolved from here (see gameImports.mjs).
 */
export const frameworkRoot = repoRoot ? path.join(repoRoot, 'packages', 'domgame') : path.resolve(here, '..', '..', '..');

/**
 * Where workspace packages live: the `packages:` globs of pnpm-workspace.yaml, read rather than
 * copied so a new glob there is seen here too. Only the `<dir>/*` and `<dir>/*\/*` shapes are
 * supported, which is all the workspace uses; a `!` exclusion is honoured by exact path.
 * The two-level globs are what let a repo hold several packages: `games/<game>/` or
 * `libs/<suite>/` is that repo's git root and carries no package.json, so it contributes nothing
 * itself and its real packages are found one level down.
 */
function readWorkspaceGlobs() {
	if (!repoRoot) return { include: [], exclude: new Set() };
	const text = fs.readFileSync(path.join(repoRoot, 'pnpm-workspace.yaml'), 'utf8');
	const block = /^packages:\s*\n((?:[ \t]+.*\n?|\s*\n)*)/m.exec(text)?.[1] ?? '';
	const globs = [...block.matchAll(/^\s*-\s*["']?([^"'\s#]+)["']?/gm)].map((m) => m[1]);
	const include = globs.filter((g) => !g.startsWith('!'));
	for (const glob of include) {
		if (!/^[^*]+(\/\*){1,2}$/.test(glob))
			throw new Error(
				`gameResolve: pnpm-workspace.yaml glob "${glob}" is not "<dir>/*" or "<dir>/*/*"; teach readWorkspaceGlobs that shape before using it.`,
			);
	}
	const exclude = new Set(globs.filter((g) => g.startsWith('!')).map((g) => path.join(repoRoot, g.slice(1))));
	return { include, exclude };
}

const PKG_GLOBS = readWorkspaceGlobs();

/** The game a shell mounts when nothing says otherwise. */
export const DEFAULT_GAME = 'multiplay-template';

function readJSON(p) {
	try {
		return JSON.parse(fs.readFileSync(p, 'utf8'));
	} catch {
		return undefined;
	}
}

function dirsAtDepth(root, depth) {
	if (!fs.existsSync(root)) return [];
	const entries = fs
		.readdirSync(root, { withFileTypes: true })
		.filter((e) => e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.'))
		.map((e) => path.join(root, e.name));
	return depth <= 1 ? entries : entries.flatMap((d) => dirsAtDepth(d, depth - 1));
}

let cache;

/**
 * Every workspace package that exists on disk: `[{ name, dir, relDir, pkg }]`.
 * `name` is the package.json name, `dir` absolute, `relDir` repo-relative with forward slashes.
 */
export function listWorkspacePackages() {
	if (cache) return cache;
	const seen = new Set();
	const out = [];
	for (const glob of PKG_GLOBS.include) {
		const parts = glob.split('/');
		const depth = parts.filter((p) => p === '*').length;
		const root = path.join(repoRoot, ...parts.filter((p) => p !== '*'));
		for (const dir of dirsAtDepth(root, depth)) {
			if (seen.has(dir) || PKG_GLOBS.exclude.has(dir)) continue;
			const pkg = readJSON(path.join(dir, 'package.json'));
			if (!pkg?.name) continue;
			seen.add(dir);
			out.push({ name: pkg.name, dir, relDir: path.relative(repoRoot, dir).split(path.sep).join('/'), pkg });
		}
	}
	cache = out.sort((a, b) => a.name.localeCompare(b.name));
	return cache;
}

/**
 * Names of the packages a dev server must serve as they are rather than pre-bundle: the ones
 * that ship TypeScript source. In the workspace that is every package; in an installed `@hocti/domgame`
 * it is the source packages it carries. Everything else there is built JavaScript, and has to be
 * pre-bundled with the rest so that one copy of `lit-html` and one of `gamepad_fonts` exists:
 * `gamepad_fonts` installs a `<style id="gamepad-fonts-face">` and only the first copy to run
 * wins, and a lit directive from a second `lit-html` throws on its first render.
 */
export function sourcePackageNames() {
	if (repoRoot) return listWorkspacePackages().map((p) => p.name);
	const carried = path.join(frameworkRoot, 'node_modules');
	const shipsSource = (value) =>
		typeof value === 'string' ? /(?<!\.d)\.m?ts$/.test(value) : Object.values(value ?? {}).some(shipsSource);
	return dirsAtDepth(carried, 1)
		.flatMap((dir) => (path.basename(dir).startsWith('@') ? dirsAtDepth(dir, 1) : [dir]))
		.map((dir) => readJSON(path.join(dir, 'package.json')))
		.filter((pkg) => pkg?.name && shipsSource(pkg.exports))
		.map((pkg) => pkg.name);
}

/**
 * The `"game"` marker: `true`, or an object that is at the same time the game's identity (see
 * {@link readGameIdentity}). Anything else — absent, `false`, a string — is not a game.
 */
export function isGameMarker(value) {
	return value === true || (value !== null && typeof value === 'object' && !Array.isArray(value));
}

/**
 * The mountable games — a package opts in with a `"game"` marker in its package.json, so an
 * ordinary package that happens to sit next to a game (games/<game>/test_repo) is never offered.
 */
export function listGames() {
	return listWorkspacePackages().filter((p) => isGameMarker(p.pkg.game));
}

const nonEmpty = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/**
 * What a game says about itself — the single source for everything a shell shows *as* the game:
 * the window / tab title, the PWA manifest, the theme colour, the installer's productName
 * fallback. A shell never spells a game's name; it asks here.
 *
 * Declared in the game's package.json, in the same field that marks it as a game:
 *
 *     "game": {
 *       "title": "My Game",                 // <title>, PWA name, productName fallback
 *       "shortName": "MyGame",              // PWA short_name (home-screen label)  → title
 *       "description": "…",                 // PWA + <meta name=description> → package description → ''
 *       "themeColor": "#000000",            // <meta name=theme-color>, PWA theme_color → #000000
 *       "backgroundColor": "#000000",       // page background, PWA background_color → themeColor
 *       "icons": [{ "src": "icons/icon-512.png", "sizes": "512x512" }]  // in the game's public/
 *     }
 *
 * `"game": true` is still accepted and means "all defaults" — the title then is the package
 * name, never some other game's. `icons` is null when undeclared, and the shell falls back to
 * its own neutral icons.
 */
export function readGameIdentity(pkg) {
	const decl = isGameMarker(pkg.game) && pkg.game !== true ? pkg.game : {};
	const title = nonEmpty(decl.title) ?? pkg.name;
	const themeColor = nonEmpty(decl.themeColor) ?? '#000000';
	let icons = null;
	if (decl.icons !== undefined) {
		if (!Array.isArray(decl.icons) || decl.icons.some((i) => !nonEmpty(i?.src) || !nonEmpty(i?.sizes))) {
			throw new Error(
				`[gameResolve] '${pkg.name}': "game.icons" must be a list of { src, sizes, type?, purpose? }`
			);
		}
		icons = decl.icons.map((i) => ({
			// Relative to the game's public/, which is served at the site root — and kept
			// relative, so it resolves against the manifest whatever base the shell builds with.
			src: i.src.trim().replace(/^\/+/, ''),
			sizes: i.sizes.trim(),
			type: nonEmpty(i.type) ?? (i.src.endsWith('.svg') ? 'image/svg+xml' : 'image/png'),
			...(nonEmpty(i.purpose) ? { purpose: i.purpose.trim() } : {}),
		}));
	}
	return {
		title,
		shortName: nonEmpty(decl.shortName) ?? title,
		description: nonEmpty(decl.description) ?? nonEmpty(pkg.description) ?? '',
		themeColor,
		backgroundColor: nonEmpty(decl.backgroundColor) ?? themeColor,
		icons,
	};
}

/** The `.` export of a package, resolved to an absolute file path. */
function entryOf({ dir, pkg }) {
	const dot = pkg.exports?.['.'];
	const rel = typeof dot === 'string' ? dot : (dot?.development ?? dot?.import ?? dot?.default ?? 'src/index.ts');
	return path.resolve(dir, rel);
}

/** Where a shell writes what it builds from a game: always inside that game's own folder. */
function gameOutput(dir) {
	const electron = path.join(dir, 'dist-electron');
	return {
		web: path.join(dir, 'dist'),
		electronRenderer: path.join(electron, 'renderer'),
		electronRelease: path.join(electron, 'release'),
		sizeReport: path.join(dir, 'size-report'),
	};
}

/**
 * A game in a folder of its own, outside the workspace: `GAME_DIR` names it. That is how the
 * `domgame` CLI mounts the project it is run in, and `pnpm shell -Game <path>` uses it too.
 */
function externalGame(dir) {
	const pkg = readJSON(path.join(dir, 'package.json'));
	if (!pkg?.name) throw new Error(`[gameResolve] GAME_DIR=${dir} holds no package.json with a name`);
	return { name: pkg.name, dir, relDir: dir.split(path.sep).join('/'), pkg };
}

/**
 * Resolve a game by package name or directory name; with no name, `GAME_DIR` (a game outside the
 * workspace) wins over `GAME`.
 * Returns `{ name, dir, entry, publicDir, assetsDir, identity, … }` — `entry` is absolute, so a shell can
 * alias to it without needing a node_modules symlink; `publicDir` is `<dir>/public` when it
 * exists (files that must not go through the JS module graph, served as-is), else null;
 * `assetsDir` is `<dir>/assets` when it exists — the game's own runtime asset tree, listed at
 * startup through `webdirlist` (docs/agent/assets.md), else null; `identity` is
 * {@link readGameIdentity} — the title, colours and icons the shell presents the game with.
 *
 * Both are **per game**. A shared tree at the repo root would mean every game carries every
 * other game's audio into its build, and "what is in `characters/`?" would answer with somebody
 * else's characters.
 */
export function resolveGame(name) {
	if (name === undefined && process.env.GAME_DIR) return describeGame(externalGame(path.resolve(process.env.GAME_DIR)), true);
	name ??= process.env.GAME || DEFAULT_GAME;
	const games = listGames();
	const hit =
		games.find((p) => p.name === name) ??
		games.find((p) => path.basename(p.dir) === name) ??
		// A package without the marker, asked for by name: allow it, but only if it has an entry.
		listWorkspacePackages().find((p) => (p.name === name || path.basename(p.dir) === name) && p.pkg.exports?.['.']);

	if (!hit) {
		const available = games.map((p) => `${p.name} (${p.relDir})`).join(', ') || '<none>';
		throw new Error(`[gameResolve] unknown game '${name}' — available: ${available}`);
	}

	return describeGame(hit, false);
}

function describeGame(hit, external) {
	const entry = entryOf(hit);
	if (!fs.existsSync(entry)) {
		throw new Error(`[gameResolve] game '${hit.name}' has no entry at ${entry}`);
	}
	const publicDir = path.join(hit.dir, 'public');
	const assetsDir = path.join(hit.dir, 'assets');
	const identity = readGameIdentity(hit.pkg);
	// A declared icon that is not there would ship a manifest pointing at a 404 — say so now.
	for (const icon of identity.icons ?? []) {
		if (!fs.existsSync(path.join(publicDir, icon.src))) {
			throw new Error(
				`[gameResolve] game '${hit.name}' declares icon '${icon.src}', but ${path.join(publicDir, icon.src)} does not exist`
			);
		}
	}
	return {
		name: hit.name,
		dir: hit.dir,
		entry,
		publicDir: fs.existsSync(publicDir) ? publicDir : null,
		assetsDir: fs.existsSync(assetsDir) ? assetsDir : null,
		output: gameOutput(hit.dir),
		identity,
		external,
		// The workspace when there is one; an external game's own folder holds its node_modules,
		// and with them an installed `@hocti/domgame`.
		serveRoots: [...new Set([repoRoot, hit.dir, fs.realpathSync(frameworkRoot)].filter(Boolean))],
	};
}
