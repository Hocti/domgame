/**
 * Turn the Remote Dev launcher's user input into the one URL Electron is allowed to load.
 *
 * A remote dev server is deliberately trusted: it serves the game's JavaScript into an
 * Electron window with the game's preload. Restricting this to HTTP(S), and not accepting
 * credentials accidentally pasted into the field, keeps the launcher narrow without making
 * a Vite server behind a path or query impossible to use.
 */
export function normaliseRemoteDevUrl(raw: string): string | undefined {
	try {
		const url = new URL(raw.trim());
		if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.username || url.password)
			return undefined;
		url.hash = '';
		return url.href;
	} catch {
		return undefined;
	}
}
