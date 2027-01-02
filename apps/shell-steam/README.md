# shell-steam

The desktop Electron shell, with
[steamworks-ffi-node](https://github.com/ArtyProf/steamworks-ffi-node) inited in the main
process and bridged to the game through the [`steam_api`](../../packages/steam_api/) package.

It degrades gracefully by design: no Steam client, no SDK redistributable, wrong appid — the
shell logs once and runs as a plain electron app, and the game sees `{ available: false }`.

```
electron main ──► steam_api/node ──► steamworks-ffi-node   (the only place the SDK exists)
      │                                   ▲
      │ ipc  steam:query / steam:cloud-*  │
      ▼                                   │
   preload ──► window.__STEAM__ (sync: name/appid)
           └─► window.__STEAM_API__ (async: everything else)
                        │
                        ▼
              steam_api (renderer) ──► games/multiplay-template/src/steam.ts
```

**No game logic lives here.** This shell only inits the service and forwards calls; see
[`electron/steam.ts`](electron/steam.ts). Its IPC wiring is intentionally declarative; the lobby,
P2P and callback behaviour remains in `steam_api/node`, so a different electron app can reuse it
without copying Steam behaviour.

---

## Window shape and the dev menu bar

The Electron window shape rules (min 1280×800, aspect 16:10 – 21:9), display IPC, unpackaged dev
menu bar, and preload API come from [`electron_shell`](../../packages/electron_shell/). There are
no local copies to keep in sync.

`electron/main.ts` here is `bootShell(...)` plus the Steam context it passes to the preload, and
`electron/preload.ts` is `exposeShellApi('steam')` plus the Steam globals. See
[packages/electron_shell/README.md](../../packages/electron_shell/README.md) — including the
Wayland caveat about moving the window between screens.

---

## Dev mode (HMR)

```bash
pnpm --filter shell-steam dev            # electron + Steam, vite dev server on :5179
pnpm shell -F shell-steam -Game ui-template    # same, but mounts ui-template
```

Steps: build `steam_api`'s node half → compile `electron/` → serve the renderer on
`http://localhost:5179` → launch `electron . --dev-server=…`, which loads the URL (DevTools
open detached). Every package resolves to its `src/`, so **editing `games/multiplay-template/src/**` or any
`packages/*/src/**` file updates the running window instantly**, with no reload.

Needs a restart (they run outside the renderer):

- `electron/main.ts`, `electron/preload.ts`, `electron/steam.ts`, `electron_shell`
- `packages/steam_api/src/node.ts` — it is compiled to `dist-node/` by the `dev` script

Have the **Steam client running and signed in** _and_ the SDK redistributables in place (next
section) before `pnpm dev`, or you get the graceful fallback — which is also worth testing: the
game must still start.

`pnpm --filter shell-steam dev:file` loads the built page over `file://` instead — no HMR, for
reproducing packaged-app behaviour only.

---

## The Steamworks SDK redistributables (one-time setup)

`steamworks-ffi-node` reaches Steam by `dlopen`ing Valve's own shared library. **It ships no
copy** — Valve's licence forbids redistributing one on npm — so unlike `steamworks.js` there is
no prebuilt binary waiting in `node_modules`. Without it the shell starts fine and the game sees
`{ available: false }`, but nothing Steam works.

1. Download the Steamworks SDK from [partner.steamgames.com](https://partner.steamgames.com/)
   (needs a Steamworks account; v1.61 or later — see the version note below).
2. Copy its `redistributable_bin/` folder to **either** the repo root or this shell:

```
apps/shell-steam/steamworks_sdk/redistributable_bin/
   win64/steam_api64.dll          osx/libsteam_api.dylib
   linux64/libsteam_api.so        …
```

`steamworks_sdk/` is **gitignored** — every developer supplies their own copy, and it is never
committed.

**The version is a window, not a floor.** `steamworks-ffi-node` asks Valve's library for
*versioned* interface symbols (`SteamAPI_SteamUserStats_v013`, `SteamAPI_SteamFriends_v018`,
`SteamAPI_SteamUtils_v011`, `SteamAPI_SteamUGC_v021`), and a redistributable exports exactly one
generation of them: an older SDK does not have the symbol yet, a **newer** one has already renamed
it — Valve bumps `_v010` → `_v011` whenever an interface changes. Either way init fails for
**every** appid, Valve's own 480 included, which reads exactly like "Steam is not running" while
being the opposite. `steam_api/node.ts` recognises that failure and prints the symbol it wanted.

Since 0.12, `steamworks-ffi-node` probes the loaded library for the newest version of each
interface accessor it exports instead of hard-coding one, so any SDK generation loads. To see
which generation a copy is:

```sh
nm -D --defined-only steamworks_sdk/redistributable_bin/linux64/libsteam_api.so | grep SteamUtils_v
```

Where the SDK looks:

|                  | path used                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| dev (unpackaged) | the SDK's own search: `process.cwd()` and two levels above it                                                                                                       |
| packaged         | `resources/steamworks_sdk/`, passed explicitly by [`electron/steam.ts`](electron/steam.ts) — cwd is wherever the player launched from, so it cannot be searched for |
| either           | `STEAMWORKS_SDK_PATH` in `.env` or the process env, if set                                                                                                          |

---

## Appid

**The app id belongs to the game, not to this shell.** It lives in the ignored `.env` of the game
being mounted, so one shell ships any number of games and a private game's id never reaches this
public folder. Before the first Steam run:

```
cd games/<your-game>          # e.g. games/multiplay-template, or a private game
cp .env.example .env
# Edit .env: STEAM_APP_ID=<your private app id>
```

`scripts/shell.mjs` merges that file into the environment it spawns
([`@mono/configs/gameEnv`](../../packages/configs/gameEnv.mjs)); `apps/shell-steam/.env` is still
read as a fallback for a game that sets nothing, and a real `process.env.STEAM_APP_ID` beats both.

Every `dev`, `build`, `start`, or `dist:*` command runs **`prepare-env`** first
([`scripts/prepare-shell-env.mjs`](scripts/prepare-shell-env.mjs)), which resolves that
precedence and writes two ignored files:

- **`steam_appid.txt`** — electron-builder places it beside the executable, where the Steam client
  looks for it.
- **`.env.generated`** — shipped into the packaged app as `resources/.env` and read there by the
  **main** process ([`electron/env.ts`](electron/env.ts)), because vite's `import.meta.env` only
  exists in the renderer.

Never put a private app id in source, documentation, or a commit.

`480` is special: nobody buys SpaceWar, so `isSubscribedApp(480)` may say "not owned" for a
perfectly legitimate dev machine. `steam_api` marks it (`ownership.devAppId`) and the game's
ownership gate skips it. **Any other appid is enforced.**

## Real lobby and P2P test (private app id)

Yes: two different machines can use the files built by `shell-steam` with the same private app id and connect
to each other through Steam, provided both run signed-in, **different Steam accounts** and each
copy has its packaged `.env` (generated from the game's) and a neighbouring `steam_appid.txt`. Starting
the app through Steam is preferred; the `steam_appid.txt` route is also supported for an unpacked
dev/build folder. The two builds must use the same protocol version.

The main process owns `steamworks-ffi-node`'s `ISteamMatchmaking` lobby and modern
`ISteamNetworkingSockets` P2P service; the renderer receives typed JSON IPC and maps it to the
game's `INetLobby` contract. `steamworks-ffi-node` does not expose a usable
Networking-Messages `nChannel` send API, so the bridge reserves one byte of every packet for the
game channel. Its public payload limit is therefore **1199 bytes** (not 1200).

For the first real test, on machine A select Steam → create a room; on machine B select Steam →
refresh/join it. Verify ready/member data, then start a match and confirm both reliable control
messages and unreliable input arrive. App 480 is shared with unrelated SpaceWar experiments, so
the bridge filters the Steam lobby query with its own protocol metadata and does not show them.

### Steam invite test

Use two different signed-in Steam accounts. On the host, create a Steam room, enter a match, then
press **F8** and choose **Invite friends**. Steam's native overlay should open its lobby-invite
picker. Have the second account accept: it must skip the room browser and join that exact lobby.
It waits while the match (or venue select) is active, then enters only when the host reaches
character select. The same direct join also applies when Steam launches the game with
`+connect_lobby <lobby-id>`.

---

## What the game does with Steam at startup

Driven by [`games/multiplay-template/src/steam.ts`](../../games/multiplay-template/src/steam.ts) — the manifest (DLC ids,
achievement API names, stat names, cloud save file) lives with the game, because the Steam SDK
can only answer about names it is given.

On launch, one round trip logs a console group with: the player (name, steamId, level, country,
avatar), ownership (owned / installed / branch / build / languages / Family-Sharing owner /
Steam Deck), each DLC (owned + installed), achievements unlocked vs declared, the declared
stats, workshop subscriptions (and the workshop's total item count), and Steam Cloud (on/off,
file list, and the save file read back if it exists).

Then the gate: **an account that does not own the app gets one alert and the game closes.**

Writing to Steam (unlocking achievements, storing stats, saving to the cloud) is bridged but
**not implemented yet** — every write call resolves `false` and logs. See
[`packages/steam_api/README.md`](../../packages/steam_api/README.md).

---

## Steam Input

The shell publishes Steam Input snapshots after the game mounts. A controller with an active
Domgame layout is visible in the Gamepad API while idle. While Steam supplies controllers, its
snapshot takes over the Gamepad API. An empty snapshot returns to Chromium's gamepads. Selecting
one source at a time keeps a Steam-emulated device from being counted twice.

The installer places the generated action manifest and default layouts in the real
`steam-input/` resources directory. In Steamworks, select the bundled custom configuration and
use the path to `steam-input/manifest.vdf` relative to the game install directory. Unpackaged
runs set an absolute manifest override from Electron's user data directory.

## Building

```bash
pnpm --filter shell-steam build           # renderer (<game>/dist-electron/renderer/) → main (dist-electron/)
pnpm --filter shell-steam start           # run it unpackaged
GAME=ui-template pnpm --filter shell-steam build
```

## Building installers for the three OSes

electron-builder, configured in [electron-builder.yml](electron-builder.yml); output in
the game's own `dist-electron/release/`.

```bash
pnpm --filter shell-steam dist            # for the OS you are on
pnpm --filter shell-steam dist:win        # Windows → NSIS .exe + .zip   (x64)
pnpm --filter shell-steam dist:mac        # macOS   → .dmg + .zip        (x64 + arm64)
pnpm --filter shell-steam dist:linux      # Linux   → AppImage + .tar.gz (x64)
pnpm --filter shell-steam dist:all        # all three (-wml)
```

`.tar.gz` rather than `.deb` on Linux on purpose: a Steam depot wants plain files, not a
system package.

### What can be cross-built from where

| Building on | → Windows                                       | → macOS                             | → Linux                |
| ----------- | ----------------------------------------------- | ----------------------------------- | ---------------------- |
| Windows     | yes                                             | no (macOS needed for `dmg`/signing) | yes (WSL2 recommended) |
| macOS       | yes (wine needed for NSIS)                      | yes                                 | yes                    |
| Linux       | yes (wine needed for NSIS; `zip` works without) | **no**                              | yes                    |

One machine (or CI runner) per OS is the only fully reliable route. Nothing here needs native
compilation (`npmRebuild: false`): `koffi` ships prebuilt binaries for every target, and
`steamworks-ffi-node` is plain JavaScript on top of it. But **Valve's redistributables are
per-OS**, and the `steamworks_sdk/` folder you copy in holds all of them at once — so a
cross-built package carries the right library only if that folder is the complete
`redistributable_bin/`, not just your own platform's file.

### Packaged Remote Dev shell

For a two-machine Steam test, keep the source tree and Vite process on the development machine
and copy this special artefact to each test machine. On launch it asks for a trusted Vite URL
(for example `https://192.168.1.160:5173/`), remembers it in Electron's user-data folder, opens
DevTools, and enables the normal developer menu and game debug shortcuts. It still initialises
Steam natively on the test machine, so Steam lobbies and P2P traffic are real.

```bash
# Pick the target you need. The files land in the game's own dist-electron/release-remote-dev/.
pnpm --filter shell-steam dist:remote:win
pnpm --filter shell-steam dist:remote:mac
pnpm --filter shell-steam dist:remote:linux
```

The normal `dist:*` commands remain player-like packaged builds: no prompt, menu, DevTools, or
developer shortcuts. Remote Dev is intentionally a trusted-LAN tool: the entered server supplies
the renderer JavaScript to an Electron window with the game's Steam bridge. Do not enter an
untrusted URL. The development machine's web shell is configured to listen on the LAN; allow
port 5173 through its firewall and start it with `pnpm --filter shell-web dev`. Vite's local
self-signed certificate is accepted automatically for the exact server host and port entered in
the Remote Dev prompt (including its HMR WebSocket), never for other destinations.

### Steam-specific packaging

Already handled by `electron-builder.yml`:

- `asarUnpack: **/node_modules/koffi/**` (and `steamworks-ffi-node`) — a `.node` cannot be
  loaded from inside an asar archive.
- `extraResources: steamworks_sdk/**/*` — Valve's redistributables, landing at
  `resources/steamworks_sdk/`, which is where `electron/steam.ts` points the SDK when packaged.
  It is a **glob**, so a machine without the SDK still builds — it just produces an app that
  reports `{ available: false }`. Check for it before shipping.
- `extraFiles: steam_appid.txt` — generated by `prepare-env` from the mounted game's `.env`, then
  placed **beside the executable**, where the Steam client looks for it.
- `extraResources: .env.generated → .env` — the resolved per-game environment; `electron/env.ts`
  reads it from `process.resourcesPath` in a packaged app.
- **Identity comes from the game**: `<game-repo>/electron-builder.json` supplies appId,
  productName and copyright, which
  [`scripts/dist.mjs`](scripts/dist.mjs) applies as `-c.` overrides on top of this file. A game
  with no `productName` there ships under its package.json `"game".title`; the other values here
  are fallbacks for a game that says nothing. The window title is the page's `<title>`, which also
  comes from the game (`%GAME_TITLE%` in `index.html`).
- `node_modules/steam_api/dist-node/**` — the main process requires this at runtime;
  electron-builder follows the pnpm workspace symlink.

Before uploading a real build to a depot:

1. Set your real app id only in the mounted game's ignored `.env`; the build command generates
   `steam_appid.txt` and `.env.generated` from it.
2. Turn on Steam's DRM re-launch: in [`electron/steam.ts`](electron/steam.ts) call
   `initSteam({ …, restartIfNecessary: true })`. When it returns `restarting: true` the process
   must exit immediately — Steam is starting a fresh copy through the client. It is off in this
   repo because in dev it would kill your vite session and launch the _installed_ game instead.
3. Upload the contents of `<game>/dist-electron/release/<platform>-unpacked/` (or the extracted `.tar.gz`) with
   `steamcmd` / the Steamworks SDK content builder — an installer is not what a depot wants.
