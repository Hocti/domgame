/// <reference types="vite/client" />
import './app.css';
import { updateOnLaunch } from './updateOnLaunch';
import { mountGame } from 'game';

// declare which shell we are; platform_env reads this (never read directly by a game)
(window as unknown as { __SHELL__?: string }).__SHELL__ = 'web';

// mountGame is async: no game puts anything on screen before its runtime asset index is
// complete (root AGENTS.md #21). A shell only has to not swallow the failure.
async function start(): Promise<void> {
	if (import.meta.env.PROD && (await updateOnLaunch())) return;
	await mountGame(document.getElementById('app') as HTMLDivElement);
}

start().catch((err) => {
	console.error('[shell] game failed to start', err);
});
