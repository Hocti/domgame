// The Steam desktop shell. Its window, shape rules, display IPC, dev menu bar and app lifecycle
// all come from the `electron_shell` package.
//
// What is left is the Steam half: init the SDK before the window exists (which also registers
// the steam:* ipc handlers the renderer asks its startup questions through), and hand the
// result to the preload via argv — no ipc timing race.
import path from 'node:path';
import { app } from 'electron';
import { bootShell } from 'electron_shell';
import { initSteamShell } from './steam';

const steam = initSteamShell();

/** Unpackaged only: a packaged app carries one game inside itself and ships no `@mono/configs`. */
const mountedGame = app.isPackaged
	? undefined
	: import('@mono/configs/gameResolve').then(({ resolveGame }) => resolveGame());

/** electron-builder.yml puts the mounted game's renderer at `dist/` inside the packaged app. */
const indexHtml = mountedGame
	? mountedGame.then((game) => path.join(game.output.electronRenderer, 'index.html'))
	: path.join(__dirname, '../dist/index.html');

/**
 * The mounted game's own `assets/` directory, for an unpackaged run — so replacing a `.wav` is
 * live with no build step, and so the tree is *that game's*, never a shared one.
 *
 * It goes through `gameResolve`, the same module `vite.config.ts` asks, rather than guessing a
 * path: only that knows which game `GAME=` selected and that a game may live in `games/` or in
 * a private game under `games/`. Asynchronous because that module is ESM and this file is CommonJS;
 * `bootShell` accepts the promise and nothing needs it before the renderer's first scan.
 *
 * A packaged app never asks: `resolveAssetsDir` reads its own `dist/assets`.
 */
function gameAssetsDir(): Promise<string | undefined> {
	if (!mountedGame) return Promise.resolve(undefined);
	return mountedGame
		.then((game) => game.assetsDir ?? undefined)
		.catch((err) => {
			console.warn('[files] cannot resolve the game assets dir:', err);
			return undefined;
		});
}

bootShell({
	preload: path.join(__dirname, 'preload.js'),
	indexHtml,
	gameAssetsDir: gameAssetsDir(),
	extraArguments: [
		`--steam-available=${steam.available ? '1' : '0'}`,
		`--steam-gamepads=${steam.gamepads ? '1' : '0'}`,
		`--steam-appid=${steam.appId}`,
		`--steam-name=${steam.playerName ?? ''}`,
		`--steam-id=${steam.steamId ?? ''}`,
	],
});
