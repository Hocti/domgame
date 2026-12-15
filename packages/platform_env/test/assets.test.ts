import { afterEach, describe, expect, it, vi } from 'vitest';
import { assetUrl, assetsBaseUrl, hasLiveFileListing, openAssetDir } from '../src/assets';
import type { FileEntry } from 'webdirlist';

const MANIFEST = 'audio/se-hit.wav\t512\t10\naudio/bgm-menu.wav\t2048\t11\n';

const entry = (path: string, size: number): FileEntry => ({
	path,
	name: path.split('/').pop() ?? path,
	ext: path.split('.').pop() ?? '',
	dir: path.split('/').slice(0, -1).join('/'),
	size,
	mtime: 1,
});

afterEach(() => {
	delete (window as { __SHELL_API__?: unknown }).__SHELL_API__;
	vi.unstubAllGlobals();
});

describe('assetsBaseUrl', () => {
	// The one that breaks in a packaged electron build if it is ever written as '/assets':
	// the page is loaded over file://, where an absolute path means the filesystem root.
	it('is relative to the document, so it survives file:// and a sub-path deploy', () => {
		expect(assetsBaseUrl()).toBe(new URL('assets', document.baseURI).href);
		expect(assetUrl('audio/se-hit.wav')).toBe(`${assetsBaseUrl()}/audio/se-hit.wav`);
		expect(assetUrl('/audio/se-hit.wav')).toBe(`${assetsBaseUrl()}/audio/se-hit.wav`);
	});
});

describe('openAssetDir', () => {
	it('reads the generated manifest when there is no shell', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(MANIFEST, { status: 200 }))
		);
		expect(hasLiveFileListing()).toBe(false);

		const dir = await openAssetDir();
		expect(dir.files('audio').map((e) => e.path)).toEqual(['audio/bgm-menu.wav', 'audio/se-hit.wav']);
		expect(dir.get('audio/se-hit.wav')?.size).toBe(512);
	});

	it('goes through the shell bridge when one is present, and never fetches', async () => {
		const fetchImpl = vi.fn();
		vi.stubGlobal('fetch', fetchImpl);
		const scan = vi.fn(async () => [entry('audio/se-hit.wav', 512)]);
		(window as { __SHELL_API__?: unknown }).__SHELL_API__ = {
			files: { scan, onChange: () => () => {} },
		};

		expect(hasLiveFileListing()).toBe(true);
		const dir = await openAssetDir();
		expect(scan).toHaveBeenCalledWith('assets');
		expect(fetchImpl).not.toHaveBeenCalled();
		expect(dir.get('audio/se-hit.wav')?.size).toBe(512);

		// The point of the desktop backend: a refresh re-asks, so a file changed under a running
		// game is current rather than whatever a build step wrote down.
		scan.mockResolvedValueOnce([entry('audio/se-hit.wav', 999)]);
		await dir.refresh();
		expect(dir.get('audio/se-hit.wav')?.size).toBe(999);
	});

	it('forwards only this root’s change events to watchers', async () => {
		let push: ((payload: unknown) => void) | undefined;
		(window as { __SHELL_API__?: unknown }).__SHELL_API__ = {
			files: {
				scan: async () => [],
				onChange: (cb: (payload: unknown) => void) => {
					push = cb;
					return () => {
						push = undefined;
					};
				},
			},
		};

		const dir = await openAssetDir();
		const seen: string[] = [];
		const stop = dir.watch((change) => seen.push(`${change.type}:${change.path}`));

		push?.({ root: 'other', change: { type: 'changed', path: 'x.wav' } });
		push?.({ root: 'assets', change: { type: 'changed', path: 'audio/se-hit.wav' } });
		expect(seen).toEqual(['changed:audio/se-hit.wav']);

		// Unsubscribing the last listener releases the bridge subscription too.
		stop();
		expect(push).toBeUndefined();
	});
});
