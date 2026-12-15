# Shells (`apps/`)

Two shells mount whichever game `GAME=` names: `shell-web` (vite + PWA) and `shell-steam`
(electron + Steam; it gracefully falls back to plain Electron when Steam is unavailable).

**A shell contains no game logic, ever.** See the hard rules in the root [AGENTS.md](../AGENTS.md).

### games/ layout & shell responsibility boundary

- **Every game** exports `mountGame(container)`, carries a `"game"` marker in its package.json, and
  contains all its own game logic + UI. A shell resolves the bare `game` import to one of them via
  the `GAME` env var (`pnpm shell -F <shell> -Game <game>`, default `multiplay-template`), so only
  one is ever bundled at a time. All read the environment **only** through `platform_env` — none
  imports `electron`/the Steam SDK or reads `window.__SHELL__` directly.
- **Shells** (`shell-web`/`shell-steam`) are thin. A shell may only:
  (a) create a window / load the page, (b) declare itself via `window.__SHELL__`
  (`'web'`/`'steam'`), (c) bridge platform services (e.g. steam init → `window.__STEAM__`,
  quit → `window.__SHELL_API__.quit`, window/screen control → `window.__SHELL_API__.display`).
  **No game logic in a shell, ever.** The same shell code runs unchanged for every game.
- **No game's name in a shell, either.** `index.html` holds `%GAME_TITLE%`-style placeholders and
  shell-web's PWA manifest reads the same identity — both from the game's package.json `"game"`
  object via `resolveGame().identity`. → [docs/agent/architecture.md → A game's identity](../docs/agent/architecture.md#a-games-identity)

### The shared electron half

`shell-steam` uses the shared **[`electron_shell`](../packages/electron_shell/)** package for its
window, display IPC, dev menu bar, DevTools, app lifecycle, and preload API. Its `main.ts` is
`bootShell({ preload, indexHtml })` plus Steam initialisation; its preload is
`exposeShellApi('steam')` plus the Steam globals.

Add a feature shared by Electron-based apps to `packages/electron_shell`; keep Steam-specific
behaviour in `shell-steam`.

### Display / window control (electron + steam only)

`electron_shell`'s `display.ts` (main process) → preload → `window.__SHELL_API__.display` →
`platform_env` (`hasDisplayControl` / `displayState` / `onDisplayChange` / `setWindowSize` /
`moveToDisplay` / `setFullscreen` / `setVsync`). `platform_env`'s `DisplayState` is the contract
between the two halves; the game asks `hasDisplayControl()` and shows the display-size / aspect / v-sync /
screen / max-refresh rows only when it is true — a browser tab can do none of those, so the web
build never offers them. Two things sit in the main process on purpose:

- **v-sync** is a chromium command-line switch read while the process starts, so it cannot live in
  the renderer's `localStorage`. It is stored in `userData/display.json`, applied by
  `applyGpuPrefs()` **before `app.whenReady()`**, and a change only takes effect on the next
  launch — the panel compares `state.vsync` (running) with `state.vsyncPending` (chosen) and asks
  for a restart while they differ.
- **Alt+Enter** toggles fullscreen via `before-input-event`, so it works whatever the page is
  doing. The game learns about it through `onFullscreenChange` and keeps its settings row honest.

The window is also **not freely resizable**: minimum 1280×800, aspect 16:10 – 21:9, snapped when
a drag settles (`windowShape.ts`, reported to the game as `DisplayState.windowShape` so it can
stop offering sizes the window would refuse). Moving the window between screens cannot work under
Wayland — the compositor, not the app, places windows there; the shell warns once and X11 is the
workaround. See [packages/electron_shell/README.md](../packages/electron_shell/README.md).

### Steam appid, and everything else that is per-game

**The appid belongs to the game, not to this shell.** `<game>/.env` sets `STEAM_APP_ID` (`480` =
Valve's SpaceWar test app is the usual dev value); `scripts/shell.mjs` merges it into the process
it spawns via `@mono/configs/gameEnv`, so one shell builds any number of games and a private
game's id never has to be pasted into the public repo. `apps/shell-steam/.env` still works as a
fallback for a game that specifies none. Precedence throughout: **real process env > game .env >
shell .env**.

`pnpm --filter shell-steam prepare-env` (which every `dev`/`build`/`start` runs first) resolves
that and writes two ignored files: `steam_appid.txt` — the copy the Steam client itself reads,
placed beside the executable by electron-builder — and `.env.generated`, shipped into the
packaged app's resources as `.env`. The electron **main** process reads it there through
`electron/env.ts`, a 40-line KEY=VALUE reader (vite's `import.meta.env` only exists in the
renderer).

The installer's identity is per-game too: `<game-repo>/electron-builder.json` (appId,
productName, copyright, `directories.output`) is applied by `scripts/dist.mjs` as `-c.` overrides
on top of the shell's `electron-builder.yml`, which keeps only shell-level packaging. With no
`productName` there, the game's `"game".title` is used, so nothing ships under the shell's
placeholder name.
The result travels preload → `window.__STEAM__` → `platform_env.steamInfo()`
(`{ available, appId, playerName, steamId }`); the multiplayer template's Steam-user badge
renders from that and self-hides everywhere else.

---

### Steam SDK binding

- `shell-steam` degrades gracefully: if the SDK can't init (no Steam client, or Valve's
  redistributable absent), it logs once and runs as plain electron. `steamworks-ffi-node` is an
  **optionalDependency**, and only this shell depends on it — a web/electron bundle never
  contains a byte of it. It reaches Steam through **FFI**, so it needs
  `steamworks_sdk/redistributable_bin/` present (gitignored, developer-supplied — see
  `apps/shell-steam/README.md`); it deliberately replaces `steamworks.js`, which only binds the
  deprecated `ISteamNetworking` P2P interface.
