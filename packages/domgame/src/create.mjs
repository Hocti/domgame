// `domgame create <dir>`: a new game project in a folder of its own, copied from the
// multiplayer template. The project depends on `@hocti/domgame` alone.
import fs from 'node:fs';
import path from 'node:path';
import { frameworkRoot, repoRoot } from '@mono/configs/gameResolve';
import { multiSelect } from './prompt.mjs';
import { TARGETS, TARGET_IDS } from './targets.mjs';

/** What a project takes from the template. Everything else there is the workspace's own. */
export const TEMPLATE_ENTRIES = ['src', 'assets', 'public', 'locales', 'global.d.ts', 'tsconfig.base.json'];

/** The template: the workspace's own copy, or the one an installed `@hocti/domgame` carries. */
export const templateDir = () =>
	repoRoot ? path.join(repoRoot, 'games', 'multiplay-template') : path.join(frameworkRoot, 'template');

const readJSON = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJSON = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, '\t') + '\n');

/** `My Game!` → `my-game`: an npm package name, and the id the game's saved data is filed under. */
export function projectId(name) {
	return name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

/** The new project's package.json: the template's, minus everything `@hocti/domgame` now provides. */
export function projectManifest(template, { id, title, targets, domgameVersion }) {
	const external = (deps = {}) => Object.fromEntries(Object.entries(deps).filter(([, range]) => !range.startsWith('workspace:')));
	const types = Object.fromEntries(Object.entries(template.devDependencies ?? {}).filter(([name]) => name.startsWith('@types/')));
	const scripts = Object.assign({}, ...targets.map((t) => TARGETS[t].scripts));
	if (!scripts.dev) Object.assign(scripts, { dev: scripts['dev:steam'], build: scripts['build:steam'] });
	return {
		name: id,
		version: '0.1.0',
		private: true,
		type: 'module',
		game: { ...template.game, title, shortName: title, description: `${title}, made with domgame.` },
		exports: template.exports,
		scripts: { ...scripts, typecheck: 'tsc --noEmit' },
		dependencies: { ...external(template.dependencies), '@hocti/domgame': `^${domgameVersion}` },
		devDependencies: {
			...types,
			typescript: 'latest',
			...Object.assign({}, ...targets.map((t) => TARGETS[t].devDependencies)),
		},
	};
}

/** Replaces the one match of `pattern` in a file, and fails loudly when the template has moved on. */
function patch(file, pattern, replacement) {
	const text = fs.readFileSync(file, 'utf8');
	if (!pattern.test(text)) throw new Error(`create: ${file} no longer matches ${pattern}; update src/create.mjs`);
	fs.writeFileSync(file, text.replace(pattern, replacement));
}

function parse(argv) {
	const targets = TARGET_IDS.filter((id) => argv.includes(`--${id}`));
	const unknown = argv.filter((a) => a.startsWith('--') && !TARGET_IDS.includes(a.slice(2)));
	if (unknown.length) throw new Error(`create: unknown option ${unknown.join(' ')}`);
	const [dir, ...rest] = argv.filter((a) => !a.startsWith('--'));
	if (!dir || rest.length) throw new Error(`usage: domgame create <folder> [${TARGET_IDS.map((id) => `--${id}`).join('] [')}]`);
	return { dir, targets };
}

export async function create(argv) {
	const { dir, targets: asked } = parse(argv);
	const target = path.resolve(dir);
	const title = path.basename(target);
	const id = projectId(title);
	if (!id) throw new Error(`create: "${title}" has no letter or digit to name the game by`);
	if (fs.existsSync(target) && fs.readdirSync(target).length) throw new Error(`create: ${target} exists and is not empty`);

	let targets = asked;
	if (!targets.length) {
		if (!process.stdin.isTTY) {
			throw new Error(`create: say which versions to make: ${TARGET_IDS.map((t) => `--${t}`).join(' and/or ')}`);
		}
		const choices = TARGET_IDS.map((t) => ({ id: t, label: TARGETS[t].label, hint: TARGETS[t].hint }));
		targets = await multiSelect('Which versions of the game?', choices, ['web']);
	}

	const from = templateDir();
	fs.mkdirSync(target, { recursive: true });
	for (const entry of TEMPLATE_ENTRIES) fs.cpSync(path.join(from, entry), path.join(target, entry), { recursive: true });

	const domgameVersion = readJSON(path.join(frameworkRoot, 'package.json')).version;
	writeJSON(path.join(target, 'package.json'), projectManifest(readJSON(path.join(from, 'package.json')), { id, title, targets, domgameVersion }));
	writeJSON(path.join(target, 'tsconfig.json'), {
		extends: ['./tsconfig.base.json', '@hocti/domgame/tsconfig.game.json'],
		compilerOptions: { noEmit: true },
		include: ['src', 'global.d.ts'],
	});
	fs.writeFileSync(path.join(target, '.gitignore'), ['node_modules/', 'dist/', 'dist-electron/', 'size-report/', '.env', 'steamworks_sdk/', ''].join('\n'));

	if (targets.includes('steam')) {
		fs.writeFileSync(
			path.join(target, '.env'),
			"# The Steam application id this game is published under. 480 is Valve's public test app\n# (SpaceWar): replace it with your own.\nSTEAM_APP_ID=480\n"
		);
	}

	// The ids everything this game stores or announces is filed under: a copy must not share the
	// template's, or it reads the template's saved settings and lists the template's rooms.
	const identity = path.join(target, 'src', 'identity.ts');
	patch(identity, /export const GAME_ID = '[^']*';/, `export const GAME_ID = '${id}';`);
	patch(identity, /export const DIRECTORY_GAME_ID = '[^']*';/, `export const DIRECTORY_GAME_ID = 'domgame.${id}';`);

	const steps = [`cd ${path.relative(process.cwd(), target) || '.'}`, 'npm install', `npm run ${targets.includes('web') ? 'dev' : 'dev:steam'}`];
	console.log(`\nCreated ${title} (${targets.map((t) => TARGETS[t].label).join(', ')}).\n\n  ${steps.join('\n  ')}\n`);
	if (targets.includes('steam')) {
		console.log(
			"Steam: set your STEAM_APP_ID in .env, and put Valve's SDK redistributables in\n" +
				'steamworks_sdk/redistributable_bin/. Without them the desktop version still runs, with Steam off.\n'
		);
	}
}
