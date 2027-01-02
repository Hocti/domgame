import './app.css';
import { mountGame } from 'game';
import { startSteamGamepadPolling } from './steamGamepads';
import { configureDB, type GamepadInfo } from 'gamepad_standardizer';

// window.__SHELL__ ('steam') and window.__STEAM__ are exposed by the preload
// script (electron/preload.ts) before this renderer runs — nothing to set here.

// A desktop game must know every pad with no network, so this shell ships the controller databases
// of the systems it runs on. Each is its own chunk, read when a non-standard pad appears.
const padDatabases: Record<string, () => Promise<{ default: unknown }>> = {
	Windows: () => import('gamepad_standardizer/db/windows.json'),
	'Mac OS X': () => import('gamepad_standardizer/db/macos.json'),
	Linux: () => import('gamepad_standardizer/db/linux.json'),
};
configureDB({
	mode: 'loader',
	load: async (platform) => (await padDatabases[platform]()).default as GamepadInfo[],
});

// mountGame is async: no game puts anything on screen before its runtime asset index is
// complete (root AGENTS.md #21). A shell only has to not swallow the failure.
mountGame(document.getElementById('app') as HTMLDivElement)
	// Input layers subscribe to connection events during mount.
	.then(startSteamGamepadPolling)
	.catch((err) => {
		console.error('[shell] game failed to start', err);
	});
