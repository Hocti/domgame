import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
	detectTarget,
	isElectron,
	isSteam,
	isTouchDevice,
	isMobileDevice,
	isStandalonePWA,
	overridePlatform,
	steamInfo,
	openExternal,
	type SteamInfo,
} from '../src/index';

declare global {
	interface Window {
		__SHELL__?: string;
		__STEAM__?: SteamInfo;
	}
}

beforeEach(() => {
	overridePlatform({ target: undefined as never, touch: undefined as never }); // clear (see impl: undefined = no override)
	delete (window as Window).__SHELL__;
	delete (window as Window).__STEAM__;
	delete (window as { __SHELL_API__?: unknown }).__SHELL_API__;
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe('detectTarget', () => {
	it('defaults to web when nothing is set', () => {
		vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
		expect(detectTarget()).toBe('web');
	});
	it('reads window.__SHELL__ = steam → steam + isElectron', () => {
		(window as Window).__SHELL__ = 'steam';
		expect(detectTarget()).toBe('steam');
		expect(isSteam()).toBe(true);
		expect(isElectron()).toBe(true);
	});
	it('reads window.__SHELL__ = electron → electron, not steam', () => {
		(window as Window).__SHELL__ = 'electron';
		expect(isElectron()).toBe(true);
		expect(isSteam()).toBe(false);
	});
	it('standalone display-mode → pwa when no shell set', () => {
		vi.spyOn(window, 'matchMedia').mockImplementation(
			(q: string) => ({ matches: q.includes('standalone') }) as MediaQueryList
		);
		expect(isStandalonePWA()).toBe(true);
		expect(detectTarget()).toBe('pwa');
	});
});

describe('overridePlatform', () => {
	it('override wins over detection', () => {
		(window as Window).__SHELL__ = 'web';
		overridePlatform({ target: 'steam' });
		expect(detectTarget()).toBe('steam');
	});
	it('touch override forces isTouchDevice', () => {
		overridePlatform({ touch: true });
		expect(isTouchDevice()).toBe(true);
		overridePlatform({ touch: false });
		expect(isTouchDevice()).toBe(false);
	});
});

describe('steamInfo', () => {
	it('returns { available: false } when window.__STEAM__ is absent', () => {
		expect(steamInfo()).toEqual({ available: false });
	});
	it('reads window.__STEAM__ when the steam shell set it', () => {
		(window as Window).__STEAM__ = { available: true, playerName: 'Gaben' };
		expect(steamInfo()).toEqual({ available: true, playerName: 'Gaben' });
	});
	it('ignores a malformed __STEAM__ and falls back', () => {
		(window as Window).__STEAM__ = { notAvailable: true } as unknown as SteamInfo;
		expect(steamInfo()).toEqual({ available: false });
	});
});

describe('openExternal', () => {
	it('uses the native shell bridge when one is present', () => {
		const external = vi.fn();
		(window as { __SHELL_API__?: unknown }).__SHELL_API__ = { openExternal: external };
		openExternal('https://example.com');
		expect(external).toHaveBeenCalledWith('https://example.com');
	});
});

describe('isTouchDevice', () => {
	it('true when pointer:coarse matches', () => {
		vi.spyOn(window, 'matchMedia').mockImplementation(
			(q: string) => ({ matches: q.includes('coarse') }) as MediaQueryList
		);
		expect(isTouchDevice()).toBe(true);
	});
	it('true when maxTouchPoints > 0', () => {
		vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
		vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(5);
		expect(isTouchDevice()).toBe(true);
	});
});

describe('isMobileDevice', () => {
	const ua = (value: string, touchPoints = 5) => {
		Object.defineProperty(navigator, 'userAgent', { value, configurable: true });
		Object.defineProperty(navigator, 'maxTouchPoints', { value: touchPoints, configurable: true });
	};

	it('is true on a phone or tablet', () => {
		ua('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)');
		expect(isMobileDevice()).toBe(true);
		ua('Mozilla/5.0 (Linux; Android 14; Pixel 8)');
		expect(isMobileDevice()).toBe(true);
	});

	it('recognises an iPad, which claims to be a Mac', () => {
		ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5);
		expect(isMobileDevice()).toBe(true);
	});

	it('is false on a desktop — including a touchscreen laptop', () => {
		ua('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10);
		expect(isMobileDevice()).toBe(false);
		ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0);
		expect(isMobileDevice()).toBe(false);
	});
});
