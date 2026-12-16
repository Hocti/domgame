// The versions of a game `domgame create` offers, and what each adds to the new project.
// A target's scripts call back into this CLI, so a project's package.json is the record of
// which versions it was created with.

/** @type {Record<string, { label: string, hint: string, scripts: Record<string, string>, devDependencies: Record<string, string> }>} */
export const TARGETS = {
	web: {
		label: 'Web / PWA',
		hint: 'a static site, installable on phones',
		scripts: { dev: 'domgame dev web', build: 'domgame build web' },
		devDependencies: {},
	},
	steam: {
		label: 'Desktop / Steam',
		hint: 'Electron; runs without Steam too',
		scripts: {
			'dev:steam': 'domgame dev steam',
			'build:steam': 'domgame build steam',
			'start:steam': 'domgame start steam',
		},
		devDependencies: { electron: '^43' },
	},
};

export const TARGET_IDS = Object.keys(TARGETS);
