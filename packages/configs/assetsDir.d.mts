/** The URL prefix a game's asset tree is served under, in dev and in a build alike. */
export declare const ASSETS_BASE: string;

/**
 * Serves the mounted game's `assets/` tree (`resolveGame().assetsDir`) and keeps its `files.txt`
 * manifest current — regenerated per request in dev, written once beside the copied tree at
 * build. One tree per game, never a shared one.
 *
 * Unlike `gamePublic`, this never returns null: a game with no `assets/` gets an **empty** index
 * rather than a 404, because every game awaits its index before it starts and "no assets" must
 * not look like "broken build".
 *
 * Typed structurally rather than as vite's `Plugin` on purpose: @mono/configs must not
 * depend on vite (it is consumed by packages that never see a bundler).
 */
export declare function assetsDir(
	dir: string | null | undefined,
	options?: { base?: string }
): { name: string; [hook: string]: unknown };
