# domgame — gamepad-first DOM game UI, online play, and fork-able game templates

A pnpm + turbo monorepo: the domgameui libraries (a game UI driven entirely by gamepad), the
domgame-netkit netcode libraries, and two game templates built on top of them:

- **`games/multiplay-template`** — the main fork target: a **multiplayer game template**. Steam
  networking, rollback netcode and local 4-player (shared keyboard / multiple gamepads) are wired
  end-to-end; the demo gameplay (Pong) is deliberately simple so that forking into your own
  multiplayer game means swapping out the `game/` logic while keeping the already-complete UI,
  input, settings and netcode plumbing.
- **`games/ui-template`** — a single-player UI/theming demo, exploring alternative visual styling
  for a single-player game. Parked for now; once the multiplayer template stabilizes, this one
  will be rebuilt on top of its internals instead of drifting on its own.

```
raw Gamepad ──▶ gamepad_standardizer ──▶ controlwrap ──▶ domgameui ──▶ games/* ──▶ shells
                (SDL-driven mapping)      (unified input)  (light-DOM UI)  (your game)  (web/electron/steam)
```

## Libraries (`libs/`) and internal packages (`packages/`)

`libs/` holds the standalone libraries — own git repo, own semver, published to npm, usable
outside this monorepo. `packages/` holds workspace-only internals: private, unversioned, never
published, free to change without a release.

| Package                                              | What it does                                                                                                                              | Docs                                           |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| [`gamepad_standardizer`](libs/gamepad_standardizer/) | Pure functions: raw Gamepad → standardized buttons/directions (SDL DB driven)                                                             | package README                                 |
| [`controlwrap`](libs/controlwrap/)                   | State layer: keyboard + gamepad + mouse + virtual gamepad → one unified `InputGroup`                                                      | package README                                 |
| [`domgameui`](libs/domgameui/)                       | Presentation layer: light-DOM components (v3, lit-html + subclass + copy-to-own) that consume `InputGroup` and manage focus/cursor/panels | package README                                 |
| [`domvirtualpad`](libs/domgameui-kit/domvirtualpad/) | On-screen touch gamepad (SVG) that feeds controlwrap's `VirtualGamepadMaster` — the UI controlwrap deliberately doesn't ship              | package README                                 |
| [`connectpanel`](libs/domgameui-kit/connectpanel/)   | Connection panels: TURN and server settings, invites by link, QR code or text — part of [domgameui-kit](libs/domgameui-kit/)             | package README                                 |
| [`roompanel`](libs/domgameui-kit/roompanel/)         | In-game room panel: roster, ping, host controls, P2P voice chat — part of [domgameui-kit](libs/domgameui-kit/) with `domvirtualpad`       | package README                                 |
| [`@domgame-netkit/*`](libs/netkit/)                  | Netcode: lobby transports, signalling, input sync, rollback, the match layer — one repo, [domgame-netkit](libs/netkit/)                   | [libs/netkit/README.md](libs/netkit/README.md) |
| [`platform_env`](packages/platform_env/)             | Environment detection (web / pwa / electron / steam, touch, steam player info)                                                            | —                                              |
| [`settings_store`](packages/settings_store/)         | Typed localStorage settings engine — holds no shape of its own                                                                            | package README                                 |
| [`utils`](packages/utils/)                           | Dependency-free helpers; `utils/rng` is a seeded random (same seed string → same stream)                                                  | package README                                 |
| [`i18n`](packages/i18n/)                             | i18next wrapper + the extract → translate → import CLI; holds no strings itself                                                           | package README                                 |

Each `libs/` folder is its own git repository and is usable outside this workspace through npm;
the GitHub names say which family a repo belongs to (`domgameui-*`, `domgame-netkit`, `domgame-*`) —
see [docs/agent/git.md](docs/agent/git.md). Everything under `packages/` is internal to this workspace.

## The games (`games/`) and the shells (`apps/`)

```
games/multiplay-template/  ★ multiplayer game template (Steam / rollback netcode / local 4p). Main fork target
games/ui-template/         single-player UI demo — parked, not actively developed
apps/shell-web/            vite web app + PWA
apps/shell-steam/          electron + steamworks-ffi-node desktop shell (graceful fallback without Steam)
```

Each shell loads whichever game the `GAME` env var selects (default `multiplay-template`) — game
logic never lives in a shell, and no shell depends on any game. A game is any workspace package
marked `"game": true` that exports `mountGame(container)`, wherever it lives; see
[AGENTS.md](AGENTS.md) for how the selection works.

**→ To fork the multiplayer template into your own game, read
[docs/template-guide.md](docs/template-guide.md).**

## Quick start

```bash
pnpm install
pnpm --filter shell-web dev                 # https://localhost:5173 (multiplay-template)
pnpm shell -F shell-web -Game ui-template   # same, but loads the other template
```

## Workspace scripts

```bash
pnpm build        # turbo: build all packages/apps (dependency order handled)
pnpm test         # turbo: run all vitest suites
pnpm typecheck    # turbo: typecheck everything
pnpm sync-configs # copy shared tsconfig/prettier/global.d.ts into each package
```

## More docs

- [docs/template-guide.md](docs/template-guide.md) — fork → edit → build, full walkthrough
- [AGENTS.md](AGENTS.md) — monorepo internals, git architecture, config sync, publishing
