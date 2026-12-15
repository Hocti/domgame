import type { GameIdentity } from './gameResolve.d.mts';

/**
 * Fills the `%GAME_TITLE%`, `%GAME_SHORT_NAME%`, `%GAME_DESCRIPTION%`, `%GAME_THEME_COLOR%` and
 * `%GAME_BACKGROUND_COLOR%` placeholders in a shell's index.html from the mounted game's
 * identity (`resolveGame().identity`), so no shell ever spells a game's name.
 *
 * Typed structurally rather than as vite's `Plugin` on purpose: @mono/configs must not
 * depend on vite (it is consumed by packages that never see a bundler).
 */
export declare function gameIdentity(identity: GameIdentity): { name: string; [hook: string]: unknown };
