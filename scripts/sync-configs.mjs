// pnpm sync-configs
// Copy the shared source-of-truth configs into each library / game / app package so that
// every nested repo is self-contained (can be cloned & built standalone without
// resolving @mono/configs). One-way, mechanical: edit configs/ → run this → commit each repo.
//
// Targets are derived from the workspace rather than hand-listed: any package with a
// tsconfig.json gets the copies. That closes two gaps the old array had — libs/gamepad_fonts
// was never listed (so its copies quietly drifted), and a private game's packages, which
// this repo cannot know the names of, are now covered automatically when present.
//
// NOTE: this overwrites each target's tsconfig.base.json wholesale, so a package that needs its
// own compilerOptions must put them in tsconfig.json — see apps/shell-*/tsconfig.json, whose
// `paths.game` used to live in the base file and got silently deleted on every run.
import { copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { listWorkspacePackages, repoRoot } from '../packages/configs/gameResolve.mjs';

/** The source of truth itself — it is what everything else is copied *from*. */
const SKIP = new Set(['@mono/configs']);

const FILES = [
	['packages/configs/tsconfig.base.json', 'tsconfig.base.json'],
	['packages/configs/prettier.json', '.prettierrc.json'],
	['global.d.ts', 'global.d.ts'],
];

for (const target of listWorkspacePackages()) {
	if (SKIP.has(target.name)) continue;
	if (!existsSync(path.join(target.dir, 'tsconfig.json'))) continue;
	for (const [src, name] of FILES) await copyFile(path.join(repoRoot, src), path.join(target.dir, name));
	console.log(`synced → ${target.relDir}`);
}
