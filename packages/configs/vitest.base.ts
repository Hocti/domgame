import type { ViteUserConfig } from 'vitest/config';

export const vitestBase: ViteUserConfig['test'] = {
	environment: 'happy-dom',
	include: ['test/**/*.test.ts'],
	globals: false,
};
