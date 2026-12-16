import type { ResolvedGame } from './gameResolve.d.mts';

/**
 * Resolves a workspace-external game's framework imports (`controlwrap`, `platform_env`, …) from
 * the `@hocti/domgame` package. Null for a game inside the workspace. Typed loosely on purpose: this
 * package must not depend on vite.
 */
export declare function gameImports(game: ResolvedGame): any;
