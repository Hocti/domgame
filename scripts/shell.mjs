// pnpm shell -F <shell> -Game <game> [--build | --report]
//
// Runs one shell (dev by default, or a production build with --build) against a chosen
// game. pnpm has no native flag for "which game", so this thin wrapper sets the GAME env
// var that each shell's vite.config.ts feeds to @mono/configs/gameResolve — and hands the
// child the game's own `.env` (STEAM_APP_ID and friends), which travels with the game's repo
// rather than being pasted into the shell. See @mono/configs/gameEnv.
//
// Examples:
//   pnpm shell -F shell-web -Game ui-template            # dev shell-web with the UI template
//   pnpm shell -F shell-web -Game <your-game>            # dev shell-web with a private game
//   pnpm shell -F shell-web -Game ../my-game             # a game in a folder outside the workspace
//   pnpm shell -F shell-web --build                      # production build, default game
//   pnpm shell -F shell-web -Game ui-template --report   # what the JS bundle's bytes are spent on
//   pnpm shell --filter shell-steam --game ui-template
//
// Defaults: game = DEFAULT_GAME (multiplay-template), mode = dev.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_GAME, listGames, listWorkspacePackages, resolveGame } from '../packages/configs/gameResolve.mjs';
import { gameEnvFiles, loadGameEnv } from '../packages/configs/gameEnv.mjs';

const argv = process.argv.slice(2);

let shell;
let game = DEFAULT_GAME;
let build = false;
let report = false;

for (let i = 0; i < argv.length; i++) {
	const a = argv[i];
	if (a === '-F' || a === '--filter') shell = argv[++i];
	else if (a === '-Game' || a === '--game' || a === '-G') game = argv[++i];
	else if (a === '--build' || a === '-b') build = true;
	else if (a === '--report') build = report = true;
	else {
		console.error(`shell.mjs: unknown argument "${a}"`);
		process.exit(1);
	}
}

if (!shell) {
	console.error('shell.mjs: missing -F <shell> (e.g. -F shell-web)');
	process.exit(1);
}

if (report && shell !== 'shell-web') {
	console.error('shell.mjs: --report only works with -F shell-web');
	process.exit(1);
}

// Fail here rather than deep inside a vite build with an unresolvable import, and say what
// the available games actually are.
// A path rather than a name: a game outside the workspace (the kind `domgame create` makes),
// mounted against this workspace's source instead of an installed `@hocti/domgame`.
const outside = /^\.|[\\/]/.test(game) && fs.existsSync(path.join(path.resolve(game), 'package.json'));
if (outside) process.env.GAME_DIR = path.resolve(game);

let resolved;
try {
	resolved = outside ? resolveGame() : resolveGame(game);
} catch (err) {
	console.error(String(err.message ?? err));
	console.error(
		`available games: ${
			listGames()
				.map((g) => g.name)
				.join(', ') || '<none>'
		}`
	);
	process.exit(1);
}

const mode = build ? 'build' : 'dev';

// Vite refuses a second dev server per project. The usual holder is one an agent session started
// and never stopped, still running days later, so name it with its age and how to stop it.
function runningDevServer(shellName) {
	const dir = listWorkspacePackages().find((p) => p.name === shellName)?.dir;
	const lockDir = dir && path.join(dir, 'node_modules', '.vite', 'lock');
	if (!lockDir || !fs.existsSync(lockDir)) return undefined;
	for (const file of fs.readdirSync(lockDir).filter((f) => f.endsWith('.json'))) {
		const lockPath = path.join(lockDir, file);
		let record;
		try {
			record = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
			process.kill(record.pid, 0);
		} catch {
			continue;
		}
		if (record.command === 'dev') return { ...record, since: fs.statSync(lockPath).mtime };
	}
	return undefined;
}

const running = mode === 'dev' && runningDevServer(shell);
if (running) {
	console.error(
		`[shell] ${shell} dev is already running at ${running.urls?.local?.[0] ?? '?'} (PID ${running.pid}, since ${running.since.toLocaleString()}).\n` +
			`[shell] Use that one, or stop it first: kill ${running.pid}`
	);
	process.exit(1);
}
// A production build resolves every workspace library to its `dist/` (the "development"
// export condition only applies under a dev server), so the libraries have to be built first
// — `<pkg>...` is pnpm for "this package and everything it depends on", in dependency order,
// skipping the ones with no build script. Without it the shell happily bundled whatever dist/
// happened to be lying on disk, which is how a file:// build came to be months behind the
// source while `pnpm dev` looked perfect.
//
// The shell no longer depends on any game, so the game is filtered in explicitly — that is
// what drags controlwrap/domgameui/… into the build for a game the shell has never heard of.
//
// Dev needs none of this: the dev server resolves those same packages to their src/.
const filters = build ? ['--filter', `${shell}...`, '--filter', `${outside ? '@hocti/domgame' : resolved.name}...`] : ['--filter', shell];

// The game's own config, from its repo. Spread *under* process.env: a real environment
// variable still wins, so `STEAM_APP_ID=480 pnpm play steam` overrides for one run — the same
// precedence apps/shell-steam/electron/env.ts applies inside the electron main process.
const gameEnv = loadGameEnv(resolved);
const envFiles = gameEnvFiles(resolved).filter((f) => fs.existsSync(f));
console.log(`[shell] ${mode} ${shell}  (GAME=${resolved.name})`);
if (envFiles.length) console.log(`[shell] game env: ${envFiles.join(', ')}`);

const child = spawn('pnpm', [...filters, mode], {
	stdio: 'inherit',
	env: { ...gameEnv, ...process.env, GAME: resolved.name, ...(report && { SIZE_REPORT: '1' }) },
	shell: process.platform === 'win32', // let Windows resolve pnpm.cmd
});
child.on('exit', (code) => process.exit(code ?? 0));
