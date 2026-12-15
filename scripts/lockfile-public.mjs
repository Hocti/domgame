// pnpm lockfile:public — rewrites pnpm-lock.yaml as a clone without the gitignored games would
// resolve it, so the committed lockfile names none of them and `--frozen-lockfile` works in a
// public clone. Resolves from manifests only (`--lockfile-only`): nothing is installed.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listWorkspacePackages, repoRoot } from '../packages/configs/gameResolve.mjs';
import { ignoredGames } from './public-scope.mjs';

const hidden = ignoredGames();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lockfile-public-'));
const copy = (rel) => {
	const from = path.join(repoRoot, rel);
	if (!fs.existsSync(from)) return;
	fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
	fs.copyFileSync(from, path.join(tmp, rel));
};
try {
	for (const f of ['package.json', 'pnpm-workspace.yaml', '.npmrc', 'pnpm-lock.yaml']) copy(f);
	for (const pkg of listWorkspacePackages()) {
		if (hidden.some((g) => pkg.relDir === g || pkg.relDir.startsWith(g + '/'))) continue;
		copy(path.join(pkg.relDir, 'package.json'));
	}
	execFileSync('pnpm', ['install', '--lockfile-only', '--ignore-scripts'], { cwd: tmp, stdio: 'inherit' });
	fs.copyFileSync(path.join(tmp, 'pnpm-lock.yaml'), path.join(repoRoot, 'pnpm-lock.yaml'));
	console.log(`lockfile:public — written without ${hidden.join(', ') || 'nothing'}`);
} finally {
	fs.rmSync(tmp, { recursive: true, force: true });
}
