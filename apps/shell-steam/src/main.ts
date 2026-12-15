import './app.css';
import { mountGame } from 'game';

// window.__SHELL__ ('steam') and window.__STEAM__ are exposed by the preload
// script (electron/preload.ts) before this renderer runs — nothing to set here.

// mountGame is async: no game puts anything on screen before its runtime asset index is
// complete (root AGENTS.md #21). A shell only has to not swallow the failure.
mountGame(document.getElementById('app') as HTMLDivElement).catch((err) => {
	console.error('[shell] game failed to start', err);
});
