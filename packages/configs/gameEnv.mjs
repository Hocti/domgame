// The one place that answers "what configuration belongs to *this* game?".
//
// A shell is game-agnostic, but some of the things it needs are not: the Steam application id,
// the electron-builder identity (appId / productName / icon), a game's own server URL. Those
// used to live in apps/shell-steam/.env, which meant one shell could only ever ship one game
// and a private game's appid had to be pasted into the public repo to build it.
//
// They now live beside the game, and travel with the game's own git repo:
//
//   games/<game>/.env                  shared by every package in that game's repo
//   games/<game>/<pkg>/.env            overrides, for the mounted package only
//   games/<game>/electron-builder.json per-game installer identity (see loadGameBuildConfig)
//
// scripts/shell.mjs merges the .env files into the child process's environment before it spawns
// vite/electron, so everything downstream — including apps/shell-steam/electron/env.ts, which
// already prefers a real process env var — picks them up with no further plumbing.
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, resolveGame } from './gameResolve.mjs';

/** `games/` itself — a game directly under it has no private repo root to inherit from. */
const GAMES_ROOT = repoRoot && path.join(repoRoot, 'games');

/**
 * Minimal KEY=VALUE `.env` parser: `#` comments, blank lines, optional surrounding quotes.
 * A missing or unreadable file is `{}` — "this game says nothing" is not an error.
 *
 * apps/shell-steam/electron/env.ts holds a second copy of this. That is deliberate: it is
 * compiled to CommonJS and runs in the electron main process, which cannot import this ESM
 * module. Keep the two in step.
 */
export function parseEnvFile(file) {
	let text;
	try {
		text = fs.readFileSync(file, 'utf8');
	} catch {
		return {};
	}
	const out = {};
	for (const line of text.split(/\r?\n/)) {
		if (/^\s*(#|$)/.test(line)) continue;
		const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
		if (m) out[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
	}
	return out;
}

/**
 * The directories a game's configuration may live in, lowest precedence first: the game's
 * private repo root, then the mounted package itself.
 *
 * The repo root is only included when it is not `games/` — otherwise a flat game like
 * games/ui-template would inherit a stray `games/.env` shared with every other game, which is
 * exactly the "one shared config" this module exists to abolish.
 */
export function gameConfigDirs(game = resolveGame()) {
	const dirs = [];
	const parent = path.dirname(game.dir);
	if (!game.external && parent !== GAMES_ROOT && parent.startsWith(repoRoot + path.sep)) dirs.push(parent);
	dirs.push(game.dir);
	return dirs;
}

/** The `.env` paths for a game, lowest precedence first. They need not exist. */
export function gameEnvFiles(game = resolveGame()) {
	return gameConfigDirs(game).map((d) => path.join(d, '.env'));
}

/** Every `.env` a game owns, merged. Later files win. */
export function loadGameEnv(game = resolveGame()) {
	return Object.assign({}, ...gameEnvFiles(game).map((f) => parseEnvFile(f)));
}

/**
 * Per-game electron-builder overrides from `<dir>/electron-builder.json`, merged shallowly with
 * the package's own copy winning. apps/shell-steam/scripts/dist.mjs flattens this to
 * `-c.<dotted>=<value>` CLI arguments, which beat the shell's electron-builder.yml — so a game
 * owns its appId, productName and installer output folder without the public shell naming it.
 */
export function loadGameBuildConfig(game = resolveGame()) {
	const out = {};
	for (const dir of gameConfigDirs(game)) {
		const file = path.join(dir, 'electron-builder.json');
		try {
			Object.assign(out, JSON.parse(fs.readFileSync(file, 'utf8')));
		} catch {
			/* absent or unparsable — the shell's own defaults stand */
		}
	}
	return out;
}
