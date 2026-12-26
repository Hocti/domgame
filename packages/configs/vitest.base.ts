import type { ViteUserConfig } from 'vitest/config';

export const vitestBase = {
	environment: 'happy-dom',
	include: ['test/**/*.test.ts'],
	globals: false,
} satisfies ViteUserConfig['test'];
