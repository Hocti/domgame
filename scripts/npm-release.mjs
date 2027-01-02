import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import semver from 'semver';
import { repoRoot } from '../packages/configs/gameResolve.mjs';
import {
	REGISTRY,
	buildLibraries,
	inDependencyOrder,
	isPublished,
	packLibrary,
	problems,
	publishTarball,
	releaseWorkspace,
	runtimeDeps,
} from './publish-libs.mjs';

const DOMGAME = 'packages/domgame';
const BUNDLED_UI = 'libs/domgameui-kit/';
const command = process.argv[2];
const flags = process.argv.slice(3);
const dryRun = command === 'publish' && flags.length === 1 && flags[0] === '--dry-run';

async function registryPackage(pkg) {
	const response = await fetch(new URL(encodeURIComponent(pkg.name), REGISTRY), {
		headers: { Accept: 'application/vnd.npm.install-v1+json', 'Cache-Control': 'no-cache' },
		signal: AbortSignal.timeout(15_000),
	});
	if (response.status === 404) return undefined;
	if (!response.ok) throw new Error(`npm registry answered ${response.status} for ${pkg.name}`);
	const metadata = await response.json();
	const latest = metadata['dist-tags']?.latest;
	if (!metadata.versions?.[latest]) throw new Error(`${pkg.name} has no latest version on npm`);
	if (!semver.valid(pkg.json.version) || !semver.valid(latest)) throw new Error(`${pkg.name} has an invalid version`);
	return { ...pkg, latest, versions: metadata.versions };
}

function versionStatus(pkg) {
	if (pkg.json.version === pkg.latest) return 'SAME';
	if (semver.lt(pkg.json.version, pkg.latest)) return 'BEHIND';
	return Object.hasOwn(pkg.versions, pkg.json.version) ? 'PUBLISHED' : 'AHEAD';
}

function pack(pkg, destination) {
	if (pkg.relDir === DOMGAME) {
		execFileSync(process.execPath, ['scripts/pack-domgame.mjs', '--preview', destination], {
			cwd: repoRoot,
			stdio: 'inherit',
		});
		return path.join(
			destination,
			fs.readdirSync(destination).find((file) => file.endsWith('.tgz'))
		);
	}
	return packLibrary(pkg, destination);
}

async function unpackPublished(pkg, destination) {
	const url = new URL(pkg.versions[pkg.latest].dist.tarball);
	if (url.origin !== new URL(REGISTRY).origin) throw new Error(`Unexpected tarball URL for ${pkg.name}`);
	const response = await fetch(url, { redirect: 'error' });
	if (!response.ok) throw new Error(`Cannot download ${pkg.name}@${pkg.latest} (${response.status})`);
	fs.mkdirSync(destination);
	const archive = path.join(destination, 'published.tgz');
	fs.writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
	execFileSync('tar', ['-xzf', archive, '-C', destination]);
}

// Compare the published payload. Archive metadata, documentation and source maps can change
// independently of what consumers execute or typecheck.
function payloadFiles(dir) {
	return fs
		.readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => !entry.isDirectory())
		.map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
		.filter((file) => !/(^|[/\\])(?:readme|licen[cs]e)(?:\.[^/\\]+)?$|\.map$/i.test(file))
		.sort();
}

function packageMetadata(filename) {
	const { scripts, devDependencies, packageManager, gitHead, ...published } = JSON.parse(
		fs.readFileSync(filename, 'utf8')
	);
	return published;
}

function fileContent(file) {
	const bytes = fs.readFileSync(file);
	if (!/\.[cm]?js$/.test(file)) return bytes;
	// Vite's release banners contain the time of each build.
	return bytes
		.toString('utf8')
		.replace(/^\/\*![\s\S]*?\*\//, (banner) => banner.replace(/^(\s*\* Compiled )[^\r\n]*( UTC| GMT)$/m, '$1$2'));
}

function changedFiles(local, published) {
	const localFiles = new Set(payloadFiles(local));
	const publishedFiles = new Set(payloadFiles(published));
	return [...new Set([...localFiles, ...publishedFiles])].filter((file) => {
		if (!localFiles.has(file) || !publishedFiles.has(file)) return true;
		const from = path.join(local, file);
		const to = path.join(published, file);
		const fromLink = fs.lstatSync(from).isSymbolicLink();
		const toLink = fs.lstatSync(to).isSymbolicLink();
		if (fromLink || toLink) return fromLink !== toLink || fs.readlinkSync(from) !== fs.readlinkSync(to);
		if (file === 'package.json') return !isDeepStrictEqual(packageMetadata(from), packageMetadata(to));
		return !isDeepStrictEqual(fileContent(from), fileContent(to));
	});
}

function nextPatch(pkg) {
	// Skip published patch versions, including releases that are not tagged latest.
	let version = semver.inc(pkg.latest, 'patch');
	while (Object.hasOwn(pkg.versions, version)) version = semver.inc(version, 'patch');
	return version;
}

function writeVersion(pkg, version) {
	const filename = path.join(pkg.dir, 'package.json');
	const original = fs.readFileSync(filename, 'utf8');
	if (JSON.parse(original).version !== pkg.json.version)
		throw new Error(`${pkg.name} changed while preparing the release. Rerun the command.`);
	const updated = original.replace(/("version"\s*:\s*)"[^"]+"/, (_, key) => `${key}"${version}"`);
	if (JSON.parse(updated).version !== version) throw new Error(`Cannot update the version in ${filename}`);
	fs.writeFileSync(filename, updated);
	pkg.json.version = version;
}

async function readOtp() {
	const muted = new Writable({
		write(_chunk, _encoding, callback) {
			callback();
		},
	});
	const prompt = createInterface({ input: process.stdin, output: muted, terminal: true });
	const abort = new AbortController();
	prompt.on('SIGINT', () => abort.abort());
	prompt.on('close', () => abort.abort());
	process.stderr.write('npm auth code (Enter to use npm’s authentication prompt): ');
	try {
		const otp = (await prompt.question('', { signal: abort.signal })).trim();
		return otp || undefined;
	} finally {
		prompt.close();
		process.stderr.write('\n');
	}
}

async function verifyPacked(pkg, archive, pending, workspace) {
	const dir = path.join(path.dirname(archive), 'package');
	const manifest = packageMetadata(path.join(dir, 'package.json'));
	if (manifest.name !== pkg.name || manifest.version !== pkg.json.version)
		throw new Error(`Unexpected package in ${archive}. Expected ${pkg.name}@${pkg.json.version}.`);
	if (pkg.relDir !== DOMGAME) {
		const issues = await problems(dir, pending, workspace);
		if (issues.length) throw new Error(`${pkg.name}@${pkg.json.version}\n  ${issues.join('\n  ')}`);
		return;
	}

	for (const [name, range] of Object.entries(pkg.json.dependencies)) {
		if (!range.startsWith('workspace:') || pkg.json.bundleDependencies.includes(name) || pending.has(name))
			continue;
		const dependency = workspace.find((entry) => entry.name === name);
		if (!dependency || !(await isPublished(name, dependency.json.version)))
			throw new Error(`${pkg.name} requires ${name}@${dependency?.json.version ?? range} on npm first.`);
	}
}

async function confirmPublished(submitted) {
	const deadline = Date.now() + 5 * 60_000;
	let pending = submitted;
	while (pending.length) {
		const results = await Promise.allSettled(pending.map(({ pkg }) => registryPackage(pkg)));
		pending = pending.filter(({ pkg, version }, index) => {
			const result = results[index];
			if (result.status === 'fulfilled' && Object.hasOwn(result.value?.versions ?? {}, version)) {
				console.log(`Available on npm: ${pkg.name}@${version}`);
				return false;
			}
			return true;
		});
		if (!pending.length || Date.now() >= deadline) return pending;
		console.log(`Waiting for ${pending.length} package version(s) to become available on npm…`);
		await delay(Math.min(15_000, deadline - Date.now()));
	}
	return pending;
}

async function release(published, workspace) {
	const ordered = inDependencyOrder(published);
	const candidates = ordered.filter((pkg) => ['SAME', 'AHEAD'].includes(versionStatus(pkg)));
	if (!candidates.length) return;
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'domgame-npm-release-'));
	try {
		buildLibraries(
			candidates.filter((pkg) => pkg.relDir !== DOMGAME),
			{ force: true }
		);
		const plan = [];
		const patched = new Set();
		for (const [index, pkg] of candidates.entries()) {
			const local = path.join(tmp, `compare-${index}`);
			const archive = pack(pkg, local);
			if (versionStatus(pkg) === 'AHEAD') {
				plan.push({ pkg, version: pkg.json.version, archive, reason: 'local version is newer' });
				continue;
			}
			const remote = path.join(tmp, `published-${index}`);
			await unpackPublished(pkg, remote);
			const changes = changedFiles(path.join(local, 'package'), path.join(remote, 'package'));
			const dependency = Object.entries(runtimeDeps(pkg.json)).find(
				([name, range]) =>
					patched.has(name) &&
					(pkg.relDir === DOMGAME ? range.startsWith('workspace:') : /^workspace:[*^~]$/.test(range))
			);
			if (!changes.length && !dependency) continue;
			const detail = changes.length === 1 ? changes[0] : `${changes.length} files, including ${changes[0]}`;
			const reason = changes.length
				? `package changed (${detail})`
				: `workspace dependency ${dependency[0]} will be updated`;
			plan.push({ pkg, version: nextPatch(pkg), archive, reason });
			patched.add(pkg.name);
		}
		if (!plan.length) {
			console.log('No updates to publish.');
			return;
		}

		console.log('\nRelease plan');
		for (const { pkg, version, reason } of plan)
			console.log(`  ${pkg.name}  ${pkg.latest} → ${version}  ${reason}`);
		const pending = new Set(plan.map(({ pkg }) => pkg.name));
		for (const { pkg, archive } of plan) await verifyPacked(pkg, archive, pending, workspace);
		if (dryRun) return;

		const bumps = plan.filter(({ pkg, version }) => version !== pkg.json.version);
		if (bumps.length) {
			for (const { pkg, version } of bumps) writeVersion(pkg, version);
			buildLibraries(plan.filter(({ pkg }) => pkg.relDir !== DOMGAME).map(({ pkg }) => pkg));
			for (const [index, entry] of plan.entries()) {
				entry.archive = pack(entry.pkg, path.join(tmp, `release-${index}`));
				await verifyPacked(entry.pkg, entry.archive, pending, workspace);
			}
		}

		let otp = await readOtp();
		const submitted = [];
		const failed = new Set();
		for (const entry of plan) {
			const { pkg, archive, version } = entry;
			const blockedBy = Object.keys(runtimeDeps(pkg.json)).find((name) => failed.has(name));
			if (blockedBy) {
				failed.add(pkg.name);
				console.error(`Skipped ${pkg.name}@${version}: ${blockedBy} was not submitted.`);
				continue;
			}
			console.log(`\nSubmitting ${pkg.name}@${version}`);
			try {
				publishTarball(archive, { otp, tag: semver.prerelease(version) ? 'next' : undefined });
				submitted.push(entry);
			} catch (error) {
				if (error.signal === 'SIGINT' || error.status === 130) throw error;
				failed.add(pkg.name);
				console.error(`Upload failed for ${pkg.name}@${version}: ${error.message}`);
			}
			otp = undefined;
		}
		const awaiting = await confirmPublished(submitted);
		console.log(`\n${submitted.length - awaiting.length}/${plan.length} release versions available on npm.`);
		if (awaiting.length) {
			console.error('Submitted and awaiting registry availability:');
			for (const { pkg, version } of awaiting) console.error(`  ${pkg.name}@${version}`);
		}
		if (failed.size || awaiting.length) process.exitCode = 1;
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
}

async function main() {
	if (!['versions', 'publish'].includes(command) || (flags.length && !dryRun)) {
		throw new Error('Usage: npm run npm:versions | npm run npm:publish [-- --dry-run]');
	}
	if (command === 'publish' && !dryRun) {
		if (!process.stdin.isTTY || !process.stdout.isTTY)
			throw new Error('Run npm:publish in an interactive terminal for npm authentication.');
		execFileSync('npm', ['login', `--registry=${REGISTRY}`], {
			cwd: repoRoot,
			stdio: 'inherit',
		});
	}
	const workspace = releaseWorkspace();
	const candidates = workspace.filter(
		(pkg) =>
			pkg.relDir === DOMGAME ||
			(pkg.relDir.startsWith('libs/') && !pkg.relDir.startsWith(BUNDLED_UI) && !pkg.json.private)
	);
	const published = (await Promise.all(candidates.map(registryPackage)))
		.filter(Boolean)
		.sort((a, b) => a.name.localeCompare(b.name));
	console.table(
		published.map((pkg) => ({
			package: pkg.name,
			local: pkg.json.version,
			latest: pkg.latest,
			status: versionStatus(pkg),
		}))
	);
	if (command === 'publish') await release(published, workspace);
}

try {
	await main();
} catch (error) {
	console.error(error.name === 'AbortError' ? 'Release cancelled.' : error.message);
	process.exitCode = 1;
}
