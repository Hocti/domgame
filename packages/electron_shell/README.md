# electron_shell

Everything the electron shells share: the window and its shape rules, the display/window ipc,
the dev menu bar, DevTools wiring and the app lifecycle — plus the preload half that exposes all
of it to the renderer.

`shell-steam` uses this package for its Electron half. Keeping that platform code here makes it
available to a future non-Steam Electron shell without duplicating it.

What is left in a shell after this:

```ts
// apps/shell-steam/electron/main.ts — its Electron bootstrap
import path from 'node:path';
import { bootShell } from 'electron_shell';

bootShell({
	preload: path.join(__dirname, 'preload.js'),
	indexHtml, // the mounted game's dist-electron/renderer/index.html, or dist/ inside a packaged app
});
```

```ts
// apps/shell-steam/electron/preload.ts — before adding its Steam globals
import { exposeShellApi } from 'electron_shell/preload';

exposeShellApi('steam');
```

`shell-steam` then adds `initSteamShell()` and the Steam globals.

---

## What is in here

| Module | Runs in | Does |
| --- | --- | --- |
| `bootstrap.ts` | main | `bootShell()` — gpu prefs, ipc, the window, the app lifecycle |
| `display.ts` | main | display/window ipc, the shape rules, `windowActions` |
| `devMenu.ts` | main | the dev menu bar (unpackaged builds only) |
| `preload.ts` | preload | `exposeShellApi()` → `window.__SHELL__` / `__SHELL_API__` |
| `windowShape.ts` | anywhere | the placement arithmetic — pure, and unit-tested |

`.` and `./preload` are separate entries on purpose: only `preload.ts` runs in the preload
context, and importing one into the other's process is a mistake worth catching.

## The window is not freely resizable

`windowShape.ts` owns one rule, `WINDOW_SHAPE`:

| | |
| --- | --- |
| minimum size | **1280 × 800** — a box to cover, not a size: 4:3 means 1280×960, 21:9 means 1866×800 |
| shapes | **exactly four**: 4:3, 16:10, 16:9, 21:9 (`ASPECTS`) — not a range between the ends |

A drag goes wherever the mouse goes; when it settles (≈220 ms after the last resize event) the
window snaps to the **nearest of the four shapes** at the size that *covers* what was drawn — the
dimension you pulled survives and the other grows to meet it. The shape comes first and the size
follows from it, so the window can never land at 1.78-and-a-bit: every layout in a game on this
stack is authored against one of the four, and a shape between two of them is one nothing was
drawn for. Fullscreen and maximized are left alone (those sizes belong to the OS), and so is a
window the app itself just placed (`quiet()`).

Sizes the *game* asks for (`platform_env.setWindowSize`) go through the same clamp, so a game
cannot route around it. The rule is reported to the renderer as `DisplayState.windowShape`
(including the `aspects` list), and `platform_env`'s `windowScale.ts` turns it into what a
settings panel actually offers — a percentage of the screen and one of these shapes, rather than
a list of pixel sizes most monitors cannot show.

Two rules that are easy to get wrong, and are covered by `test/windowShape.test.ts`:

- **the clamp is idempotent** — its own `setContentSize` fires another `resize`, so a result that
  moved again would never settle;
- **a resize must be followed by `keepInside`** — `setContentSize` anchors the top-left corner, so
  shrinking a centred window leaves it hanging off its screen, and on a multi-monitor desktop that
  is enough to push it onto the neighbouring monitor.

## Moving the window between screens

`windowActions.moveTo(id)` sizes the window for the screen it is going **to** (not the one it is
leaving) and centres it there.

> **Wayland cannot do this.** Under KDE/KWin or GNOME/Mutter on Wayland an application may not
> place its own window: the protocol has no "put yourself at x,y", so electron accepts
> `setBounds`, caches it, and the compositor ignores it — the window never moves, or springs
> back. The shell detects this and reports it as `DisplayState.canPlaceWindow: false`, which is
> what makes the games drop their "Screen" row instead of offering a choice that does nothing
> (`platform_env.canPlaceWindow()`). Resizing is unaffected, so every other video row stays.
>
> Detection is the session (`WAYLAND_DISPLAY` / `XDG_SESSION_TYPE`) *plus* the backend electron
> actually took — inside a wayland session it still goes through XWayland, where placement works,
> unless `--ozone-platform[-hint]` / `ELECTRON_OZONE_PLATFORM_HINT` asked for wayland (or there is
> no `DISPLAY` left to fall back to). A move that is accepted and then ignored anyway flips the
> same flag, so a compositor this misreads corrects itself on the first attempt.
>
> Run on X11 if you need it:
>
> ```bash
> ELECTRON_OZONE_PLATFORM_HINT=x11 pnpm --filter shell-steam dev
> ```
>
> Windows, macOS and X11 place windows normally.
>
> **Which screen the window is on** is the same missing piece, and it does affect sizing. A
> wayland client owns no screen coordinates, so `win.getBounds()` is electron's own cache — a
> position that was never true — and `screen.getDisplayMatching` on it names an arbitrary screen.
> On a desktop with one big and one small monitor that regularly caps a window on the 4K screen
> to the laptop panel's `workArea`, with no way for the player to undo it. So under wayland (and
> only there) `displayOf` answers with the **largest** display instead of asking: too large is
> recoverable, too small silently takes sizes away.

## The dev menu bar

Unpackaged runs get a menu bar; packaged builds get `Menu.setApplicationMenu(null)` and no menu
at all, so nothing here can reach a player.

| Menu | What is in it |
| --- | --- |
| **Dev** | user data folder (where `display.json` lives), electron/chromium/node versions |
| **View** | reload, reload ignoring cache, DevTools (F12), zoom |
| **Window** | size presets, fullscreen (Alt+Enter), center, move to screen, v-sync for the next launch |
| **Game** | whatever the game declared |

The **Game** menu is not the shell's: the game declares its own commands through
`platform_env.setDevMenu([{ id, label, group?, checked? }])` and receives the picks through
`onDevCommand(id => …)`. The shell only draws them, which keeps it game-agnostic. The web shell
has no menu bar, so the game draws the *same* list in its F9 dev panel — see
`games/multiplay-template/src/devMenu.ts`.

## Building

Plain `tsc` → `dist-node/` (CommonJS, what an electron main process loads). The shells build it
before their own main process (`pnpm electron-shell` / `pnpm deps`), and electron-builder copies
`node_modules/electron_shell/dist-node/**` into the packaged app — the same way `steam_api` is
already handled.
