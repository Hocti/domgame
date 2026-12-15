// What the public root repo may not contain: the games that live in gitignored folders under
// games/, by folder name and by every package name inside them. Read from git and the workspace,
// never written down, so a new private game is covered the moment its folder exists.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { listWorkspacePackages, repoRoot } from '../packages/configs/gameResolve.mjs';

/** Games whose own repository is public: naming them leaks nothing. */
export const PUBLISHED_GAMES = new Set(['tanks']);

/** Folders under games/ that the root repo ignores — the games that are not part of it. */
export function ignoredGames() {
	const dirs = fs
		.readdirSync(path.join(repoRoot, 'games'), { withFileTypes: true })
		.filter((d) => d.isDirectory())
		.map((d) => `games/${d.name}`);
	if (!dirs.length) return [];
	let out = '';
	try {
		out = execFileSync('git', ['check-ignore', ...dirs], { cwd: repoRoot, encoding: 'utf8' });
	} catch (e) {
		out = e.stdout ?? '';
	}
	return out.split('\n').filter(Boolean);
}

/** For each ignored game: its folder and the npm names of the packages inside it. */
export function ignoredGamePackages() {
	const games = ignoredGames();
	const pkgs = listWorkspacePackages();
	return games.map((dir) => ({
		dir,
		name: path.basename(dir),
		packages: pkgs.filter((p) => p.relDir === dir || p.relDir.startsWith(dir + '/')).map((p) => p.name),
	}));
}
