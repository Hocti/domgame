// Points Tailwind at the mounted game's source tree.
//
// Why this is not just an `@source` line in the shell's app.css: Tailwind skips anything
// gitignored when a `@source` contains a wildcard, and a private game is gitignored by the
// public repo on purpose (root .gitignore → the games/ whitelist). So
// a wildcard `@source` over the games folder matches the two public templates and silently drops the
// private game — the build succeeds, the game mounts, and every class it uses is missing. An
// explicit, wildcard-free directory is scanned regardless of gitignore, and that is what this
// plugin writes in: the absolute path of the game that GAME actually resolved to.
//
// It also fixes what the old wildcard cost: every game's classes went into every build, because
// CSS could not know which game was mounted. Now exactly one game's tree is scanned.
import path from 'node:path';

/** The marker a shell's CSS puts where the mounted game's `@source` should go. */
export const GAME_SOURCE_MARK = '/* @mono:game-source */';

/**
 * Replaces `GAME_SOURCE_MARK` in any CSS file with an `@source` for `<gameDir>/src`.
 *
 * Typed/structured as a bare vite plugin object rather than importing vite's `Plugin`: this
 * package must not depend on vite. `enforce: 'pre'` so the substitution lands before
 * @tailwindcss/vite reads the file.
 */
export function gameTailwind(gameDir) {
	const src = path.join(gameDir, 'src').split(path.sep).join('/');
	return {
		name: 'mono-game-tailwind-source',
		enforce: 'pre',
		transform(code, id) {
			if (!id.endsWith('.css') || !code.includes(GAME_SOURCE_MARK)) return null;
			return { code: code.replace(GAME_SOURCE_MARK, `@source '${src}/**/*.{ts,html}';`), map: null };
		},
	};
}
