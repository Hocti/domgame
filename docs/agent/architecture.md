# Architecture — packages, games, shells

The two template games are described in [../../games/AGENTS.md](../../games/AGENTS.md).

## Package Structure

The split is **who owns the code**, not what it does:

- **`libs/`** — standalone libraries. Each has its **own git repo**, its own semver, its own
  README/demo, and is meant to be usable outside this monorepo (published to npm). Nothing in
  `libs/` may import from `packages/` or `apps/` — that would make it unusable standalone.
- **`packages/`** — internal packages of _this_ workspace. `"private": true`, version `0.0.0`,
  no repo of their own (the root git tracks their files), never published. They may depend on
  `libs/`.
- **`games/`** — the template games. Each exports `mountGame()` and carries a `"game"` marker in
  its package.json, which is also its identity (see "A game's identity" below). Depend on
  `libs/` + `packages/`; nothing depends on them.
- **`apps/`** — the shells only. They mount whichever game `GAME=` names and depend on no game.
- **A private game** lives in `games/<name>/` with its **own git repo**, gitignored by this one.
  It may be a mono repo itself: that folder holds no package.json and its packages sit one level
  deeper (`games/<game>/game`, `games/<game>/test_repo`). → [git.md](git.md)

```
domgame/                       # root git
├── libs/                      # each is its OWN git repo — see git.md
│   ├── gamepad_fonts/         gamepad_fonts        — npm library (COLR/CPAL controller glyph webfonts)
│   ├── gamepad_standardizer/  gamepad_standardizer — npm library (depends on gamepad_fonts)
│   ├── controlwrap/           controlwrap          — npm library (depends on gamepad_standardizer)
│   ├── domgameui/             domgameui            — npm library (depends on controlwrap)
│   ├── domgameui-kit/         ONE repo, no package.json of its own; ready-made domgameui pieces:
│   │   ├── roompanel/         roompanel            — in-room panel + voice chat; ports, no transport
│   │   ├── connectpanel/      connectpanel         — TURN / server settings, invites by link, QR or text
│   │   └── domvirtualpad/     domvirtualpad        — touch pad UI
│   ├── netkit/                ONE repo (domgame-netkit), every netcode package one level down, npm scope @domgame-netkit/:
│   │   ├── framesync/         framesync            — input packets, start barrier, pulse, checkpoints
│   │   ├── rollback/          rollback             — prediction + deterministic resimulation
│   │   ├── netplay/           netplay              — the match layer every game imports: MatchSession,
│   │   │                                             RollbackDriver, MatchRunner; depends on framesync + rollback
│   │   ├── netlobby/          netlobby             — lobby transports (ws, WebRTC, loopback) + impairment engine
│   │   ├── netsignal/         netsignal            — room list + WebRTC mailbox (Vercel or node)
│   │   ├── netdir/            netdir               — directory a self-hosted room announces to
│   │   ├── modelstategame/    modelstategame       — deterministic state primitives + bounded history
│   │   ├── state-presenter/   state-presenter      — reconcile state into pooled view objects
│   │   └── rollback-testbed/  (private)            — headless consumer of rollback
│   └── webdirlist/            webdirlist           — npm library (directory listing: manifest or fs)
├── packages/                  # workspace-only, private, never published, root-git tracked
│   ├── configs/               @mono/configs   — shared tsconfig, eslint, prettier
│   ├── domgame/               @hocti/domgame  — the one npm package for game makers: CLI + what `pnpm pack:domgame` assembles → domgame-package.md
│   ├── electron_shell/        electron_shell  — main-process + preload code every electron shell shares
│   ├── steam_api/             steam_api       — Steamworks for Electron as plain JSON (main + renderer halves)
│   ├── netlobby_steam/        netlobby_steam  — netlobby over Steam lobbies, through steam_api's bridge
│   ├── platform_env/          platform_env   — env detection (target/touch/steam/quit)
│   ├── settings_store/        settings_store — typed localStorage settings engine; holds no shape itself
│   ├── utils/                 utils          — dependency-free helpers (seeded random: `utils/rng`)
│   └── i18n/                  i18n           — i18next wrapper + extract/translate/import CLI; holds no strings itself
├── games/                     # PRIVATE BY DEFAULT — the root .gitignore whitelists the templates
│   ├── multiplay-template/    ★ multiplayer template (Steam / rollback netcode / local 4p). Main fork target
│   │   ├── src/               code — modules only
│   │   ├── assets/            THIS game's runtime assets, loaded by path → docs/agent/assets.md
│   │   └── .env               THIS game's STEAM_APP_ID (gitignored; .env.example is tracked)
│   ├── ui-template/           single-player UI demo — parked, not actively developed (see Overview)
│   └── <private-game>/        PRIVATE, own git repo, gitignored — absent from a public clone
│       ├── game/              the mounted game; `pnpm play -G <private-game>`
│       └── test_repo/         a package belonging to that game, not to the framework
└── apps/                      # the shells — game-agnostic, depend on no game
    ├── shell-web/             vite web app + PWA        (port 5173)
    └── shell-steam/           electron + steamworks-ffi-node (falls back without Steam)
                               its Electron half uses packages/electron_shell
```

### Package relationships

```
@mono/configs   (devDep of everything)
      │
gamepad_standardizer   (standalone npm lib)
      │
controlwrap            (depends on gamepad_standardizer)
      │     │
      │     └──► domgameui    (v3: depends on controlwrap + lit-html; LitElement/factory removed)
      │              │
      │              └──► domvirtualpad  (SVG touch pad; depends on controlwrap + domgameui + lit-html)
      │
netkit/framesync + netkit/rollback   (no deps: wire protocol pieces; prediction engine)
      │
      └──► @hocti/netplay   (the match layer: a game supplies a `MatchGame` + a `MatchLink`
                             and imports MatchSession / RollbackDriver / MatchRunner)
      │
webdirlist             (standalone npm lib, zero-dep; one directory-listing API over a generated
                        manifest (web) or live fs (node) — see docs/agent/assets.md)
      │
platform_env           (depends on webdirlist; read by every game for env/steam/asset info)
      │
settings_store         (standalone, zero-dep; the store engine — each app declares its own shape)
      │
utils                  (standalone, zero-dep; seeded random — `utils/rng`, see its README)
      │
i18n                   (standalone; i18next runtime + the per-package <pkg>/locales/all.csv toolchain)
      │
games/**              (each consumes controlwrap + domgameui + platform_env + settings_store + utils + i18n,
                        and @hocti/netplay for online play)
      │
apps/shell-*           (each imports the selected `game` alias and calls mountGame(); web/electron/steam)
```

### games/ layout & shell responsibility boundary

- **Every game** exports `mountGame(container)`, carries a `"game"` marker in its package.json, and
  contains all its own game logic + UI. A shell resolves the bare `game` import to one of them via
  the `GAME` env var (`pnpm shell -F <shell> -Game <game>`, default `multiplay-template`), so only
  one is ever bundled at a time. All read the environment **only** through `platform_env` — none
  imports `electron`/the Steam SDK or reads `window.__SHELL__` directly.
- **Shells** (`shell-web`/`shell-steam`) are thin. A shell may only:
  (a) create a window / load the page, (b) declare itself via `window.__SHELL__`
  (`'web'`/`'steam'`), (c) bridge platform services (e.g. steam init → `window.__STEAM__`,
  quit → `window.__SHELL_API__.quit`, window/screen control → `window.__SHELL_API__.display`,
  directory listing → `window.__SHELL_API__.files`).
  **No game logic in a shell, ever.** The same shell code runs unchanged for every game.

### How a shell finds its game

`packages/configs/gameResolve.mjs` is the single answer to "where does a game live?". It walks
the workspace globs, collects every package, and returns the chosen one's absolute entry path:

```ts
// apps/shell-*/vite.config.ts
const game = resolveGame(); // GAME env var, default multiplay-template
resolve: {
	alias: {
		game: game.entry;
	}
} // absolute path — no node_modules symlink needed
server: {
	fs: {
		allow: [repoRoot];
	}
} // the entry is outside the shell's own root
optimizeDeps: {
	exclude: listWorkspacePackages().map((p) => p.name);
}
```

A game in a folder outside the workspace is named by `GAME_DIR` instead, and its framework imports
are resolved from the `@hocti/domgame` package → [domgame-package.md](domgame-package.md).

Three consequences worth knowing:

- **A shell declares no dependency on any game.** That is what lets the public repo mount a
  private game without ever naming it. `scripts/shell.mjs` passes
  `--filter <shell>... --filter <game>...` on a build so the libraries still get built first, and
  merges the game's own `.env` into the child's environment (`@mono/configs/gameEnv`) so the
  Steam appid and the installer identity travel with the game rather than with the shell.
- **`optimizeDeps.exclude` is derived, not hand-listed.** Every workspace package must be served
  from its own `src/` (`sourcePackageNames()`); `gamepad_fonts` in particular installs a `<style id="gamepad-fonts-face">`
  and only the first copy to run wins, so a second pre-bundled copy silently breaks glyphs.
- **Files loaded by path at runtime live in `<game>/assets/`**, not in a package's `src/`, and are
  reached through `platform_env`'s `assets()` / `assetUrl()`. One tree per game;
  `resolveGame().assetsDir` finds the mounted one and `@mono/configs/assetsDir` serves it and
  generates its `files.txt`. A game may still ship a `public/` folder for files it wants served
  verbatim with no index (`@mono/configs/gamePublic`). → [assets.md](assets.md)
- **Everything a shell shows _as_ the game comes from the game** — see the next section.

### A game's identity

No shell, library or package spells a game's name. What a shell presents the game as — the
window / tab title, the PWA manifest, the theme colour, the installer's fallback productName — is
declared in the game's package.json, in the same `"game"` field that marks it as a game:

```json
"game": {
  "title": "My Game",
  "shortName": "MyGame",
  "description": "…",
  "themeColor": "#000000",
  "backgroundColor": "#000000",
  "icons": [{ "src": "icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable" }]
}
```

| Field             | Used for                                                                      | Default when absent                   |
| ----------------- | ----------------------------------------------------------------------------- | ------------------------------------- |
| `title`           | `<title>` (an Electron window adopts it), PWA `name`, installer `productName` | the package name                      |
| `shortName`       | PWA `short_name` (home-screen label)                                          | `title`                               |
| `description`     | PWA `description`, `<meta name="description">`                                | package.json `description`, else `''` |
| `themeColor`      | `<meta name="theme-color">`, PWA `theme_color`                                | `#000000`                             |
| `backgroundColor` | page `<body>` background, PWA `background_color`                              | `themeColor`                          |
| `icons`           | PWA `icons`; each `src` is a path in the game's `public/`                     | the web shell's own neutral icons     |

`"game": true` still works and means "all defaults". `resolveGame().identity` returns the
declaration with every default applied (`readGameIdentity(pkg)` in `gameResolve.mjs`), and throws
when a declared icon is missing from `public/`. The shells apply it at build/dev time:

- **index.html** carries `%GAME_TITLE%`, `%GAME_SHORT_NAME%`, `%GAME_DESCRIPTION%`,
  `%GAME_THEME_COLOR%` and `%GAME_BACKGROUND_COLOR%` placeholders, filled by
  `@mono/configs/gameIdentity` (a vite `transformIndexHtml` plugin). An unknown `%GAME_…%` fails
  the build.
- **shell-web** builds its PWA manifest from it.
- **shell-steam**'s `scripts/dist.mjs` uses `title` as `productName` unless the game's
  `electron-builder.json` sets one; appId, copyright, icons and output folder stay in that file
  ([apps/AGENTS.md](../../apps/AGENTS.md)).

Steam lobbies follow the same rule from the other direction: `steam_api` reserves only
`__steamnet_*` lobby keys, and a game names its own lobby protocol tag with
`createSteamLobby({ protocol })` (`netlobby_steam`) so two games sharing an appid never list each
other's lobbies.

---

[↑ root AGENTS.md](../../AGENTS.md)
