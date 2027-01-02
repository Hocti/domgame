// pnpm pack:domgame
//
// Assembles the one package this workspace publishes, `@hocti/domgame`, into
// packages/domgame/dist/package and packs it to a tarball beside it. The tarball carries the
// CLI, both shells, the multiplayer template, and inside its own node_modules every package
// that is not on npm (packages/* and the domgameui kit); the libraries already on npm stay
// ordinary dependencies. → docs/agent/domgame-package.md
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from '../packages/configs/gameResolve.mjs';
import { TEMPLATE_ENTRIES, templateDir } from '../packages/domgame/src/create.mjs';
import { isPublished, releaseWorkspace } from './publish-libs.mjs';

const previewDir = process.argv[2] === '--preview' && process.argv[3];
if (process.argv.length > 2 && !previewDir) throw new Error('Usage: pnpm pack:domgame');
if (previewDir) fs.mkdirSync(previewDir);
const source = path.join(repoRoot, 'packages', 'domgame');
const out = path.join(previewDir || path.join(source, 'dist'), 'package');
const workspace = new Map(releaseWorkspace().map((p) => [p.name, p]));
const readJSON = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJSON = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, '\t') + '\n');
const run = (cmd, argv, opts) => execFileSync(cmd, argv, { stdio: 'inherit', ...opts });
const copy = (from, to) => fs.cpSync(from, to, { recursive: true });

/**
 * What each carried package ships. `game`: a game may import it, so tsconfig.game.json maps it.
 * `deps: false`: its dependencies are tooling of the workspace, not of a running shell.
 */
const SOURCE = ['src', 'tsconfig.json', 'tsconfig.base.json', 'global.d.ts'];
const BUILT = ['dist', 'README.md', 'LICENSE'];
const CARRIED = {
	'@hocti/domgame-assets': { files: BUILT, game: true },
	'@mono/configs': { files: /\.(mjs|d\.mts)$|^(tsconfig\.base|prettier)\.json$/, deps: false },
	platform_env: { files: SOURCE, game: true },
	settings_store: { files: SOURCE, game: true },
	i18n: { files: SOURCE, game: true },
	utils: { files: SOURCE, game: true },
	netlobby_steam: { files: SOURCE, game: true },
	steam_api: { files: [...SOURCE, 'dist-node'], game: true },
	electron_shell: { files: ['dist-node'] },
	roompanel: { files: BUILT, game: true },
	connectpanel: { files: BUILT, game: true },
	domvirtualpad: { files: BUILT, game: true },
};
const SHELLS = {
	'shell-web': ['index.html', 'src', 'public', 'vite.config.ts', 'tsconfig.json', 'tsconfig.base.json'],
	'shell-steam': ['index.html', 'src', 'scripts/prepare-shell-env.mjs', 'vite.config.ts', 'tsconfig.json', 'tsconfig.base.json'],
};

const manifest = readJSON(path.join(source, 'package.json'));
const declared = Object.keys(CARRIED).sort().join();
if ([...manifest.bundleDependencies].sort().join() !== declared) {
	throw new Error('packages/domgame/package.json bundleDependencies and CARRIED in this script must name the same packages');
}

/** `exports` without the `development` condition (it points at src/) and without absent files. */
function publicExports(value, dir) {
	if (typeof value === 'string') return fs.existsSync(path.join(dir, value)) ? value : undefined;
	const entries = Object.entries(value)
		.filter(([key]) => key !== 'development')
		.map(([key, v]) => [key, publicExports(v, dir)])
		.filter(([, v]) => v !== undefined);
	return entries.length ? Object.fromEntries(entries) : undefined;
}

/** The file TypeScript reads for one export: its `types`, or the source file itself. */
const typesOf = (value) => (typeof value === 'string' ? value : (value.types ?? (value.import && typesOf(value.import)) ?? value.default));

const built = Object.keys(CARRIED).filter((name) => workspace.get(name).json.scripts?.build);
run('pnpm', ['exec', 'turbo', 'run', 'build', ...built.map((n) => `--filter=${n}`), '--output-logs=errors-only', ...(previewDir ? ['--force'] : [])], { cwd: repoRoot });

if (!previewDir) fs.rmSync(path.dirname(out), { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const entry of manifest.files) copy(path.join(source, entry), path.join(out, entry));

for (const [shell, files] of Object.entries(SHELLS)) {
	const from = workspace.get(shell);
	for (const file of files) copy(path.join(from.dir, file), path.join(out, shell, file));
	const { name, version, description, author, type, main } = from.json;
	writeJSON(path.join(out, shell, 'package.json'), { name, version, private: true, description, author, type, main });
}
// The electron main process, compiled here so a game needs no compiler step to start it.
run('pnpm', ['--filter', 'shell-steam', 'exec', 'tsc', '-p', 'tsconfig.electron.json', '--outDir', path.join(out, 'shell-steam', 'dist-electron')], { cwd: repoRoot });

const dependencies = {};
const paths = {};
const problems = [];
if (!previewDir && (await isPublished(manifest.name, manifest.version))) problems.push(`${manifest.name}@${manifest.version} is already on npm: bump version in packages/domgame/package.json`);
const unpublished = [];
for (const [name, spec] of Object.entries(CARRIED)) {
	const from = workspace.get(name);
	const to = path.join(out, 'node_modules', name);
	const files = Array.isArray(spec.files) ? spec.files : fs.readdirSync(from.dir).filter((f) => spec.files.test(f));
	for (const file of files) if (fs.existsSync(path.join(from.dir, file))) copy(path.join(from.dir, file), path.join(to, file));
	const { name: _n, version, type, description, license, module, types: typings, dependencies: deps = {}, exports } = from.json;
	const kept = publicExports(exports, to);
	if (!kept) problems.push(`${name}: none of its exports is among the files it ships`);
	writeJSON(path.join(to, 'package.json'), { name, version, description, license, type, module, types: typings, exports: kept });
	// npm only packs a bundled package that is also a dependency; the copy inside satisfies it.
	dependencies[name] = version;
	if (spec.deps !== false) {
		for (const [dep, range] of Object.entries(deps)) {
			if (range.startsWith('workspace:')) {
				if (!(dep in manifest.dependencies)) problems.push(`${name} needs ${dep}: add it to packages/domgame/package.json`);
			} else if (dependencies[dep] && dependencies[dep] !== range) {
				problems.push(`${dep} is wanted as both ${dependencies[dep]} and ${range}`);
			} else dependencies[dep] = range;
		}
	}
	if (spec.game) {
		for (const [key, value] of Object.entries(typeof kept === 'string' ? { '.': kept } : (kept ?? {}))) {
			// A source file is mapped itself. Built output is mapped as the package folder, because a
			// bundler follows these paths too and must land on its JavaScript, not on a .d.ts.
			const types = typesOf(value);
			if (!/\.d\.m?ts$/.test(types)) paths[name + key.slice(1)] = [`./node_modules/${name}/${types.replace(/^\.\//, '')}`];
			else if (key === '.') paths[name] = [`./node_modules/${name}`];
		}
	}
}

for (const [name, range] of Object.entries(manifest.dependencies)) {
	if (name in CARRIED) continue;
	const local = workspace.get(name);
	const installed = () => readJSON(path.join(source, 'node_modules', name, 'package.json')).version;
	if (!range.startsWith('workspace:')) {
		// "latest" is the workspace's spelling (root AGENTS.md rule 23); a stranger gets the major it was tested with.
		dependencies[name] = range === 'latest' ? `^${installed()}` : range;
		continue;
	}
	if (local.json.private) problems.push(`${name} is private: carry it (bundleDependencies) or publish it`);
	else if (!previewDir && !(await isPublished(name, local.json.version))) unpublished.push(`${name}@${local.json.version}`);
	dependencies[name] = `^${local.json.version}`;
}

for (const entry of [...TEMPLATE_ENTRIES, 'package.json']) copy(path.join(templateDir(), entry), path.join(out, 'template', entry));
writeJSON(path.join(out, 'tsconfig.game.json'), { compilerOptions: { paths } });

const { private: _p, '//': _c, scripts: _s, devDependencies: _d, ...published } = manifest;
writeJSON(path.join(out, 'package.json'), {
	...published,
	files: [...manifest.files, ...Object.keys(SHELLS), 'template', 'tsconfig.game.json'],
	dependencies: Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b))),
});

if (problems.length) {
	for (const line of problems) console.error(`FAIL  ${line}`);
	process.exit(1);
}
run('npm', ['pack', '--pack-destination', path.dirname(out), '--silent'], { cwd: out });
const tarball = fs.readdirSync(path.dirname(out)).find((f) => f.endsWith('.tgz'));
const file = path.join(path.dirname(out), tarball);
console.log(`ok    ${file} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
if (unpublished.length) {
	// The tarball is still good for a local install with those libraries overridden.
	console.error(`WAIT  not publishable yet: ${unpublished.join(', ')} must be on npm first (pnpm publish:libs)`);
	process.exitCode = 1;
} else if (!previewDir) console.log(`      publish: npm publish ${path.relative(repoRoot, file)} --access public`);
