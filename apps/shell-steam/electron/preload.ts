// The shared shell contract (window.__SHELL__ / __SHELL_API__: quit, open-external, display
// control, dev menu) comes from `electron_shell`. Everything below it is the Steam half.
import { contextBridge, ipcRenderer } from 'electron';
import { exposeShellApi } from 'electron_shell/preload';

exposeShellApi('steam');

// Steam context is delivered from the main process via additionalArguments,
// so it is already present in process.argv before the renderer script runs.
function argValue(prefix: string): string {
	const arg = process.argv.find((a) => a.startsWith(prefix));
	return arg ? arg.slice(prefix.length) : '';
}

// Shape must match platform_env's SteamInfo / steam_api's SteamInfo
// ({ available, appId?, playerName?, steamId? }). Synchronous, so the first render already
// knows who is signed in; everything richer arrives through __STEAM_API__ below.
contextBridge.exposeInMainWorld('__STEAM__', {
	available: argValue('--steam-available=') === '1',
	appId: Number(argValue('--steam-appid=')) || 0,
	playerName: argValue('--steam-name=') || undefined,
	steamId: argValue('--steam-id=') || undefined,
});

if (argValue('--steam-gamepads=') === '1') {
	contextBridge.exposeInMainWorld('__STEAM_GAMEPADS__', {
		read: () => ipcRenderer.invoke('steam:gamepads'),
		rumble: (handle: string, duration: number, delay: number, strong: number, weak: number) =>
			ipcRenderer.invoke('steam:gamepad-rumble', handle, duration, delay, strong, weak),
	});
}

// The full Steam surface, as `steam_api`'s SteamBridge. Every call is a round trip to the
// main process, where steam_api/node owns the SDK — the renderer never sees the Steam SDK.
// Shape must match steam_api's SteamBridge type; the game reaches it through `steam_api`,
// never by reading this global itself.
contextBridge.exposeInMainWorld('__STEAM_API__', {
	query: (manifest: unknown) => ipcRenderer.invoke('steam:query', manifest),
	cloudRead: (name: string) => ipcRenderer.invoke('steam:cloud-read', name),
	cloudWrite: (name: string, content: string) => ipcRenderer.invoke('steam:cloud-write', name, content),
	unlockAchievement: (name: string) => ipcRenderer.invoke('steam:achievement-unlock', name),
	clearAchievement: (name: string) => ipcRenderer.invoke('steam:achievement-clear', name),
	setStat: (name: string, value: number) => ipcRenderer.invoke('steam:stat-set', name, value),
	storeStats: () => ipcRenderer.invoke('steam:stats-store'),
	net: {
		init: () => ipcRenderer.invoke('steam:net-init'),
		listRooms: (opts?: unknown) => ipcRenderer.invoke('steam:net-list', opts),
		getRoom: (id: string) => ipcRenderer.invoke('steam:net-room', id),
		createRoom: (opts: unknown) => ipcRenderer.invoke('steam:net-create', opts),
		joinRoom: (id: string) => ipcRenderer.invoke('steam:net-join', id),
		leaveRoom: () => ipcRenderer.invoke('steam:net-leave'),
		setRoomData: (patch: unknown) => ipcRenderer.invoke('steam:net-room-data', patch),
		setSelfData: (patch: unknown) => ipcRenderer.invoke('steam:net-self-data', patch),
		setJoinable: (joinable: boolean) => ipcRenderer.invoke('steam:net-joinable', joinable),
		transferHost: (id: string) => ipcRenderer.invoke('steam:net-transfer-host', id),
		invite: (id?: string) => ipcRenderer.invoke('steam:net-invite', id),
		takeJoinRequest: () => ipcRenderer.invoke('steam:net-take-join-request'),
		send: (to: string | 'all', ch: number, data: number[], mode: 'reliable' | 'unreliable') =>
			ipcRenderer.invoke('steam:net-send', to, ch, data, mode),
		onEvent: (cb: (event: unknown) => void) => {
			const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => cb(payload);
			ipcRenderer.on('steam:net-event', listener);
			return () => ipcRenderer.removeListener('steam:net-event', listener);
		},
	},
});
