// pnpm publish:libs <folder under libs/>... [--check]
//
// Packs every public package in those folders, checks the tarball a stranger would install, then
// uploads that same file in dependency order. Versions npm already has are skipped, so a run that
// stopped half-way is simply run again. `--check` stops before the upload.
//
// Upload goes through pnpm's tarball because `npm publish` in a package folder keeps the
// `workspace:` ranges, and what it uploads cannot be installed.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { repoRoot } from '../packages/configs/gameResolve.mjs';

export const REGISTRY = 'https://registry.npmjs.org/';
const manifest = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));

export function releaseWorkspace() {
	return fs
		.globSync('{libs/*,libs/*/*,apps/*,packages/*}/package.json', { cwd: repoRoot })
		.map((file) => {
			const relDir = path.dirname(file).split(path.sep).join('/');
			const dir = path.join(repoRoot, relDir);
			const json = manifest(dir);
			return { name: json.name, dir, relDir, json };
		})
		.filter((pkg) => pkg.name);
}
export const runtimeDeps = (json) => ({ ...json.dependencies, ...json.peerDependencies, ...json.optionalDependencies });

export function inDependencyOrder(pkgs) {
	const byName = new Map(pkgs.map((p) => [p.name, p]));
	const out = new Set();
	const visiting = new Set();
	const visit = (p) => {
		if (out.has(p)) return;
		if (visiting.has(p)) throw new Error(`Circular npm dependency at ${p.name}`);
		visiting.add(p);
		for (const dep of Object.keys(runtimeDeps(p.json))) if (byName.has(dep)) visit(byName.get(dep));
		visiting.delete(p);
		out.add(p);
	};
	pkgs.forEach(visit);
	return [...out];
}

export async function isPublished(name, version) {
	const res = await fetch(`${REGISTRY}${name.replace('/', '%2f')}/${version}`);
	if (res.status === 404) return false;
	if (!res.ok) throw new Error(`npm registry answered ${res.status} for ${name}@${version}`);
	return true;
}

/** Every file path a manifest promises, `exports` conditions and patterns included. */
function targets(value) {
	if (typeof value === 'string') return [value];
	return value && typeof value === 'object' ? Object.values(value).flatMap(targets) : [];
}

const hasCondition = (value, name) =>
	!!value && typeof value === 'object' && Object.entries(value).some(([k, v]) => k === name || hasCondition(v, name));

export async function problems(dir, uploading, all) {
	const json = manifest(dir);
	const files = fs.readdirSync(dir, { recursive: true }).map((f) => f.split(path.sep).join('/'));
	const found = [];
	for (const [dep, range] of Object.entries(runtimeDeps(json))) {
		if (range.startsWith('workspace:')) {
			found.push(`${dep} is still "${range}": the tarball was not packed by pnpm`);
			continue;
		}
		const local = all.find((p) => p.name === dep);
		if (!local || uploading.has(dep)) continue;
		if (local.json.private) found.push(`depends on ${dep}, which is private: it can never be installed from npm`);
		else if (!(await isPublished(dep, local.json.version)))
			found.push(`depends on ${dep}@${local.json.version}, which is not on npm: add its folder to this command`);
	}
	if (hasCondition(json.exports, 'development'))
		found.push(
			'exports a "development" condition, which a consumer\'s vite dev server follows: give publishConfig.exports without it'
		);
	const promised = [json.main, json.module, json.types, json.unpkg, json.jsdelivr, json.bin, json.exports].flatMap(
		targets
	);
	for (const target of new Set(promised)) {
		const rel = target.replace(/^\.\//, '');
		const [head, tail] = rel.split('*');
		const ok = tail === undefined ? files.includes(rel) : files.some((f) => f.startsWith(head) && f.endsWith(tail));
		if (!ok) found.push(`${target} is named in package.json but not in the tarball: fix the build or "files"`);
	}
	for (const file of files.filter((f) => /\.m?js$/.test(f))) {
		const code = fs.readFileSync(path.join(dir, file), 'utf8');
		for (const [, spec] of code.matchAll(/^(?:import|export)\b[^'"\n]*['"](\.{1,2}\/[^'"]+)['"]/gm))
			if (!files.includes(path.posix.join(path.posix.dirname(file), spec)) || !path.posix.extname(spec))
				found.push(
					`${file} imports "${spec}", which only a bundler can resolve: write the .js extension in the source`
				);
	}
	for (const file of ['README.md', 'LICENSE']) if (!files.includes(file)) found.push(`no ${file}`);
	return found;
}

const run = (cmd, argv, opts) => execFileSync(cmd, argv, { stdio: 'inherit', ...opts });

export function buildLibraries(packages, { force = false } = {}) {
	if (!packages.length) return;
	run(
		'pnpm',
		[
			'exec',
			'turbo',
			'run',
			'build',
			...packages.map((p) => `--filter=${p.name}`),
			'--output-logs=errors-only',
			...(force ? ['--force'] : []),
		],
		{ cwd: repoRoot }
	);
}

export function packLibrary(pkg, out) {
	fs.mkdirSync(out);
	run('pnpm', ['pack', '--pack-destination', out], { cwd: pkg.dir, stdio: ['ignore', 'ignore', 'inherit'] });
	const tarball = path.join(
		out,
		fs.readdirSync(out).find((f) => f.endsWith('.tgz'))
	);
	run('tar', ['-xzf', tarball, '-C', out]);
	return tarball;
}

export function publishTarball(tarball, { otp, tag } = {}) {
	run('npm', ['publish', tarball, '--access', 'public', '--registry', REGISTRY, ...(tag ? ['--tag', tag] : [])], {
		cwd: path.dirname(tarball),
		env: otp ? { ...process.env, npm_config_otp: otp } : process.env,
	});
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const checkOnly = args.includes('--check');
	const folders = args
		.filter((a) => !a.startsWith('--'))
		.map((a) => `libs/${a.replace(/^libs\//, '').replace(/\/$/, '')}`);
	if (!folders.length) {
		console.error(
			'usage: pnpm publish:libs <folder under libs/>... [--check]   e.g. pnpm publish:libs controlwrap netkit'
		);
		process.exit(1);
	}

	const inFolder = (pkg, folder) => pkg.relDir === folder || pkg.relDir.startsWith(folder + '/');
	const all = releaseWorkspace();
	const empty = folders.filter((f) => !all.some((p) => inFolder(p, f)));
	if (empty.length) {
		console.error(`no package in ${empty.join(', ')}`);
		process.exit(1);
	}
	const selected = all.filter((p) => !p.json.private && folders.some((f) => inFolder(p, f)));

	const pending = [];
	for (const pkg of inDependencyOrder(selected)) {
		if (await isPublished(pkg.name, pkg.json.version))
			console.log(`skip   ${pkg.name}@${pkg.json.version} — already on npm`);
		else pending.push(pkg);
	}
	if (!pending.length) process.exit(0);

	buildLibraries(pending);

	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-libs-'));
	try {
		const uploading = new Set(pending.map((p) => p.name));
		let failed = false;
		for (const [i, pkg] of pending.entries()) {
			const out = path.join(tmp, String(i));
			pkg.tarball = packLibrary(pkg, out);
			const found = await problems(path.join(out, 'package'), uploading, all);
			const kb = Math.round(fs.statSync(pkg.tarball).size / 1024);
			console.log(`${found.length ? 'FAIL  ' : 'ok    '} ${pkg.name}@${pkg.json.version} (${kb} KB)`);
			for (const line of found) console.error(`       ${line}`);
			failed ||= found.length > 0;
		}
		if (failed) process.exitCode = 1;
		else if (!checkOnly) {
			for (const pkg of pending) publishTarball(pkg.tarball);
		}
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
}
