// @vitest-environment node
//
// A connection that is still opening belongs to the player until it finishes: they can walk away
// from it, and a second attempt replaces it. Neither may leave the first one to complete behind
// their back and install itself as the live source. The "server that never answers" is a TCP
// listener that accepts and stays silent — the unforwarded-port case, made deterministic.
import { createServer, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createNetlobbyServer, type NetlobbyServer } from '@domgame-netkit/netlobby/server';

const transport = await import('../src/net/transport');

const cleanups: (() => Promise<void>)[] = [];

async function silentServer(): Promise<string> {
	const sockets: Socket[] = [];
	const server = createServer((s) => sockets.push(s));
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	cleanups.push(
		() =>
			new Promise<void>((r) => {
				for (const s of sockets) s.destroy();
				server.close(() => r());
			})
	);
	return `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
}

async function realServer(): Promise<NetlobbyServer> {
	const s = await createNetlobbyServer({ port: 0, honest: true });
	cleanups.push(() => s.close());
	return s;
}

afterEach(async () => {
	transport.disconnect();
	for (const c of cleanups.splice(0)) await c();
});

describe('connect() can be cancelled', () => {
	it('cancelConnect abandons a connection still opening, and nothing is installed', async () => {
		const url = await silentServer();
		const pending = transport.connect('ws', { userName: 'a', serverUrl: url });
		expect(transport.isConnecting()).toBe(true);
		expect(transport.cancelConnect()).toBe(true);
		await expect(pending).rejects.toBeInstanceOf(transport.ConnectCancelled);
		expect(transport.isConnecting()).toBe(false);
		expect(transport.netSource()).toBeNull();
	});

	it('a second connect overtakes the first; only the second becomes live', async () => {
		const silent = await silentServer();
		const real = await realServer();
		const first = transport.connect('ws', { userName: 'a', serverUrl: silent });
		const second = transport.connect('ws', { userName: 'a', serverUrl: real.url });
		await expect(first).rejects.toBeInstanceOf(transport.ConnectCancelled);
		const src = await second;
		expect(transport.netSource()).toBe(src);
	});

	it('cancelling when nothing is opening is a harmless no-op', async () => {
		const real = await realServer();
		const src = await transport.connect('ws', { userName: 'a', serverUrl: real.url });
		expect(transport.cancelConnect()).toBe(false);
		expect(transport.netSource()).toBe(src);
	});
});
