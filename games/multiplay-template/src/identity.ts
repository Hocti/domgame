// Who this game is — the one file a fork edits to stop being the template.
//
// Everything outside `src/game/**` that needs to name the game reads it from here: storage keys,
// the room directory's game id, the Steam lobby tag, the cloud save file, the main menu's
// wordmark. Nothing else in the template spells the game's name, so forking is: edit this file
// (and the `"game"` object in package.json), then replace `src/game/**` and the gameplay screens.
//
// The display strings are not duplicated here: they are read from package.json's `"game"` object,
// the same object the shells use for the window title and the PWA manifest
// (`@mono/configs/gameResolve` → `readGameIdentity`), so the title bar and the menu cannot drift
// apart. A named JSON import keeps the rest of package.json out of the bundle.
import { game, version } from '../package.json';

/**
 * Stable machine id. **A fork must change this.** It namespaces everything this game persists
 * on a player's machine (`<id>:settings:v1`, …), so it must never change once the game has
 * shipped — renaming it silently resets every existing player's settings and bindings.
 *
 * The template's value is `'pong'` for exactly that reason: the template has been run by people
 * whose saved settings live under it.
 */
export const GAME_ID = 'pong';

/** Display name, from package.json `game.title`. */
export const GAME_TITLE: string = game.title;

/** This build's version, from package.json `version`. Bump it with every deploy. */
export const GAME_VERSION: string = version;

/** Short display name, from package.json `game.shortName` (PWA home screen, compact headings). */
export const GAME_SHORT_NAME: string = game.shortName;

/** The localStorage key for one thing this game persists: `storageKey('settings:v1')` →
 *  `'pong:settings:v1'`. Version the name, not the id, when a stored shape changes. */
export function storageKey(name: string): string {
	return `${GAME_ID}:${name}`;
}

/**
 * Which game this build's rooms belong to on a room directory (`libs/netkit/netdir`). **A fork must
 * change this.** One directory serves many games at once and filters on this string verbatim, so
 * leaving the template's id in place would put your rooms in the same list as every other fork of
 * the template — and offer your players rooms running somebody else's build. Reverse-domain style
 * by convention; kept separate from {@link GAME_ID} because it is a public name shared with other
 * running builds rather than a key on this machine.
 */
export const DIRECTORY_GAME_ID = 'hocti.multiplay-template';

/**
 * Where the `online` connection lists and finds rooms when the player has typed no address: a
 * `libs/netkit/netsignal` deployment. It carries no game traffic — players connect to each other — so one
 * small deployment serves every game, told apart by {@link ONLINE_ROOM_GAME}. A fork may keep
 * this one or deploy its own.
 */
export const SIGNAL_SERVER = 'https://netsignal.vercel.app';

/**
 * Which rooms on {@link SIGNAL_SERVER} this build lists and may join: this game, this version.
 * Two builds that might disagree on the wire never meet, so a player is never offered a room they
 * cannot play in.
 */
export const ONLINE_ROOM_GAME = `${DIRECTORY_GAME_ID}@${GAME_VERSION}`;

/**
 * The Steam lobby tag (`netlobby-steam` `createSteamLobby({ protocol })`). Lobbies are created
 * carrying it and only lobbies carrying it are listed, so two games — or two incompatible builds
 * of one — sharing an appid never see each other. **Bump the version whenever the match's wire
 * format changes.**
 */
export const STEAM_LOBBY_PROTOCOL = `${GAME_ID}-v1`;

/** The Steam remote-storage file read at startup (`steam.ts` `STEAM_MANIFEST.cloudSaveFile`). */
export const STEAM_CLOUD_SAVE_FILE = `${GAME_ID}-save.json`;

/** The label this game's console lines carry: `logLabel('Steam')` → `'Pong/Steam'`, printed as
 *  `[Pong/Steam] …`. Without an area it is just the short name. */
export function logLabel(area?: string): string {
	return area ? `${GAME_SHORT_NAME}/${area}` : GAME_SHORT_NAME;
}

/** The devtools console global the F9 dev panel installs (`__pongDebug()` in the template). */
export const DEBUG_CONSOLE_GLOBAL = `__${GAME_ID}Debug`;
