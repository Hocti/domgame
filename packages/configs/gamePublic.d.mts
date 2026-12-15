/**
 * Serves `<game>/public/**` in dev and copies it into the build output.
 * Returns null when the game has no public/ dir — vite ignores null plugins.
 *
 * Typed structurally rather than as vite's `Plugin` on purpose: @mono/configs must not
 * depend on vite (it is consumed by packages that never see a bundler).
 */
export declare function gamePublic(
	publicDir: string | null | undefined,
): { name: string; [hook: string]: unknown } | null;
