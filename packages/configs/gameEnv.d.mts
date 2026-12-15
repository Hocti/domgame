import type { ResolvedGame } from './gameResolve.d.mts';

/** KEY=VALUE pairs read from one `.env`; `{}` when the file is absent or unreadable. */
export declare function parseEnvFile(file: string): Record<string, string>;

/** Directories that may hold a game's config, lowest precedence first. */
export declare function gameConfigDirs(game?: ResolvedGame): string[];

/** `.env` paths for a game, lowest precedence first. They need not exist. */
export declare function gameEnvFiles(game?: ResolvedGame): string[];

/** Every `.env` a game owns, merged; later files win. */
export declare function loadGameEnv(game?: ResolvedGame): Record<string, string>;

/** Per-game electron-builder overrides (`<dir>/electron-builder.json`), merged. */
export declare function loadGameBuildConfig(game?: ResolvedGame): Record<string, unknown>;
