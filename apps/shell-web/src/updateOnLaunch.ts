declare const __PWA_VERSION__: string;

// A cached navigation can start the previous build while the browser updates its worker.
// Only reload at launch, never when a controller changes during a running match.
export async function updateOnLaunch(): Promise<boolean> {
	if (!__PWA_VERSION__ || !navigator.serviceWorker.controller) return false;
	const key = 'pwa:reload';
	try {
		const response = await fetch('/version.json', { cache: 'no-store', signal: AbortSignal.timeout(3000) });
		if (!response.ok) return false;
		const { version } = await response.json();
		if (!version || typeof version !== 'string') return false;
		if (version === __PWA_VERSION__) {
			sessionStorage.removeItem(key);
			return false;
		}
		// A partially propagated deployment must not create a reload loop.
		if (sessionStorage.getItem(key) === version) return false;
		const registration = await navigator.serviceWorker.getRegistration();
		if (!registration) return false;
		await Promise.race([activateUpdate(registration), timeout(12000)]);
		sessionStorage.setItem(key, version);
		location.reload();
		return true;
	} catch (error) {
		console.warn('[shell] Starting the installed build', error);
		return false;
	}
}

function timeout(ms: number): Promise<never> {
	return new Promise((_, reject) => setTimeout(() => reject(new Error('Update timed out')), ms));
}

async function activateUpdate(registration: ServiceWorkerRegistration): Promise<void> {
	if (!registration.installing && !registration.waiting) await registration.update();
	// Workbox autoUpdate skips waiting and claims clients. The update may already be active.
	const worker = registration.installing ?? registration.waiting ?? registration.active;
	if (!worker) throw new Error('No active worker');
	while (worker.state !== 'activated') {
		if (worker.state === 'redundant') throw new Error('Worker installation failed');
		await new Promise<void>((resolve) => worker.addEventListener('statechange', () => resolve(), { once: true }));
	}
}
