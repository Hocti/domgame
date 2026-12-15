// End-to-end boot check: mountGame() must put a visible title screen in the container.
// The failure this guards against is the one that shipped a black window — anything that
// throws inside mountGame (i18n, input mapping, video) leaves an empty div and no error
// anywhere the other tests look.
import { describe, it, expect } from 'vitest';
import { assets } from 'platform_env';
import { mountGame } from '../src/index';

describe('mountGame', () => {
	it('boots and renders the title screen', async () => {
		const container = document.createElement('div');
		document.body.appendChild(container);

		await expect(mountGame(container)).resolves.toBeUndefined();
		// DguElement batches its first render on a microtask.
		await new Promise((r) => setTimeout(r, 0));

		expect(container.querySelector('app-title')).not.toBeNull();
		expect(container.textContent?.trim()).not.toBe('');
	});

	// Root AGENTS.md #21. `assets()` throws before the index is in, so the fact that it answers
	// here is the assertion: mountGame resolved, therefore the whole tree is already known.
	it('has the complete asset index by the time it resolves', () => {
		expect(assets().files().length).toBeGreaterThan(0);
		expect(assets().get('audio/bgm-menu.wav')?.size).toBeGreaterThan(0);
	});
});
