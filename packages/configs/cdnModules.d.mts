type PrecacheEntry = { url: string; revision: string | null; size: number; integrity?: string };

/**
 * Loads pixi.js and pixi-filters from a CDN in a web build instead of bundling them. Add `plugin`
 * to the shell's vite plugins and `precache` to workbox's `manifestTransforms`.
 *
 * `plugin` is typed structurally rather than as vite's `Plugin`: @mono/configs must not depend on vite.
 */
export declare function cdnModules(gameDir: string, preload?: boolean): {
	plugin: { name: string; [hook: string]: unknown };
	precache: (entries: PrecacheEntry[]) => { manifest: PrecacheEntry[]; warnings: string[] };
};
