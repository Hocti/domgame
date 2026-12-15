// @vitest-environment node
//
// The two hosting modes and the one thing that separates them: how long the server lives.
// `play` exists for the host's own room and ends with it; `server` is lent to other people and
// outlives every connection this app holds, until it is stopped on purpose. The server here is
// real (netlobby's own `createNetlobbyServer`), standing in for the Electron main process.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNetlobbyServer, type NetlobbyServer } from '@domgame-netkit/netlobby/server';

let running: NetlobbyServer | null = null;
let singleRoom: boolean | undefined;

vi.mock('platform_env', async (importOriginal) => ({
	...(await importOriginal<typeof import('platform_env')>()),
	canHostLobby: () => true,
	hostLobby: async (opts: { singleRoom?: boolean; maxMembers?: number }) => {
		singleRoom = opts.singleRoom;
		running ??= await createNetlobbyServer({ port: 0, maxRooms: opts.singleRoom === false ? undefined : 1, honest: true });
		return { url: running.url, lanUrl: null, port: running.port, lan: false };
	},
	stopHostingLobby: async () => {
		const s = running;
		running = null;
		await s?.close();
	},
	hostedLobby: () => (running ? { url: running.url, lanUrl: null, port: running.port, lan: false } : null),
}));

const transport = await import('../src/net/transport');

const room = {
	name: 'r',
	maxMembers: 4,
	visibility: 'public' as const,
	password: '',
	mode: 'classic',
	level: 'default',
	region: 'eu',
	allowMidgameJoin: false,
};

afterEach(async () => {
	transport.disconnect();
	await transport.stopHosting();
});

describe('hosting modes', () => {
	it('play: a single-room server, which stops when its host disconnects', async () => {
		await transport.hostGame({ userName: 'h', room: room as never, lan: false });
		expect(singleRoom).toBe(true);
		expect(transport.currentHostingMode()).toBe('play');
		expect(transport.canHandOverHost(transport.netSource()!)).toBe(false);

		transport.disconnect();
		await vi.waitFor(() => expect(running).toBeNull());
		expect(transport.currentHostingMode()).toBeNull();
	});

	it('server: a relay this app is not connected to, which survives disconnects until stopped', async () => {
		await transport.hostServer({ serverName: 's', hostName: 'h', maxMembers: 4, lan: false });
		expect(singleRoom).toBe(false);
		expect(transport.netSource()).toBeNull();
		expect(transport.currentHostingMode()).toBe('server');
		expect(transport.transports().find((x) => x.id === 'host')?.label).toBe('Stop server');

		transport.disconnect();
		await new Promise((r) => setTimeout(r, 50));
		expect(running).not.toBeNull();

		await transport.stopHosting();
		expect(running).toBeNull();
		expect(transport.currentHostingMode()).toBeNull();
	});
});
