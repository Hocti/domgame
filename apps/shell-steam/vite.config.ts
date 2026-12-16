import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { resolveGame, sourcePackageNames } from '@mono/configs/gameResolve';
import { gameImports } from '@mono/configs/gameImports';
import { gamePublic } from '@mono/configs/gamePublic';
import { gameTailwind } from '@mono/configs/gameTailwind';
import { assetsDir } from '@mono/configs/assetsDir';
import { gameIdentity } from '@mono/configs/gameIdentity';

// Which game this shell mounts. Set by scripts/shell.mjs (`-Game ui-template`) or `GAME=…`.
// main.ts always imports the bare specifier 'game'; the alias below points it at the choice.
// The game may live anywhere the workspace can see it, including a private game that is its
// own mono repo (games/<game>/<package>) and gitignored by this repo.
const game = resolveGame();
console.log(`[shell-steam] GAME=${game.name}`);

// base: './' — the built page is loaded from disk via file:// (win.loadFile).
export default defineConfig({
	base: './',
	// `pnpm dev` serves the renderer from here and electron loads the URL instead of a file.
	// Plain http (not shell-web's self-signed https) so electron needs no cert exception.
	// fs.allow: the game entry is outside this shell's root.
	server: { port: 5179, strictPort: true, fs: { allow: game.serveRoots } },
	resolve: { alias: { game: game.entry } },
	// assetsDir: vite's own hashed output moves out of `assets/`, which belongs entirely to the
	// game's runtime asset tree that the `assetsDir()` plugin copies there.
	build: { outDir: game.output.electronRenderer, emptyOutDir: true, assetsDir: 'chunks' },
	// The game's assets tree is copied into the build so the packaged file:// page can load it;
	// the listing itself comes from the main process reading the real directory, not files.txt.
	// gameTailwind before tailwindcss(): it rewrites app.css's game-source marker into an
	// @source for the resolved game, which a wildcard cannot do for a gitignored private game.
	// gameIdentity: the page's <title> (which the BrowserWindow adopts), theme colour and
	// background come from the game, never from this shell.
	plugins: [
		gameIdentity(game.identity),
		gameImports(game),
		gameTailwind(game.dir),
		tailwindcss(),
		gamePublic(game.publicDir),
		assetsDir(game.assetsDir),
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
