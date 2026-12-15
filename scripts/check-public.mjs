// pnpm check:public — fails when what is staged for the public root repo names a private game or
// carries a file from notes/ or experiments/. Runs as the pre-commit hook and first in `pnpm test`.
// It reads the index, not the working tree: a local `pnpm install` puts the private games back
// into pnpm-lock.yaml, and that is fine until someone stages it.
import { execFileSync } from 'node:child_process';
import { PUBLISHED_GAMES, ignoredGamePackages } from './public-scope.mjs';
import { repoRoot } from '../packages/configs/gameResolve.mjs';

const git = (...args) => {
	try {
		return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 1 << 28 });
	} catch (e) {
		if (e.status === 1) return '';
		throw e;
	}
};

const problems = [];
const tracked = git('ls-files', '--cached').split('\n');
for (const f of tracked)
	if (/^(notes|experiments)\//.test(f)) problems.push(`${f}: a private repo's file is staged in root`);

for (const game of ignoredGamePackages()) {
	if (PUBLISHED_GAMES.has(game.name)) continue;
	for (const token of new Set([game.name, ...game.packages])) {
		for (const file of git('grep', '--cached', '-I', '-l', '-F', '-e', token).split('\n').filter(Boolean)) {
			problems.push(`${file}: names ${token} (from ${game.dir})`);
		}
	}
}

if (problems.length) {
	console.error(
		`check:public — the public root repo would name a private game:\n\n` +
			problems.map((p) => `  ${p}`).join('\n') +
			`\n\npnpm-lock.yaml: run \`pnpm lockfile:public\` and stage the result (it rebuilds the lockfile` +
			`\nwithout the gitignored games). Any other file: write "a private game", not its name.`
	);
	process.exit(1);
}
console.log('check:public — ok');
