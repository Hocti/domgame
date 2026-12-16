import { describe, expect, it } from 'vitest';
import { projectId, projectManifest } from '../src/create.mjs';

const template = {
	game: { title: 'Pong', themeColor: '#000000' },
	exports: { '.': './src/index.ts' },
	dependencies: { controlwrap: 'workspace:*', platform_env: 'workspace:*', 'pixi.js': '^8.5.0' },
	devDependencies: { '@mono/configs': 'workspace:*', '@types/howler': '^2.2.11', vitest: '^4' },
};
const make = (targets) => projectManifest(template, { id: 'my-game', title: 'My Game', targets, domgameVersion: '0.1.0' });

describe('projectId', () => {
	it('turns a folder name into a package name', () => {
		expect(projectId('My Game!')).toBe('my-game');
		expect(projectId('  ')).toBe('');
	});
});

describe('projectManifest', () => {
	it('depends on @hocti/domgame instead of any workspace package', () => {
		const { dependencies, devDependencies } = make(['web']);
		expect(dependencies).toEqual({ 'pixi.js': '^8.5.0', '@hocti/domgame': '^0.1.0' });
		expect(devDependencies).toEqual({ '@types/howler': '^2.2.11', typescript: 'latest' });
	});

	it('names the game after the project and keeps the template look', () => {
		expect(make(['web']).game).toMatchObject({ title: 'My Game', shortName: 'My Game', themeColor: '#000000' });
	});

	it('gives each chosen version its scripts, and electron only to steam', () => {
		const both = make(['web', 'steam']);
		expect(both.scripts).toMatchObject({ dev: 'domgame dev web', 'dev:steam': 'domgame dev steam' });
		expect(both.devDependencies.electron).toBeDefined();
		expect(make(['web']).scripts['dev:steam']).toBeUndefined();
	});

	it('makes the desktop version the default when it is the only one', () => {
		expect(make(['steam']).scripts).toMatchObject({ dev: 'domgame dev steam', build: 'domgame build steam' });
	});
});
