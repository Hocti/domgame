// Vite plugin: a game outside the workspace imports the framework through `@hocti/domgame`.
//
// Such a game declares one dependency, `@hocti/domgame`. Its source still writes `import 'controlwrap'`
// or `import 'platform_env'`, exactly as a game under games/ does, and those packages are not in
// its own node_modules (or are, but only because a package manager hoisted them). So an import
// its own folder cannot answer is resolved again from the `@hocti/domgame` package, which depends on
// every one of them.
import path from 'node:path';
import { frameworkRoot } from './gameResolve.mjs';

const isBare = (source) => !/^[./\0]/.test(source) && !path.isAbsolute(source) && !source.includes(':');

/** @param {{ dir: string, external: boolean }} game */
export function gameImports(game) {
	if (!game.external) return null;
	const anchor = path.join(frameworkRoot, 'package.json');
	const gameSource = game.dir + path.sep;
	const gameModules = path.join(game.dir, 'node_modules') + path.sep;
	return {
		name: 'mono-game-imports',
		enforce: 'pre',
		config: () => ({ cacheDir: path.join(game.dir, 'node_modules', '.vite') }),
		async resolveId(source, importer, options) {
			if (!importer || !isBare(source)) return null;
			const from = importer.split('?')[0];
			if (!from.startsWith(gameSource) || from.startsWith(gameModules)) return null;
			return (
				(await this.resolve(source, importer, { ...options, skipSelf: true })) ??
				(await this.resolve(source, anchor, { ...options, skipSelf: true }))
			);
		},
	};
}
