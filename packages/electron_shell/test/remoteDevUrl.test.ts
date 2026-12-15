import { describe, expect, it } from 'vitest';
import { normaliseRemoteDevUrl } from '../src/remoteDevUrl';

describe('normaliseRemoteDevUrl', () => {
	it('accepts a LAN Vite URL and removes its fragment', () => {
		expect(normaliseRemoteDevUrl(' https://192.168.1.160:5173/#ignored ')).toBe('https://192.168.1.160:5173/');
	});

	it('keeps a legitimate non-default HTTP port and path', () => {
		expect(normaliseRemoteDevUrl('http://devbox.local:4173/game/?debug=1')).toBe(
			'http://devbox.local:4173/game/?debug=1'
		);
	});

	it('rejects non-web protocols, incomplete URLs, and pasted credentials', () => {
		expect(normaliseRemoteDevUrl('file:///tmp/index.html')).toBeUndefined();
		expect(normaliseRemoteDevUrl('192.168.1.160:5173')).toBeUndefined();
		expect(normaliseRemoteDevUrl('https://user:pass@192.168.1.160:5173')).toBeUndefined();
	});
});
