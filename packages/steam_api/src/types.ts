// The data contract between the two halves of this package: the electron **main** process
// (src/node.ts, the only place steamworks-ffi-node is ever touched) and the **renderer/game**
// (src/index.ts). Everything here must survive electron's contextBridge, so:
//
//   - no bigint (steam ids and workshop ids are decimal **strings**),
//   - no class instances, no Buffers, no functions — plain JSON.
//
// A game declares what it *has* (SteamManifest) because the Steam SDK can only answer
// questions about names you give it — DLC appids, stat names, its cloud save file. See the
// notes on each field.

//what the game declares==========================================================

export type SteamDlcDecl = {
	/** The DLC's own appid (Steamworks → Store → DLC). */
	id: number;
	/** Display name, only for logs/UI — Steam is never asked for it. */
	name?: string;
};

/**
 * What this game owns on Steam. The Steam SDK can only *answer questions about a name you
 * give it* (`isDlcInstalled(id)`, `isActivated('ACH_WIN')`), so the list of names has to
 * come from the game. Keep it next to the game, hand it to `loadSteam()`.
 */
export type SteamManifest = {
	/** Every DLC appid this game can sell. Each is reported owned/installed. */
	dlc?: SteamDlcDecl[];
	/**
	 * Achievement **API names** (Steamworks → Achievements), not display names.
	 *
	 * Only a **fallback**: the SDK enumerates a game's achievements by itself, and the
	 * snapshot prefers what Steam answered. These names are used when that enumeration comes
	 * back empty (a cold client whose stats request has not landed).
	 */
	achievements?: string[];
	/** Stat API names to read. Ints only — the snapshot's stat values are numbers. */
	stats?: string[];
	/** Remote-storage file holding the save. When present it is read at startup. */
	cloudSaveFile?: string;
	/**
	 * Also ask Steam how many workshop items exist for this app (a network query, so it is
	 * skipped when false). Subscribed items are always reported — that read is local.
	 */
	workshopCatalog?: boolean;
};

//what steam answers==============================================================

export type SteamPlayer = {
	name: string;
	/** 64-bit steam id as a decimal string (bigint doesn't survive contextBridge). */
	steamId: string;
	level: number;
	/** ISO 3166-1 alpha-2 of the client's IP, e.g. "HK" — '' when Steam won't say. */
	country: string;
	/**
	 * Profile picture as a `data:` URL, or undefined when it could not be fetched. It comes
	 * from the public community profile over https — a private profile or an offline machine
	 * simply has none. (See `fetchAvatarDataUrl` for the local-SDK alternative.)
	 */
	avatarUrl?: string;
};

export type SteamOwnership = {
	/** The player's account owns (is subscribed to) this appid. */
	owned: boolean;
	installed: boolean;
	/**
	 * This is a Valve test appid (480 = SpaceWar). Nobody "buys" it, so `owned === false`
	 * must **not** be treated as piracy while developing — the game skips its ownership
	 * gate whenever this is true.
	 */
	devAppId: boolean;
	/** Playing on a free weekend rather than owning it. */
	freeWeekend: boolean;
	/** Account that actually bought it — differs from the player under Family Sharing. */
	ownerSteamId: string;
	buildId: number;
	/** '' on the default branch, otherwise the beta branch name. */
	betaName: string;
	installDir: string;
	/** Language the game was launched in, and everything the depot ships. */
	gameLanguage: string;
	availableLanguages: string[];
	/** Language of the Steam client UI. */
	uiLanguage: string;
	vacBanned: boolean;
	lowViolence: boolean;
	onSteamDeck: boolean;
};

export type SteamDlcInfo = SteamDlcDecl & {
	owned: boolean;
	installed: boolean;
};

export type SteamAchievementInfo = {
	/** API name, as Steam spells it (or as the manifest declared it, on the fallback path). */
	name: string;
	unlocked: boolean;
};

export type SteamAchievements = {
	/**
	 * How many achievements this app has, as Steam enumerated them. Falls back to the
	 * manifest's length when the SDK returns none (see `SteamManifest.achievements`), so 0 of
	 * 0 means "Steam had nothing to say and the game declared nothing".
	 */
	total: number;
	unlocked: number;
	items: SteamAchievementInfo[];
};

export type SteamWorkshopItem = {
	/** PublishedFileId as a decimal string. */
	id: string;
	/** Bitmask from ISteamUGC::GetItemState (1 = subscribed, 4 = installed, 8 = needs update). */
	state: number;
	installed: boolean;
	needsUpdate: boolean;
	/** Install folder + size, when the item is on disk. */
	folder?: string;
	sizeOnDisk?: number;
};

export type SteamWorkshop = {
	/** Items this player is subscribed to (a local read — always available). */
	subscribed: SteamWorkshopItem[];
	subscribedCount: number;
	/**
	 * How many items the whole workshop holds for this app, when `workshopCatalog` asked for
	 * it and the query answered in time. Undefined = not asked / not answered, which is not
	 * the same as 0.
	 */
	catalogCount?: number;
};

export type SteamCloudFile = {
	name: string;
	size: number;
};

export type SteamCloud = {
	/** Steam Cloud switched on for the account, and for this app, respectively. */
	accountEnabled: boolean;
	appEnabled: boolean;
	files: SteamCloudFile[];
	/** The manifest's `cloudSaveFile`, read at startup when it exists. */
	save?: {
		name: string;
		exists: boolean;
		size?: number;
		/** File contents, decoded as UTF-8 (remote storage itself holds bytes). */
		content?: string;
	};
};

/** Everything asked of Steam in one shot, at game start. */
export type SteamSnapshot = {
	/** false = no steam shell, no Steam client, or the SDK refused to init. */
	available: boolean;
	/** appid the shell inited with (480 = SpaceWar dev default); 0 when unknown. */
	appId: number;
	/** Why it is unavailable, when it is. */
	error?: string;
	player?: SteamPlayer;
	ownership?: SteamOwnership;
	dlc: SteamDlcInfo[];
	achievements: SteamAchievements;
	/** Declared stat name → value, or null when Steam has none for this player. */
	stats: Record<string, number | null>;
	workshop: SteamWorkshop;
	cloud: SteamCloud;
	/** Date.now() when the snapshot was taken. */
	fetchedAt: number;
};

/** The `{ available: false }` shape, so both halves agree on what "nothing" looks like. */
export function emptySnapshot(appId = 0, error?: string): SteamSnapshot {
	return {
		available: false,
		appId,
		error,
		dlc: [],
		achievements: { total: 0, unlocked: 0, items: [] },
		stats: {},
		workshop: { subscribed: [], subscribedCount: 0 },
		cloud: { accountEnabled: false, appEnabled: false, files: [] },
		fetchedAt: Date.now(),
	};
}

//the bridge=====================================================================

/**
 * What a shell's preload must expose as `window.__STEAM_API__`. Every call is async because
 * it crosses into the main process; a shell without Steam exposes nothing at all and the
 * renderer half falls back to an unavailable snapshot.
 *
 * The write half is deliberately declared but **not implemented yet** (see src/node.ts) —
 * this game only reads. Wiring them up later changes no call site.
 */
export type SteamBridge = {
	query(manifest: SteamManifest): Promise<SteamSnapshot>;
	cloudRead(name: string): Promise<string | null>;
	cloudWrite(name: string, content: string): Promise<boolean>;
	unlockAchievement(name: string): Promise<boolean>;
	clearAchievement(name: string): Promise<boolean>;
	setStat(name: string, value: number): Promise<boolean>;
	storeStats(): Promise<boolean>;
	/** Steam lobby + P2P transport. Only present in the Steam Electron shell. */
	net?: SteamNetBridge;
};

//steam networking bridge========================================================

/** Plain JSON lobby data sent across Electron IPC. Steam ids stay decimal strings. */
export type SteamNetMember = {
	id: string;
	name: string;
	isHost: boolean;
	data: Record<string, string>;
};

export type SteamNetRoom = {
	id: string;
	name: string;
	maxMembers: number;
	joinable: boolean;
	hostId: string;
	data: Record<string, string>;
	members: SteamNetMember[];
};

export type SteamNetRoomBrief = Omit<SteamNetRoom, 'members' | 'hostId'> & {
	memberCount: number;
};

export type SteamNetVisibility = 'public' | 'friends' | 'private';
export type SteamNetMode = 'reliable' | 'unreliable';

export type SteamNetEvent =
	| { type: 'room'; room: SteamNetRoom | null }
	/** Steam's GameLobbyJoinRequested_t: accept an invite or join a friend's lobby immediately. */
	| { type: 'joinRequested'; roomId: string }
	| { type: 'message'; from: string; ch: number; data: number[]; mode: SteamNetMode }
	| { type: 'peer'; id: string; state: 'connecting' | 'connected' | 'unstable' | 'lost'; rttMs?: number }
	| { type: 'error'; code: string; message: string; peer?: string; fatal: boolean };

/**
 * The asynchronous, JSON-only side of the Steam bridge. The main process owns Steam FFI,
 * lobby state and sockets; the renderer only receives snapshots, events and byte arrays.
 */
export type SteamNetBridge = {
	init(): Promise<{ id: string; name: string }>;
	/**
	 * `protocol` is the game's own lobby tag; only lobbies created with the same tag are listed.
	 * Omitted, the bridge's neutral default is used — see `createSteamLobby({ protocol })`.
	 */
	listRooms(opts?: { protocol?: string }): Promise<SteamNetRoomBrief[]>;
	getRoom(id: string): Promise<SteamNetRoom>;
	createRoom(opts: {
		name: string;
		maxMembers: number;
		visibility: SteamNetVisibility;
		data: Record<string, string>;
		/** The game's own lobby tag, matched by `listRooms({ protocol })`. */
		protocol?: string;
	}): Promise<SteamNetRoom>;
	joinRoom(id: string): Promise<SteamNetRoom>;
	leaveRoom(): Promise<void>;
	setRoomData(patch: Record<string, string | null>): Promise<void>;
	setSelfData(patch: Record<string, string | null>): Promise<void>;
	setJoinable(joinable: boolean): Promise<void>;
	transferHost(id: string): Promise<void>;
	invite(id?: string): Promise<string | null>;
	/** Reads and clears an invite received before the renderer registered its event listener. */
	takeJoinRequest(): Promise<string | null>;
	send(to: string | 'all', ch: number, data: number[], mode: SteamNetMode): Promise<void>;
	onEvent(cb: (event: SteamNetEvent) => void): () => void;
};
