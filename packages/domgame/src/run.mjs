// `domgame dev|build|start`: runs a shell against the game in the current folder.
// Only an installed `@hocti/domgame` carries the shells; the workspace runs them with `pnpm shell`.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { frameworkRoot, isGameMarker, repoRoot, resolveGame } from '@mono/configs/gameResolve';
import { loadGameEnv } from '@mono/configs/gameEnv';

const STEAM_DEV_PORT = 5179;

/** Runs to completion; rejects on a non-zero exit. */
function exec(file, args, options) {
	return new Promise((resolve, reject) => {
		spawn(file, args, { stdio: 'inherit', ...options })
			.on('error', reject)
			.on('exit', (code, signal) => (code === 0 ? resolve() : reject(new Error(`${path.basename(args[0] ?? file)} ${signal ?? `exited with ${code}`}`))));
	});
}

async function untilServing(url, child) {
	for (;;) {
		if (child.exitCode !== null) throw new Error('the dev server stopped before it was ready');
		if (await fetch(url).then(() => true, () => false)) return;
		await new Promise((r) => setTimeout(r, 250));
	}
}

export async function run(command, [target = 'web', ...extra]) {
	if (repoRoot) throw new Error('Inside the workspace, run a game with: pnpm shell -F shell-web -Game <name or folder>');
	if (target !== 'web' && target !== 'steam') throw new Error(`unknown version "${target}": web or steam`);
	if (target === 'web' && command === 'start') throw new Error('"start" is for the steam version');

	const gameDir = process.cwd();
	process.env.GAME_DIR = gameDir;
	const game = resolveGame();
	if (!isGameMarker(JSON.parse(fs.readFileSync(path.join(gameDir, 'package.json'), 'utf8')).game)) {
		throw new Error(`${gameDir} is not a game: its package.json has no "game" entry`);
	}

	const env = { ...loadGameEnv(game), ...process.env };
	const sdk = path.join(gameDir, 'steamworks_sdk');
	if (!env.STEAMWORKS_SDK_PATH && fs.existsSync(sdk)) env.STEAMWORKS_SDK_PATH = sdk;

	const shellDir = path.join(frameworkRoot, `shell-${target}`);
	const node = (script, args = [], more = {}) => exec(process.execPath, [script, ...args], { cwd: shellDir, env, ...more });
	const vite = path.join(path.dirname(createRequire(path.join(frameworkRoot, 'package.json')).resolve('vite/package.json')), 'bin', 'vite.js');

	if (target === 'web') return node(vite, command === 'build' ? ['build'] : []);

	let electron;
	try {
		electron = createRequire(path.join(gameDir, 'package.json'))('electron');
	} catch {
		throw new Error('The steam version needs electron: npm install --save-dev electron');
	}
	const prepareEnv = () => node(path.join(shellDir, 'scripts', 'prepare-shell-env.mjs'));

	if (command === 'dev') {
		await prepareEnv();
		const server = spawn(process.execPath, [vite], { cwd: shellDir, env, stdio: 'inherit' });
		try {
			await untilServing(`http://localhost:${STEAM_DEV_PORT}/`, server);
			await exec(electron, ['.', `--dev-server=http://localhost:${STEAM_DEV_PORT}`, ...extra], { cwd: shellDir, env });
		} finally {
			server.kill();
		}
		return;
	}
	await prepareEnv();
	if (command === 'start') return exec(electron, ['.', ...extra], { cwd: shellDir, env });
	await node(vite, ['build']);
}
