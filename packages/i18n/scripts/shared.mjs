// Shared plumbing for the extract → translate → import scripts.
//
// Catalogs are per package: every package that depends on `i18n` owns its own
// locales/all.csv and its own generated resources.ts, so multiplay-template's strings never
// end up in ui-template's bundle (and vice versa). This package only holds the runtime and
// this toolchain — the locale *list* (i18n.config.json) is the one thing still shared,
// because a language is a project-wide decision.
//
// Discovery is workspace-wide, not `apps/`-wide: a catalog owner can live in games/, in the
// a private game's own repo, anywhere pnpm links it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listWorkspacePackages } from '../../configs/gameResolve.mjs';

export const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const repoRoot = path.resolve(pkgDir, '..', '..');

/** Where LOCALES / DEFAULT_LANG / LOCALE_NAMES are generated for the runtime. */
export const localesTsPath = path.join(pkgDir, 'src', 'generated', 'locales.ts');

export const config = JSON.parse(fs.readFileSync(path.join(pkgDir, 'i18n.config.json'), 'utf8'));
export const { locales, defaultLang, localeNames } = config;

/** Repo-relative path, for log lines that should be clickable from anywhere. */
export function rel(p) {
	return path.relative(repoRoot, p).split(path.sep).join('/');
}

/** Every workspace package this one depends on, transitively (workspace: deps only). */
function workspaceDepsOf(pkgEntry, byName) {
	const out = new Set();
	const walk = (entry) => {
		const deps = { ...entry.pkg.dependencies, ...entry.pkg.devDependencies };
		for (const name of Object.keys(deps)) {
			const dep = byName.get(name);
			if (!dep || out.has(dep)) continue;
			out.add(dep);
			walk(dep);
		}
	};
	walk(pkgEntry);
	return [...out];
}

function makeTarget(entry, byName) {
	const localesDir = path.join(entry.dir, 'locales');
	// Its own sources plus every workspace package it depends on. Following the dependency
	// graph rather than globbing `packages/**` + `libs/**` is what lets a private game
	// pick up t() calls from its sibling UI packages — those are in neither of those folders.
	const sources = [entry, ...workspaceDepsOf(entry, byName)].map((p) => `${p.relDir}/**/*.{ts,tsx}`);
	return {
		name: entry.name,
		dir: entry.dir,
		localesDir,
		csvPath: path.join(localesDir, 'all.csv'),
		generatedPath: path.join(entry.dir, 'src', 'generated', 'resources.ts'),
		/** Globs (repo-relative) scanned for this catalog. */
		sources,
	};
}

/**
 * Every workspace package with a dependency on `i18n` — that dependency is what says "this
 * package owns a catalog". A new game is picked up with no config edit, wherever it lives.
 */
export function findTargets(only) {
	const all = listWorkspacePackages();
	const byName = new Map(all.map((p) => [p.name, p]));
	const targets = all
		.filter((p) => p.name !== 'i18n')
		.filter((p) => Boolean(p.pkg.dependencies?.i18n ?? p.pkg.devDependencies?.i18n))
		.map((p) => makeTarget(p, byName));

	if (!only) return targets;
	const picked = targets.filter((t) => t.name === only);
	if (picked.length === 0) {
		throw new Error(`[i18n] unknown target '${only}' — known: ${targets.map((t) => t.name).join(', ')}`);
	}
	return picked;
}

/** `--game ui-template` / `-Game ui-template` / `--game=…` — restrict every script to one. */
export function targetFilter(argv = process.argv.slice(2)) {
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const m = /^(?:--game|-Game)=(.+)$/.exec(a);
		if (m) return m[1];
		if (a === '--game' || a === '-Game') return argv[i + 1];
	}
	return undefined;
}

export function readLocaleJSON(target, locale) {
	const p = path.join(target.localesDir, locale, 'all.json');
	if (!fs.existsSync(p)) return {};
	return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/**
 * Write a generated file only when its content would change.
 *
 * A generated module is in every running dev server's module graph, and a write to it — even of
 * the identical bytes — is a full page reload there. Re-running an import that changed nothing
 * used to throw every open game back to its title screen, online session and all.
 */
export function writeIfChanged(file, content) {
	if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content) return false;
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content, 'utf8');
	return true;
}

export function writeLocaleJSON(target, locale, data) {
	writeIfChanged(path.join(target.localesDir, locale, 'all.json'), JSON.stringify(data, null, 2) + '\n');
}
