# Template Guide — fork this repo into your own game

This repo is a **game template**: fork it, edit `games/multiplay-template`, and you get a game that ships to web
(+ PWA), desktop (electron), and Steam (electron + steamworks-ffi-node) — with input (keyboard / gamepad /
touch virtual pad), a light-DOM UI framework, audio, and settings persistence already wired.

The demo content is **Pong**. Replacing Pong with your game is the whole job.

---

## 1. Get it running

```bash
# fork / clone, then:
pnpm install
pnpm --filter shell-web dev        # → https://localhost:5173  (accept the self-signed cert once)
```

You should see the Pong title screen. Press any key/button to enter the menu.

> Gamepad API requires HTTPS — that's why the dev server uses a self-signed cert.

---

## 2. What to change, and where

Everything you edit lives under **`games/multiplay-template/src/`**. Nothing else needs touching for a normal game.

| You want to change…                                                             | Edit                                                                                                                                                                                           |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **The game's identity** (id, name, storage keys, directory id, Steam lobby tag) | `identity.ts` + the `"game"` object in package.json — the one place; nothing else spells the game's name                                                                                       |
| **Game rules / simulation** (the actual gameplay)                               | `game/` — `PongGame.ts` (deterministic simulation), `types.ts`                                                                                                                                 |
| **How the match crosses the network** (online play, rollback)                   | `game/matchGame.ts` — one `MatchGame` descriptor: frame length, idle input, input codec, config validator, state hash. The match layer is imported from `@domgame-netkit/netplay` — see below           |
| **How the game is drawn** (pixi.js canvas)                                      | `game/render.ts`                                                                                                                                                                               |
| **How input drives the game**                                                   | `game/inputAdapter.ts`                                                                                                                                                                         |
| **Game-flow screens** (title, menu, lobby, gameplay, result)                    | `screens/`                                                                                                                                                                                     |
| **UI look & feel** (buttons, lists, tabs, sliders…)                             | `components/` — these are copy-to-own subclasses of domgameui; edit them directly                                                                                                              |
| **Audio** (BGM tracks, sound effects)                                           | `audio/AudioBus.ts` + this game's `assets/audio/` (regenerate with `pnpm --filter multiplay-template gen-audio`) — see [docs/agent/assets.md](agent/assets.md)                                 |
| **Settings schema & persistence**                                               | `store/settings.ts` — the shape + defaults; the store engine is the `settings_store` package                                                                                                   |
| **Input setup** (which devices, profile persistence)                            | `input.ts`                                                                                                                                                                                     |
| **Screen navigation / app boot**                                                | `app.ts` (the `nav` router + `boot`)                                                                                                                                                           |
| **Hint text** (button legend / what the selection does)                         | `components/ControlHintBar.ts` + `app.ts` for control hints, `help=` on the controls in `screens/` for help hints — see [domgameui docs/hints.md](../libs/domgameui/docs/hints.md) (EN + 繁中) |
| **Mount point / exported entry**                                                | `index.ts` (`mountGame(container)`)                                                                                                                                                            |

### Online play comes with the simulation, not after it

The match layer is a library, **`@domgame-netkit/netplay`** (`libs/netkit/netplay`), and a game imports it rather
than copying it: the start handshake, the input packet, the pulse, pausing, checkpoints, resync,
rollback and the frame loop itself know nothing about any particular game. What they need to know
about yours is one object (Pong's is `src/game/matchGame.ts`):

```ts
import { hashState } from 'utils/state';
import type { MatchGame } from '@domgame-netkit/netplay';

export const myMatchGame: MatchGame<MyConfig, MyInput> = {
	frameMs: 1000 / 60,
	idleInput: { x: 0, fire: false },
	inputCodec: { bytes: 1, encode, decode }, // one seat's input, fixed width, quantised
	configCodec: { encode, decode }, // validate the host's config on arrival
	hashState, // canonical state fingerprint, compared across machines
};
```

Three conditions come with it: `MyConfig` has `players[i].controllerIndex` and an optional
`seed`; your state names its frame `tick` (root AGENTS.md rule 16); and your simulation has
`fullState` / `processFrame(inputs)` / `restore(state)` (`libs/netkit/rollback`'s `Simulatable`).

Your game screen then owns a `MatchRunner` and does only presentation. Call
`runner.advance(sample)` from each tick of `src/clock.ts` (never from `requestAnimationFrame`
directly — root AGENTS.md rule 17), draw `game.fullState` unless it answers `'handshake'` or
`'finished'`, and put sounds and the result screen in its `present(confirmed)` hook, which only
ever sees frames a rollback can no longer undo. `src/screens/GameScreen.ts` is the worked example;
`libs/netkit/netplay/test/matchGameContract.test.ts` runs a deliberately unrelated game through the whole
layer — copy it as the first test of your own game. The dev panel and anomaly log are wired in
through a `MatchObserver` (`src/net/matchObserver.ts`); pass it on, or leave it out.

The **Pong-specific** part is deliberately isolated so you can rip it out: `game/**` (match logic +
renderer + input adapter) plus the game-flow screens. The rest (`components/`, `store/`, `audio/`,
`input.ts`, title/menu/settings screens, `app.ts` nav) is reusable template infra, and none of it
names the game: tags are `app-*`, and every identity-derived string — localStorage keys, the room
directory id, the Steam lobby tag, the cloud save file, the menu wordmark — is read from
`src/identity.ts`. Forking is: edit that file, then replace `game/**` and the gameplay screens.

### Reading the environment

A game never imports `electron`/the Steam SDK and never reads `window.__SHELL__` directly.
Ask [`platform_env`](../packages/platform_env/) instead:

```ts
import { detectTarget, isTouchDevice, isSteam, steamInfo } from 'platform_env';

detectTarget(); // 'web' | 'pwa' | 'electron' | 'steam'
isTouchDevice(); // show the virtual gamepad?
steamInfo(); // { available, playerName? } — {available:false} everywhere but a live Steam session
```

See `screens/TitleScreen.ts` for the steam example (shows "Logged in as …" only when available).

---

## 3. Develop

```bash
pnpm --filter shell-web dev        # web / PWA, HMR across packages
pnpm --filter shell-steam dev      # electron + steam (falls back to plain electron with no Steam)
```

Editing any `games/multiplay-template/src/**` file hot-reloads the web shell.

### Dev tools

Every shell offers the same dev commands — dump the environment / display / settings, reset the
settings, open the input inspector, simulate a touch device. Only the surface differs:

- **web**: press **F9** for the dev panel. The command menu is at the top (clickable), the input
  inspector below it.
- **electron / steam**: the same commands are in the **Game** menu of the dev menu bar, next to
  the shell's own **Dev / View / Window** menus. Unpackaged builds only — a packaged game has no
  menu bar. F9 works there too, and `Game ▸ Panel ▸ Dev panel` opens it from the menu.

The list lives in [`games/multiplay-template/src/devMenu.ts`](../games/multiplay-template/src/devMenu.ts) —
add a command there and it appears in both places. The shells know nothing about what a command
does: the game publishes `{ id, label, group?, checked? }` through `platform_env.setDevMenu()`
and handles the picks from `onDevCommand()`.

> The electron/steam window is **not freely resizable** (min 1280×800, aspect 16:10 – 21:9; it
> snaps when a drag settles). Ask `platform_env.fitsWindowShape(w, h)` before offering a window
> size — `src/video.ts` does. See [packages/electron_shell/README.md](../packages/electron_shell/README.md).

---

## 4. Build

| Target          | Command                                          | Output                                                            |
| --------------- | ------------------------------------------------ | ----------------------------------------------------------------- |
| Web / PWA       | `pnpm --filter shell-web build`                  | `<game>/dist/` (static site)                                      |
| Desktop / Steam | `pnpm --filter shell-steam build` then `… start` | `<game>/dist-electron/renderer/`; `start` launches it             |

> Electron binaries: on first install pnpm skips electron's post-install download for safety. Run
> `pnpm approve-builds` (pick `electron`) once so the electron binary is fetched, then `start` works.

The electron main process is compiled to CommonJS (`apps/shell-steam/dist-electron/main.js`) and loads the vite build
from disk via `file://` — that's why `vite.config.ts` sets `base: './'`.

---

## 5. Steam

`shell-steam` is the desktop shell; it initialises [steamworks-ffi-node](https://github.com/ArtyProf/steamworks-ffi-node) when available and otherwise runs as plain Electron.

1. Replace `apps/shell-steam/steam_appid.txt` with your real Steam appid (the default `480` is
   Valve's SpaceWar test app for development).
2. Put Valve's SDK redistributables at `apps/shell-steam/steamworks_sdk/redistributable_bin/`.
   The SDK wrapper loads `steam_api64.dll` / `libsteam_api.*` through FFI and ships no copy of
   its own (Valve's licence), and the folder is gitignored — see
   [`apps/shell-steam/README.md`](../apps/shell-steam/README.md).
3. `steamworks-ffi-node` is an **optionalDependency**. If it can't init (no Steam client running,
   or that redistributable missing), the shell logs once and runs as plain electron — your game
   still works, `steamInfo().available` is just `false`.
4. To use more Steam features (achievements, overlay, cloud, lobbies, P2P…), extend
   `apps/shell-steam/electron/steam.ts` and pass results to the renderer through the preload →
   expose them via `platform_env` so the game stays Steam-agnostic. See the
   [steamworks-ffi-node docs](https://github.com/ArtyProf/steamworks-ffi-node).

The steam context is passed main → preload via `additionalArguments` (parsed from `process.argv`),
avoiding ipc timing races, and surfaced to the game as `window.__STEAM__` → `platform_env.steamInfo()`.

---

## 6. What you should NOT need to touch

- **`libs/*`** — the published libraries (gamepad_fonts / gamepad_standardizer / controlwrap /
  domgameui / domvirtualpad) — and **`packages/*`**, the internal ones (platform_env / settings_store / i18n /
  utils / steam_api / netlobby_steam). Treat them as dependencies. If you want them without forking
  the whole repo, install the `libs/` ones from npm and read each package README.
- **`apps/shell-*`** — the shells. Only touch a shell if you're adding a _platform service_
  (e.g. more Steam APIs), never game logic. Both shells load whichever game `GAME=` names, unchanged.

---

## 6b. Starting a game of your own, alongside the templates

You do not have to fork the repo — you can add a game next to the templates and keep pulling
template updates. A game is just a workspace package that:

1. sits in a folder the workspace globs cover (`games/*`, or a private folder of your own — this
   repo keeps its real game in a gitignored `games/<name>/` with its own git repo),
2. has a `"game"` marker and `"exports": { ".": "./src/index.ts" }` in its package.json,
3. exports `mountGame(container: HTMLDivElement)`.

Then `pnpm shell -F shell-web -Game <your-package-name>` mounts it in any shell. Nothing in
`apps/` or `packages/` has to learn its name.

**Give it an identity.** The shells name no game: the window / tab title, the PWA manifest, the
theme colour and the installer's fallback productName all come from your package.json. The marker
can be a bare `"game": true` (everything defaults — the title is then your package name), but you
almost always want the object form:

```json
"game": {
  "title": "My Game",
  "shortName": "MyGame",
  "description": "One line for the PWA manifest and <meta name=description>.",
  "themeColor": "#101018",
  "backgroundColor": "#000000",
  "icons": [
    { "src": "icons/icon-192.png", "sizes": "192x192" },
    { "src": "icons/icon-512.png", "sizes": "512x512", "purpose": "any maskable" }
  ]
}
```

Every field is optional; `icons` are paths inside your game's own `public/` folder, and without
them the web shell falls back to its neutral icons. The installer's appId, copyright and output
folder are a separate file, `electron-builder.json` beside your package
([apps/AGENTS.md](../apps/AGENTS.md)). The contract and its defaults:
[agent/architecture.md → A game's identity](agent/architecture.md#a-games-identity). Your own assets, locales and settings key live
inside your package; give it a fresh settings key rather than reusing a template's.

---

## 7. Using the libraries standalone (no fork)

Don't want the template? Each layer is an independent npm package:

- [`gamepad_standardizer`](../libs/gamepad_standardizer/) — raw Gamepad → standardized input
- [`controlwrap`](../libs/controlwrap/) — unified keyboard/gamepad/mouse/virtual input state
- [`domgameui`](../libs/domgameui/) — light-DOM UI components (v3, copy-to-own via `domgameui add`)

Each README covers standalone install and usage.
