/** The workspace root; null in an installed `@hocti/domgame` package. */
export declare const repoRoot: string | null;
/** The `@hocti/domgame` package directory: every framework module resolves from here. */
export declare const frameworkRoot: string;
export declare const DEFAULT_GAME: string;

export interface WorkspacePackage {
	/** package.json name */
	name: string;
	/** absolute directory */
	dir: string;
	/** repo-relative directory, forward slashes */
	relDir: string;
	pkg: Record<string, unknown> & { name: string; game?: boolean | GameDeclaration };
}

/** One PWA icon, as a game declares it. `src` is relative to the game's `public/` folder. */
export interface GameIcon {
	src: string;
	sizes: string;
	type?: string;
	purpose?: string;
}

/** The object form of a package.json `"game"` marker. Every field is optional. */
export interface GameDeclaration {
	title?: string;
	shortName?: string;
	description?: string;
	themeColor?: string;
	backgroundColor?: string;
	icons?: GameIcon[];
}

/** {@link GameDeclaration} with every default applied — what a shell presents the game as. */
export interface GameIdentity {
	/** window / tab title, PWA name, installer productName fallback; defaults to the package name */
	title: string;
	/** PWA short_name; defaults to title */
	shortName: string;
	/** defaults to the package.json description, else '' */
	description: string;
	/** defaults to #000000 */
	themeColor: string;
	/** defaults to themeColor */
	backgroundColor: string;
	/** null when undeclared — the shell then uses its own neutral icons */
	icons: (GameIcon & { type: string })[] | null;
}

export interface ResolvedGame {
	name: string;
	dir: string;
	/** absolute path to the module exporting mountGame() */
	entry: string;
	/** <dir>/public when it exists, else null */
	publicDir: string | null;
	/** <dir>/assets — this game's own runtime asset tree — when it exists, else null */
	assetsDir: string | null;
	/** what the game says about itself — title, colours, icons — with defaults applied */
	identity: GameIdentity;
	/** absolute build output folders, all inside the game's own folder */
	output: {
		/** the deployable site */
		web: string;
		/** the page electron loads */
		electronRenderer: string;
		/** packaged apps and installers */
		electronRelease: string;
		/** `index.html` is the report, `build/` the build it measured */
		sizeReport: string;
	};
	/** true for a game outside the workspace, named by `GAME_DIR` */
	external: boolean;
	/** every directory a dev server has to be allowed to serve files from */
	serveRoots: string[];
}

export declare function listWorkspacePackages(): WorkspacePackage[];
/** Packages a dev server serves from source: `optimizeDeps.exclude`. */
export declare function sourcePackageNames(): string[];
export declare function listGames(): WorkspacePackage[];
export declare function isGameMarker(value: unknown): boolean;
export declare function readGameIdentity(pkg: WorkspacePackage['pkg']): GameIdentity;
export declare function resolveGame(name?: string): ResolvedGame;
