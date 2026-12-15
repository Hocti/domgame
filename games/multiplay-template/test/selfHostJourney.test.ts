// @vitest-environment node
//
// Hosting your own game, end to end, over real sockets and real HTTP — the journey a player makes
// and no unit test walks: a host opens a password-locked room on a server in its own process and
// lists it; one friend joins by address, fumbling the password first; another finds the room on
// the directory and is handed over to the host; the three play a match through the host's server;
// the host leaves and the room is gone from everywhere.
//
// Everything is the real thing but Electron: netlobby's own server stands in for the one the main
// process starts (`platform_env.hostLobby`), `netdir`'s own server is the directory, and the
// guests are `WsLobby`/`LobbySource`/`DirSource` exactly as `transport.ts` builds them — a guest
// cannot go through `transport` itself, which holds this process's one connection, the host's.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { listRooms } from '@domgame-netkit/netdir';
import { createNetdirServer, type NetdirServer } from '@domgame-netkit/netdir/server';
import { WsLobby } from '@domgame-netkit/netlobby';
import { createNetlobbyServer, type NetlobbyServer } from '@domgame-netkit/netlobby/server';
import { MatchSession, seatOwners } from '@domgame-netkit/netplay';
import { hashState } from 'utils/state';
import { DIRECTORY_GAME_ID } from '../src/identity';
import { PongGame } from '../src/game/PongGame';
import { pongMatchGame } from '../src/game/matchGame';
import type { MatchConfig, PongInput } from '../src/game/types';
import { DirSource } from '../src/net/dirSource';
import { LobbySource } from '../src/net/lobbySource';

let hosted: NetlobbyServer | null = null;

vi.mock('platform_env', async (importOriginal) => ({
	...(await importOriginal<typeof import('platform_env')>()),
	canHostLobby: () => true,
	hostLobby: async (opts: { singleRoom?: boolean }) => {
		hosted ??= await createNetlobbyServer({
			port: 0,
			maxRooms: opts.singleRoom === false ? undefined : 1,
			honest: true,
		});
		return { url: hosted.url, lanUrl: null, port: hosted.port, lan: false };
	},
	stopHostingLobby: async () => {
		const server = hosted;
		hosted = null;
		await server?.close();
	},
	hostedLobby: () => (hosted ? { url: hosted.url, lanUrl: null, port: hosted.port, lan: false } : null),
}));

const transport = await import('../src/net/transport');

async function waitFor(done: () => boolean | Promise<boolean>, what: string, timeoutMs = 5000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await done()) return;
		await new Promise((r) => setTimeout(r, 20));
	}
	throw new Error(`timed out waiting for ${what}`);
}

/** A guest's connection to a lobby server at `url` — what `transport.connect('join', …)` builds. */
async function connectTo(url: string, name: string): Promise<LobbySource> {
	const lobby = new WsLobby(url, { name });
	await lobby.init();
	return new LobbySource(lobby);
}

let directory: NetdirServer;
const guests: LobbySource[] = [];

beforeAll(async () => {
	directory = await createNetdirServer({ port: 0, host: '127.0.0.1', staticDir: null });
});

afterAll(async () => {
	for (const guest of guests) guest.dispose();
	transport.disconnect();
	await transport.stopHosting();
	await directory.close();
});

const listed = async () => (await listRooms(directory.httpUrl, { game: DIRECTORY_GAME_ID })).rooms;

describe('hosting your own game', () => {
	it('host → listed → joined by address and from the directory → played → closed', async () => {
		//the host opens a locked room and lists it
		const host = await transport.hostGame({
			userName: 'Host',
			room: {
				name: 'Friday',
				maxMembers: 4,
				visibility: 'public',
				password: 'pong',
				mode: 'classic',
				level: 'neon',
				region: 'hk',
				allowMidgameJoin: false,
			} as never,
			lan: false,
			directory: directory.httpUrl,
		});
		expect(transport.currentHostingMode()).toBe('play');
		const [row] = await listed();
		expect(row).toMatchObject({ name: 'Friday', hostName: 'Host', players: 1, locked: true, state: 'lobby' });
		// The directory filled in where the announcement came from; the port is the host's own.
		expect(new URL(row!.url).port).toBe(String(hosted!.port));

		//a friend joins by address: one room on the far server, a wrong password, then the right one
		const friend = await connectTo(hosted!.url, 'Friend');
		guests.push(friend);
		const rooms = await friend.listRooms();
		expect(rooms).toHaveLength(1);
		expect(rooms[0]!.lock).not.toBe('none');
		await expect(friend.joinRoom(rooms[0]!.id, 'ping')).rejects.toThrow();
		expect(friend.currentRoom()).toBeNull();
		await friend.joinRoom(rooms[0]!.id, 'pong');
		await waitFor(() => host.currentRoom()?.members.length === 2, 'the host to see its friend');
		await waitFor(async () => (await listed())[0]?.players === 2, 'the listing to count two players');

		//a stranger finds the room on the directory and is handed over to the host
		let stranger: LobbySource | undefined;
		const browsing = new DirSource({
			base: directory.httpUrl,
			userName: 'Stranger',
			handoff: async (hostUrl, password) => {
				stranger = await connectTo(hostUrl, 'Stranger');
				guests.push(stranger);
				const [only] = await stranger.listRooms();
				await stranger.joinRoom(only!.id, password);
			},
		});
		const found = await browsing.listRooms();
		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({ name: 'Friday', members: 2, maxMembers: 4 });
		await browsing.joinRoom(found[0]!.id, 'pong');
		browsing.dispose();
		await waitFor(() => host.currentRoom()?.members.length === 3, 'the host to see the stranger');
		await waitFor(async () => (await listed())[0]?.players === 3, 'the listing to count three players');

		//the three play a match through the host's server
		await host.begin();
		await waitFor(async () => (await listed())[0]?.state === 'playing', 'the listing to say playing');
		const sources = [host, friend, stranger!] as LobbySource[];
		const peerIds = host.currentRoom()!.members.map((member) => member.id);
		const owners = seatOwners(peerIds, 0);
		const config = {
			seed: 'journey',
			targetScore: 99,
			timeLimitSec: 0,
			fieldColor: '#101010',
			ballSpeed: 3,
			paddleSpeed: 3,
			paddleLen: 3,
			ballAccel: 3,
			lineBias: 3,
			players: peerIds.map((_, seat) => ({
				controllerIndex: -1,
				color: '#fff',
				team: seat % 2 ? 'right' : 'left',
				charId: seat,
				cpu: false,
				paddleLenLevel: 2,
			})),
		} as MatchConfig;
		const machines = sources.map((source) => {
			const self = source.self()!.id;
			const session = new MatchSession({
				game: pongMatchGame,
				link: source.link()!,
				isHost: self === peerIds[0],
				hostId: peerIds[0]!,
				peerIds,
				owners,
				config,
			});
			return { self, session, game: new PongGame(config, 3) };
		});
		for (const machine of machines) machine.session.declareReady();
		await waitFor(
			() => machines[1]!.session.config !== null && machines[2]!.session.config !== null,
			'init to land'
		);
		for (const machine of machines) machine.session.declareReady();
		await waitFor(() => machines.every((machine) => machine.session.stage === 'running'), 'the match to start');

		const FRAMES = 90;
		const input = (seat: number, frame: number): PongInput => ({
			ax: 0,
			ay: ((frame + seat * 7) % 9) - 4,
			dash: (frame + seat) % 37 === 0,
			brake: false,
		});
		await waitFor(
			() => {
				for (const machine of machines) {
					const frame = machine.game.fullState!.tick;
					if (frame >= FRAMES) continue;
					machine.session.sendLocalInput(
						frame,
						owners.map((owner, seat) =>
							owner === machine.self ? input(seat, frame) : pongMatchGame.idleInput
						)
					);
					machine.session.flush();
					if (machine.session.have(frame)) machine.game.processFrame(machine.session.inputsFor(frame));
				}
				return machines.every((machine) => machine.game.fullState!.tick >= FRAMES);
			},
			`all three machines to reach frame ${FRAMES}`,
			20_000
		);
		const hashes = machines.map((machine) => hashState(machine.game.fullState));
		expect(new Set(hashes).size).toBe(1);
		for (const machine of machines) machine.session.dispose();

		//the host leaves: the server goes with it, the guests are told, and the listing comes down
		const lost = sources.slice(1).map(
			(guest) =>
				new Promise<string>((resolve) => {
					guest.on('closed', () => resolve('closed'));
					guest.on('disconnected', () => resolve('disconnected'));
				})
		);
		transport.disconnect();
		expect(await Promise.all(lost)).toHaveLength(2);
		await waitFor(() => hosted === null, 'the server to stop');
		await waitFor(async () => (await listed()).length === 0, 'the listing to come down');
		expect(transport.currentHostingMode()).toBeNull();
	}, 40_000);
});
