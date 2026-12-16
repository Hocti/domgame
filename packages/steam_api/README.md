# steam_api

Everything Steam, in one package: the **only** module in the workspace that touches
`steamworks-ffi-node`, and the plain-JSON view of it that a game reads. Drop it into any
electron app — its shell wiring is limited to init/shutdown plus declarative IPC forwarding (see
[`apps/shell-steam/electron/steam.ts`](../../apps/shell-steam/electron/steam.ts)).

```
electron main ──► steam_api/node ──► steamworks-ffi-node  ← the SDK lives here, and only here
      │  ipc                              │
      ▼                                   │
   preload  ──► window.__STEAM__ ─────────┘ (sync: available/appId/playerName/steamId)
            └─► window.__STEAM_API__         (async: SteamBridge — query + writes)
                        │
                        ▼
   game  ──► steam_api  (loadSteam / logSteamSnapshot / isOwnershipBlocked / steamInfo)
```

Two rules hold the design up:

1. **Never throw.** Steam is optional. No client, no SDK redistributable, an API this appid does
   not support — all of it degrades to `{ available: false }` or a missing section, never a
   failed launch. A game needs no `try` and no `if (isSteam())`.
2. **Only JSON crosses.** bigints become decimal strings, SDK objects become plain records, so
   everything survives ipc + `contextBridge` and can be `console.log`ged as-is.

## Files

| File            | Runs in           | Purpose                                                             |
| --------------- | ----------------- | ------------------------------------------------------------------- |
| `src/types.ts`  | both              | the data contract (`SteamManifest`, `SteamSnapshot`, `SteamBridge`) |
| `src/node.ts`   | electron **main** | init + every SDK call + the callback pump; compiled to `dist-node/` |
| `src/index.ts`  | renderer / game   | reads the bridge, caches the snapshot, formats the console report   |
| `src/avatar.ts` | both              | parsing the avatar URL out of a community profile                   |

`src/node.ts` is CommonJS and built with `pnpm --filter steam_api build`, because the electron
shells compile their own `electron/` folder with plain `tsc` and cannot pull a workspace
package's TypeScript source into that program. The shells' `dev` / `build` / `typecheck` scripts
run that build first.

## Using it from a game

```ts
import { loadSteam, logSteamSnapshot, isOwnershipBlocked, type SteamManifest } from 'steam_api';

// What *this game* has on Steam. DLC appids, stat names and the save file have to come from
// the game — Steam only answers questions about names you give it. (Achievements it *can*
// enumerate; the list below is just the fallback.)
const MANIFEST: SteamManifest = {
	dlc: [{ id: 123460, name: 'Neon Table' }],
	achievements: ['ACH_WIN_ONE_GAME', 'ACH_WIN_100_GAMES'], // fallback only — see below
	stats: ['NumGames', 'NumWins'],
	cloudSaveFile: 'save.json',
	workshopCatalog: true, // also ask how many workshop items exist (one network query)
};

const snap = await loadSteam(MANIFEST); // once per session; later callers share the answer
logSteamSnapshot(snap); // one collapsed console group with everything

if (isOwnershipBlocked(snap)) {
	/* alert, then quit */
}
```

`onSteamSnapshot(cb)` subscribes UI to the answer (it fires immediately if it already arrived) —
that is how the player badge shows the name at once and the avatar a moment later.

## What a snapshot holds

Player (name, steamId, level, IP country, avatar) · ownership (owned, installed, dev appid, free
weekend, Family-Sharing owner, build id, beta branch, install dir, game/UI languages, VAC, low
violence, Steam Deck) · DLC (owned + installed, per declared id) · achievements (every one this
app has, unlocked or not) · stats (declared int stats) · workshop (subscribed items with install state, plus the
app's total published count) · cloud (enabled for account/app, file list, and the declared save
file **read back** — Steam syncs remote storage before the process starts, so reading it _is_
loading it).

### Why steamworks-ffi-node, and what it costs

`steamworks.js` binds Steam's **deprecated** `ISteamNetworking` P2P interface — which Valve has
said may be removed — and has no plan to expose `ISteamNetworkingSockets` /
`ISteamNetworkingMessages`. `steamworks-ffi-node` calls the shipped `steam_api` shared library
through koffi (FFI), so it reaches the modern interfaces; that is what
the netplay design is built on. It is also a wider
surface generally (achievement enumeration, matchmaking lobbies, Steam Input, auth tickets), and
being FFI rather than a native addon, it needs no rebuild per electron version.

Three things changed for callers of this package:

|                   | steamworks.js                     | steamworks-ffi-node                                                                                                                          |
| ----------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| the native binary | prebuilt, in `node_modules`       | **you ship Valve's redistributables** — see [the shell's README](../../apps/shell-steam/README.md)                                           |
| async results     | the addon pumped callbacks itself | `steam_api/node` runs a `runCallbacks()` interval (`callbackIntervalMs`, default 50 ms)                                                      |
| electron overlay  | `electronEnableSteamOverlay()`    | not equivalent — the SDK's `addElectronSteamOverlay()` is macOS + offscreen rendering only, so this package no longer offers an overlay hook |

Two workarounds it _removed_: achievements are now enumerated for real (`total` is Steam's
count, not your manifest's length), and float stats exist in the SDK — this package still reads
ints only, because `SteamSnapshot.stats` is `Record<string, number | null>`.

The remaining declaration-only fields: **DLC appids** (`isDlcInstalled(appId)` still only
answers about an id you name) and the **avatar**, which the SDK hands back as raw RGBA
(`getLargeFriendAvatar` → handle, `getImageRGBA` → pixels) and would need a PNG encode; the
main process still fetches the public community profile (`?xml=1`) and inlines the picture as a
`data:` URL instead. A private profile or an offline machine simply has none, and callers fall
back to the Steam logo.

## Ownership gate

`isOwnershipBlocked(snapshot)` is true **only** for a definite no: Steam answered, and this
account is not subscribed to this appid. Everything else passes — no Steam shell, no client, a
failed query, Family Sharing, a free weekend, and Valve's test appid **480 (SpaceWar)**, which
nobody buys and which would otherwise close every dev run (`DEV_APP_IDS` in `src/node.ts`).

## Writes: declared, bridged, not implemented

`cloudWrite` · `unlockAchievement` · `clearAchievement` · `setStat` · `storeStats` exist with
their final signatures and are wired through the ipc bridge, but the main-process
implementations are stubs: each logs and returns `false`. That is deliberate — a stub returning
`true` would let a game believe it had granted an achievement — and it is a product decision,
not an SDK gap: `steamworks-ffi-node` implements all five. Each stub carries the exact call to
make in a `TODO`, so switching them on is a change to `src/node.ts` alone, with no call sites to
touch.

## Env probe vs Steam data

`platform_env.steamInfo()` and this package's `steamInfo()` read the same
`window.__STEAM__` and answer the same small question ("are we on Steam, who is signed in").
Use `platform_env` for shell/env branching; use **this** package for anything else Steam.
