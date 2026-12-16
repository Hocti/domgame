// pnpm check:paths — fails on a relative path that climbs out of a package into another
// workspace root ("../../libs/netlobby", "../../../games/x/src/style.scss").
//
// Such a path encodes where two packages sit relative to each other. That held until a game
// became a mono repo (games/<game>/<pkg> is one level deeper) and until libraries moved into a
// suite (libs/netkit/<pkg>); each time, every such path broke, silently for scss imports. Reach
// another package by its npm name instead: an import, `node_modules/<name>`, or gameResolve.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { listWorkspacePackages, repoRoot } from '../packages/configs/gameResolve.mjs';

const CROSSING = /(?:\.\.\/)+(?:libs|packages|games|apps)\//;
const EXTENSIONS = new Set([
	'.ts',
	'.tsx',
	'.mts',
	'.cts',
	'.js',
	'.mjs',
	'.cjs',
	'.css',
	'.scss',
	'.json',
	'.html',
	'.yaml',
]);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-electron', 'size-report', '.git', '.turbo', 'coverage']);

/**
 * Typecheck-only fallbacks: a shell's tsconfig must name *some* game for `import 'game'` to have a
 * type, and the public templates are the only games every clone has. Vite resolves the real one.
 */
const ALLOWED = new Set(['apps/shell-web/tsconfig.json', 'apps/shell-steam/tsconfig.json']);

function* walk(dir) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) {
			if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('dist-')) yield* walk(path.join(dir, entry.name));
		} else if (EXTENSIONS.has(path.extname(entry.name)) && entry.name !== 'pnpm-lock.yaml') {
			yield path.join(dir, entry.name);
		}
	}
}

const problems = [];
for (const pkg of listWorkspacePackages()) {
	for (const file of walk(pkg.dir)) {
		const rel = path.relative(repoRoot, file).split(path.sep).join('/');
		if (ALLOWED.has(rel)) continue;
		fs.readFileSync(file, 'utf8')
			.split('\n')
			.forEach((line, i) => {
				if (CROSSING.test(line)) problems.push(`${rel}:${i + 1}: ${line.trim()}`);
			});
	}
}

if (problems.length) {
	console.error(
		`check:paths — ${problems.length} relative path(s) reach into another workspace package:\n\n` +
			problems.map((p) => `  ${p}`).join('\n') +
			`\n\nReach the package by its npm name (import '@domgame-netkit/netlobby', realpath of node_modules/<name>,` +
			`\nor packages/configs/gameResolve.mjs for a game), never by its folder's position.`
	);
	process.exit(1);
}
console.log('check:paths — ok');
