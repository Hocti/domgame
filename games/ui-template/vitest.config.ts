/// <reference types="vitest/config" />
import { defineConfig } from 'vitest/config';
import { vitestBase } from '@mono/configs/vitest.base';

// setupFiles: every game awaits its asset index before it mounts, and on the web that is a
// fetch — see @mono/configs/vitestAssetsSetup.ts.
export default defineConfig({
	test: { ...vitestBase, setupFiles: ['@mono/configs/vitest-assets-setup', './test/setup.ts'] },
});
