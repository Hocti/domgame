// Give every test the world a running game has: a complete asset index.
//
// Root AGENTS.md #21 says nothing is on screen before the index is in, and the code takes that
// literally — `assets()` throws rather than pretending. Tests that build one screen without
// going through `mountGame` would otherwise trip over it, so they start from the same place a
// real launch does. `@mono/configs/vitest-assets-setup` (listed first in `setupFiles`) is what
// makes the fetch resolve, from the real `assets/` tree.
import { beforeAll } from 'vitest';
import { loadAssets } from 'platform_env';

beforeAll(async () => {
	// `// @vitest-environment node` files are sockets and simulations with no DOM and no screens.
	// There is no page for an asset URL to be relative to, and nothing that would ask.
	if (typeof document === 'undefined') return;
	await loadAssets();
});
