/** The marker a shell's CSS puts where the mounted game's `@source` should go. */
export declare const GAME_SOURCE_MARK: string;

/**
 * Vite plugin: replaces `GAME_SOURCE_MARK` in CSS with an `@source` for `<gameDir>/src`.
 *
 * Typed structurally rather than as vite's `Plugin` on purpose: @mono/configs must not depend
 * on vite (it is consumed by packages that never see a bundler).
 */
export declare function gameTailwind(gameDir: string): { name: string; [hook: string]: unknown };
