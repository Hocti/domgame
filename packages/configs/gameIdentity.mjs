// Vite plugin: write the mounted game's identity into the shell's index.html.
//
// A shell's index.html names no game. It carries placeholders instead —
//
//   %GAME_TITLE%  %GAME_SHORT_NAME%  %GAME_DESCRIPTION%  %GAME_THEME_COLOR%  %GAME_BACKGROUND_COLOR%
//
// — and this plugin fills them from `resolveGame().identity` (gameResolve.mjs → readGameIdentity)
// in dev and in a build alike. The electron shells need nothing more: a BrowserWindow takes its
// title from the page's <title>.
//
// It runs as an `order: 'pre'` hook so the placeholders are gone before vite's own `%ENV%`
// substitution sees them (vite would otherwise warn that they are not env variables). An
// unknown `%GAME_…%` is an error rather than a silent leftover in a shipped title bar.

const KEYS = {
	GAME_TITLE: 'title',
	GAME_SHORT_NAME: 'shortName',
	GAME_DESCRIPTION: 'description',
	GAME_THEME_COLOR: 'themeColor',
	GAME_BACKGROUND_COLOR: 'backgroundColor',
};

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** @param {import('./gameResolve.d.mts').GameIdentity} identity */
export function gameIdentity(identity) {
	return {
		name: 'game-identity',
		transformIndexHtml: {
			order: 'pre',
			handler(html) {
				return html.replace(/%(GAME_[A-Z_]+)%/g, (_, key) => {
					if (!(key in KEYS)) {
						throw new Error(
							`[gameIdentity] index.html uses %${key}%, which is not one of ${Object.keys(KEYS).join(', ')}`
						);
					}
					return escapeHtml(identity[KEYS[key]]);
				});
			},
		},
	};
}
