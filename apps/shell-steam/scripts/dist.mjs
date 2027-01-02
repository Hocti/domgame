// electron-builder, with the mounted game's identity applied.
//
// electron-builder.yml is the *shell's* packaging config — targets, asar rules, which native
// modules to unpack. None of that changes per game. What does change is the identity of the
// thing being shipped: appId, productName, copyright, icons. Those
// belong to the game, so they come from `games/<game>/electron-builder.json` (see
// @mono/configs/gameEnv → loadGameBuildConfig) and are applied as `-c.<dotted>=<value>` CLI
// overrides, which beat any value in the yml.
//
// Doing it as CLI overrides rather than generating a config file is what keeps this working for
// `dist:remote:*` too — those pass `--config electron-builder.remote-dev.yml`, and the game's
// identity has to override whichever base config the caller chose.
//
// Every argument after the script is forwarded untouched:
//   node scripts/dist.mjs --win
//   node scripts/dist.mjs --config electron-builder.remote-dev.yml -wml
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveGame } from '@mono/configs/gameResolve';
import { loadGameBuildConfig } from '@mono/configs/gameEnv';
import { writeSteamInputLayout } from 'steam_api/node';

const shellDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
writeSteamInputLayout(path.join(shellDir, 'dist-electron', 'steam-input'));
const game = resolveGame();
// productName defaults to the game's own title (package.json `"game".title`, else its package
// name), so a game with no electron-builder.json still ships under its own name rather than the
// shell's placeholder. Its electron-builder.json, when present, wins.
const config = { productName: productNameOf(game.identity.title), ...loadGameBuildConfig(game) };

/** A title is free text; a productName becomes file and folder names. */
function productNameOf(title) {
	return title.replace(/^@/, '').replace(/[\\/:*?"<>|]+/g, '-');
}

/**
 * `{ directories: { buildResources: 'icons' } }` → `[['directories.buildResources', 'icons']]`.
 * Arrays are refused: `win.target` and friends are lists of objects that do not survive a
 * `-c.` flag, and they are the shell's business anyway.
 */
function flatten(value, prefix = '') {
	return Object.entries(value).flatMap(([key, v]) => {
		if (key.startsWith('_')) return []; // `_comment` and friends — JSON has no comment syntax
		const dotted = prefix ? `${prefix}.${key}` : key;
		if (Array.isArray(v)) {
			throw new Error(
				`[dist] electron-builder.json for '${game.name}': '${dotted}' is an array. ` +
					`Per-game overrides must be scalars — put list-shaped config in the shell's electron-builder.yml.`
			);
		}
		if (v && typeof v === 'object') return flatten(v, dotted);
		return [[dotted, String(v)]];
	});
}

const entries = flatten(config);
if (entries.some(([key]) => key === 'directories.output')) {
	throw new Error(
		`[dist] electron-builder.json for '${game.name}' sets directories.output; remove it. ` +
			`Every game's installers land in its own dist-electron/release/.`
	);
}
// buildResources holds the game's icons and electron-builder resolves it against the shell's
// project dir, so a path written relative to the game (the only thing the game's author can
// reasonably know) is rebased here.
for (const entry of entries) {
	if (entry[0] !== 'directories.buildResources' || path.isAbsolute(entry[1])) continue;
	entry[1] = path.relative(shellDir, path.resolve(game.dir, entry[1])).split(path.sep).join('/');
}

// The remote-dev artefact is a *separate* thing from the shipped game — its own appId, its own
// name, its own output folder — and electron-builder.remote-dev.yml says so by suffixing the
// shell's defaults. A `-c.appId=` override would flatten that back onto the real game's id, so
// the same suffixes are re-applied on top of the game's identity instead.
const REMOTE_DEV = {
	appId: (v) => `${v}.remote-dev`,
	productName: (v) => `${v} Remote Dev`,
};
const remoteDev = process.argv.includes('electron-builder.remote-dev.yml');
if (remoteDev) {
	for (const entry of entries) entry[1] = REMOTE_DEV[entry[0]]?.(entry[1]) ?? entry[1];
}

const overrides = entries.map(([k, v]) => `-c.${k}=${v}`);
console.log(`[dist] ${game.name}: ${overrides.join(' ')}`);

const child = spawn('electron-builder', [...overrides, ...process.argv.slice(2)], {
	stdio: 'inherit',
	cwd: shellDir,
	env: {
		...process.env,
		// Relative on purpose: electron-builder joins a file set's `from` to the project folder before
		// it expands the variable, and an absolute path would silently match nothing.
		GAME_RENDERER_DIR: path.relative(shellDir, game.output.electronRenderer).split(path.sep).join('/'),
		GAME_RELEASE_DIR: game.output.electronRelease + (remoteDev ? '-remote-dev' : ''),
	},
	shell: process.platform === 'win32', // let Windows resolve electron-builder.cmd
});
child.on('exit', (code) => process.exit(code ?? 0));
