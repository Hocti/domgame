import { beforeEach, describe, expect, it, vi } from 'vitest';

const connectMock = vi.hoisted(() => vi.fn(async () => ({ dispose: vi.fn() })));

vi.mock('platform_env', async (importOriginal) => {
	const actual = await importOriginal<typeof import('platform_env')>();
	return { ...actual, detectTarget: () => 'steam', isDevMode: () => false };
});

vi.mock('../src/net/transport', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/net/transport')>();
	return { ...actual, connect: connectMock };
});

import { nav, skipsTransportPanel } from '../src/app';

const settle = async () => {
	for (let i = 0; i < 4; i++) await Promise.resolve();
};

describe('packaged Steam online entry', () => {
	beforeEach(() => connectMock.mockClear());

	it('distinguishes the packaged Steam route from dev and non-Steam builds', () => {
		expect(skipsTransportPanel('steam', false)).toBe(true);
		expect(skipsTransportPanel('steam', true)).toBe(false);
		expect(skipsTransportPanel('web', false)).toBe(false);
	});

	it('connects as Steam and enters the room list without opening a transport panel', async () => {
		const toRoomList = vi.spyOn(nav, 'toRoomList').mockImplementation(() => undefined);

		nav.toOnline();
		await settle();

		expect(connectMock).toHaveBeenCalledOnce();
		expect(connectMock).toHaveBeenCalledWith('steam', { userName: '', serverUrl: '' });
		expect(toRoomList).toHaveBeenCalledOnce();
	});
});
