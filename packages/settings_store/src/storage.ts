// Where a store keeps its JSON. localStorage by default; anything with the same three
// methods works (sessionStorage, an electron/steam cloud-save bridge, a test double).

export interface SettingsStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

/** In-process storage. Used as the fallback when localStorage is missing or blocked. */
export function memoryStorage(): SettingsStorage {
	const map = new Map<string, string>();
	return {
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => void map.set(k, v),
		removeItem: (k) => void map.delete(k),
	};
}

/**
 * localStorage when it is actually usable, memory otherwise. Private-mode Safari and some
 * embedded webviews expose the object but throw on write, so the probe writes as well as reads —
 * settings must never be the thing that crashes a boot.
 */
export function defaultStorage(): SettingsStorage {
	try {
		const probe = '__settings_store_probe__';
		localStorage.setItem(probe, '1');
		localStorage.removeItem(probe);
		return localStorage;
	} catch {
		return memoryStorage();
	}
}
