// pnpm play [web|steam] [-G <game>] [--build]
//
// Shorthand for `pnpm shell -F shell-web|shell-steam -G <game>`. Remembers the last shell
// and game used in .play-state.json at the repo root, so once you've picked them, plain
// `pnpm play` reruns the same thing.
//
// Examples:
//   pnpm play                              # rerun with the last-used shell and game (default: web, multiplay-template)
//   pnpm play web                          # dev shell-web with the last-used game, remember shell-web
//   pnpm play steam -G ui-template         # dev shell-steam with ui-template, remember both
//   pnpm play --build                      # production build, last-used shell and game
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_GAME, listGames, resolveGame } from '../packages/configs/gameResolve.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stateFile = path.join(repoRoot, '.play-state.json');

const SHELLS = { web: 'shell-web', steam: 'shell-steam' };
const DEFAULT_TARGET = 'web';

const argv = process.argv.slice(2);

// A leading `web`/`steam` picks the shell; anything else (a flag, or nothing) means "use
// whatever was used last", and the whole argv is passed through as-is.
let target;
let rest;
if (SHELLS[argv[0]]) {
	target = argv[0];
	rest = argv.slice(1);
} else {
	target = readState().target ?? DEFAULT_TARGET;
	rest = argv;
}

let game;
for (let i = 0; i < rest.length; i++) {
	const a = rest[i];
	if (a === '-G' || a === '--game' || a === '-Game') game = rest[++i];
}

if (!game) {
	game = readState().game ?? DEFAULT_GAME;
	rest.push('-G', game);
}

// Fail here (with the same "available games" hint shell.mjs gives) rather than remembering
// a game name that doesn't resolve to anything.
try {
	game = resolveGame(game).name;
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

writeState({ target, game });

const shell = SHELLS[target];
console.log(`[play] ${shell}  (GAME=${game})`);

const result = spawnSync('pnpm', ['shell', '-F', shell, ...rest], {
	stdio: 'inherit',
	shell: process.platform === 'win32', // let Windows resolve pnpm.cmd
});
process.exit(result.status ?? 0);

function readState() {
	try {
		return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
	} catch {
		return {};
	}
}

function writeState(state) {
	fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n');
}
