// Hosting a lobby from inside the app, instead of connecting to one somebody else runs.
//
// A desktop build already carries a node runtime, so it can *be* the server for the room its own
// player is in — the same `netlobby` server the hosted relay runs, same protocol, same rooms, same
// WebRTC signalling. No deployment, nothing to pay for, and a LAN game that works with the
// internet unplugged. The renderer talks to it exactly as it would to a remote one: it gets back
// a `ws://` URL and hands that to the same transport code.
//
// Two deliberate choices:
//
//  1. **Started on demand, never at boot.** A listening socket is not free — on Windows, binding
//     anything beyond loopback is what raises the firewall dialog — and most players never host.
//     So nothing listens until the renderer asks, which is the moment the player chose to.
//  2. **Loaded lazily, and allowed to be missing.** `require` happens inside `start`, so a build
//     where `netlobby`'s dist has not been produced yet still launches and simply reports that it
//     cannot host, rather than failing at startup with a module error.
import { app, ipcMain } from 'electron';
// `resolution-mode` because netlobby is an ESM package and this file is CommonJS: the *types*
// have to be read the way ESM would read them. The runtime side is unaffected — `require` below
// resolves the same entry's `.cjs` build, which is what the export map is for.
import type { createNetlobbyServer as CreateServer, NetlobbyServer } from '@domgame-netkit/netlobby/server' with {
	'resolution-mode': 'import',
};

/** What the renderer may ask for. Everything else about the server is this file's decision. */
export type LobbyServerRequest = {
	/**
	 * Accept players from outside this machine. False (the default) binds loopback only, which is
	 * useful for testing two clients on one desktop and raises no firewall prompt.
	 */
	lan?: boolean;
	/** `0`, the default, asks the OS for a free port — two copies of the app can then both host. */
	port?: number;
	maxMembers?: number;
	/**
	 * Carry exactly one room. Default **true**: this server exists because a player pressed "host
	 * a game", so it is hosting *their* match and nothing else. See netlobby's `maxRooms`.
	 */
	singleRoom?: boolean;
};

/** `lanUrl` is the address to read out to another player — see `platform_env`'s copy of this type. */
export type LobbyServerStatus = { url: string; lanUrl: string | null; port: number; lan: boolean } | null;

let live: NetlobbyServer | null = null;
let liveLan = false;

/**
 * Register the host-a-lobby IPC. Call it from `bootShell`; a shell that never hosts pays only the
 * three handler registrations, because nothing is loaded until one of them is called.
 */
export function initLobbyServer(): void {
	ipcMain.handle('lobby:start', (_e, req: unknown) => start(sanitise(req)));
	ipcMain.handle('lobby:stop', () => stop());
	ipcMain.on('lobby:status', (e) => {
		e.returnValue = status();
	});
	// A listening socket must not outlive the window that opened it, and quitting is the one exit
	// path the renderer cannot tell us about.
	app.on('will-quit', () => {
		void stop();
	});
}

export function status(): LobbyServerStatus {
	if (!live) return null;
	return { url: live.url, lanUrl: liveLan ? lanUrl(live.port) : null, port: live.port, lan: liveLan };
}

/**
 * The address another machine can actually use — the thing a host reads out or pastes into a chat.
 *
 * Binding to `0.0.0.0` is what makes the server reachable, and `ws://0.0.0.0:54123` is what
 * `netlobby` then reports as its URL. That string is correct as a bind and useless as an
 * instruction, so the real address is looked up here instead: the first non-internal IPv4 on this
 * machine.
 *
 * IPv4 only, and deliberately. A home network hands out v4 addresses that the other player's
 * machine can reach; the v6 addresses on a typical desktop are link-local or privacy-temporary
 * ones that will be wrong by tomorrow, and picking one of those over the v4 would hand out an
 * address that fails for a reason nobody can see.
 *
 * Null when there is no such interface — a machine with no network is a machine whose host cannot
 * be joined, and saying nothing is better than offering a loopback address as if it were one.
 */
function lanUrl(port: number): string | null {
	// Required lazily and defensively: this is a main-process module that must not fail to load.
	try {
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const os = require('node:os') as typeof import('node:os');
		for (const addrs of Object.values(os.networkInterfaces())) {
			for (const a of addrs ?? []) {
				// `family` is the number 4 on older node and the string 'IPv4' on newer; both appear
				// in the wild depending on what electron bundles, so accept either.
				const v4 = a.family === 'IPv4' || (a.family as unknown as number) === 4;
				if (v4 && !a.internal && a.address) return `ws://${a.address}:${port}`;
			}
		}
	} catch (err) {
		console.warn('[lobby] could not read network interfaces:', err);
	}
	return null;
}

/**
 * Start hosting, or return the running server unchanged if one is already up. Answers `null` when
 * hosting is not possible in this build rather than throwing — "you cannot host from here" is a
 * thing the UI has to be able to show, not an error to surface as a crash.
 */
export function start(req: LobbyServerRequest = {}): Promise<LobbyServerStatus> {
	// Two `lobby:start` invokes in flight at once (a double press) must not both reach `create`:
	// the second would overwrite `live` and leave the first server bound with nothing to stop it.
	starting ??= startOnce(req).finally(() => {
		starting = null;
	});
	return starting;
}

let starting: Promise<LobbyServerStatus> | null = null;

async function startOnce(req: LobbyServerRequest): Promise<LobbyServerStatus> {
	if (live) return status();

	let create: typeof CreateServer;
	try {
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		create = (require('@domgame-netkit/netlobby/server') as { createNetlobbyServer: typeof CreateServer }).createNetlobbyServer;
	} catch (err) {
		console.warn('[lobby] cannot host: netlobby/server is unavailable —', err);
		return null;
	}

	try {
		live = await create({
			port: req.port ?? 0,
			host: req.lan ? '0.0.0.0' : '127.0.0.1',
			maxMembers: req.maxMembers ?? 4,
			// One room unless the caller explicitly asked for a relay: this server was started
			// because a player pressed "host a game", so it carries their match and nothing else.
			maxRooms: req.singleRoom === false ? undefined : 1,
			// `honest` is the right shape for a real host: no pretending to lose packets, and no
			// unauthenticated control API on a socket other people can reach.
			honest: true,
			control: false,
		});
		liveLan = req.lan ?? false;
		const where = status();
		console.log(
			`[lobby] hosting on ${live.url}${liveLan ? ` (others connect to ${where?.lanUrl ?? 'this machine’s address'})` : ' (this machine only)'}`
		);
		return where;
	} catch (err) {
		console.warn('[lobby] failed to start:', err);
		live = null;
		return null;
	}
}

export async function stop(): Promise<void> {
	const s = live;
	live = null;
	liveLan = false;
	if (s) await s.close();
}

/** The renderer is untrusted input, even our own. */
function sanitise(req: unknown): LobbyServerRequest {
	const r = (typeof req === 'object' && req ? req : {}) as Record<string, unknown>;
	const port = typeof r.port === 'number' && r.port >= 0 && r.port <= 65535 ? Math.floor(r.port) : 0;
	const maxMembers =
		typeof r.maxMembers === 'number' && r.maxMembers >= 2 && r.maxMembers <= 16 ? Math.floor(r.maxMembers) : 4;
	// `!== false` rather than `=== true`: single-room is the default, so an old renderer that does
	// not know the field yet gets the safe shape rather than a browsable relay.
	return { lan: r.lan === true, port, maxMembers, singleRoom: r.singleRoom !== false };
}
