# Git architecture

There are **several independent git repositories** in this workspace. The nested ones live under
`libs/` or under `games/<private-game>/` — `packages/` and `apps/` are always plain root-repo
directories, so a `git status` surprise can only ever come from those two places.

A GitHub name carries its family only when the repo was born inside it: `domgame` (the workspace),
`domgameui`, `domgameui-kit`, `domgameui-gamepad-fonts` (the UI stack), `domgame-netkit` (netcode),
`domgame-example-*` (example games). `controlwrap`, `gamepad_standardizer`
and `Webdirlist` predate domgameui, work on their own, and keep their original names.

| Repo                    | Path                         | Remote                                           | Visibility  |
| ----------------------- | ---------------------------- | ------------------------------------------------ | ----------- |
| domgame (root)          | `/`                          | https://github.com/Hocti/domgame                 | public      |
| domgameui               | `libs/domgameui/`            | https://github.com/Hocti/domgameui               | public      |
| domgameui-kit           | `libs/domgameui-kit/`        | https://github.com/Hocti/domgameui-kit           | public      |
| controlwrap             | `libs/controlwrap/`          | https://github.com/Hocti/controlwrap             | public      |
| gamepad_standardizer    | `libs/gamepad_standardizer/` | https://github.com/Hocti/gamepad_standardizer    | public      |
| domgameui-gamepad-fonts | `libs/gamepad_fonts/`        | https://github.com/Hocti/domgameui-gamepad-fonts | public      |
| domgame-netkit          | `libs/netkit/`               | https://github.com/Hocti/domgame-netkit          | public      |
| domgame-assets          | `libs/domgame-assets/`       | https://github.com/Hocti/domgame-assets          | public      |
| Webdirlist              | `libs/webdirlist/`           | https://github.com/Hocti/Webdirlist              | public      |
| a game with own repo    | `games/<game>/`              | its own                                          | its own     |
| domgame-experiments     | `experiments/`               | https://github.com/Hocti/domgame-experiments     | **private** |
| domgame-notes           | `notes/`                     | https://github.com/Hocti/domgame-notes           | **private** |

The local folder keeps the package's short name; a game's folder (`games/tanks/`) likewise differs from its repository (`domgame-example-tank`).
The netkit packages are published under the `@domgame-netkit/` npm scope; the UI libraries keep the npm
names they already have.

The history of the workspace before the public `domgame` snapshot lives in
https://github.com/Hocti/domgameonline-history (private, archived).

`libs/netkit/` is one repo with several packages one level down (`libs/netkit/netplay`,
`libs/netkit/netlobby`, …) and no `package.json` of its own — the `libs/*/*` workspace glob finds
them. Netcode packages go there, never into a repo of their own: they are one product.

`experiments/` holds work that is not ready to be anyone's dependency (a pixi effect library, a
prototype). It is gitignored by root and outside the pnpm workspace: each experiment installs
itself (`pnpm install --ignore-workspace` inside its folder). When one is ready it moves out
into `libs/`, a game, or a repo of its own.

`libs/domgameui-kit/` has the same shape for ready-made domgameui pieces (`roompanel`,
`connectpanel`, `domvirtualpad`).

`notes/` is the owner's private notes: `PROGRESS.md`, plans, status reports, screenshots. Like
`experiments/` it is gitignored by root, so nothing in it is ever part of a public commit. A public
document may not link into it.

## A private game is gitignored, NOT a gitlink

The `libs/*` repos are recorded in the root index as gitlinks — root stores which commit each is
at. **A private game deliberately is not.** The root repo records nothing about it: not its
files, not a commit SHA, and (unlike a real submodule) not a remote URL. The two repos are
committed and pushed independently; there is no pointer to keep in sync.

The rule is written as a **whitelist**, because the blacklist form failed in exactly the way you
would expect — the one line naming the private game was deleted in an unrelated commit and
nothing noticed:

```gitignore
/games/*
!/games/AGENTS.md
!/games/multiplay-template/
!/games/ui-template/
```

Everything under `games/` is invisible to the public repo unless it is named here. Adding a game
is therefore safe by default, and _publishing_ one is the deliberate act. A `.env` rule sits
below the whitelist (last matching pattern wins) so a template's own `.env` stays private while
its `.env.example` is tracked.

### The shape of a private game

A private game's folder, `games/<private-game>/`, may be a git root that holds **no
`package.json`**; its packages then sit one level deeper (`games/<private-game>/game`,
`games/<private-game>/test_repo`). That is what lets a game be a mono repo of its
own — a level editor or a rules module that no other game will ever want lives beside the game
rather than in the framework's `libs/`. `pnpm-workspace.yaml` carries a two-level `games` glob for it (`gameResolve.mjs` reads the same
list); a directory with no `package.json` simply contributes nothing.

See that game's own `AGENTS.md` — including how to fork the whole folder into a second game.

### The accepted cost

`pnpm install` writes the private game's importer paths and third-party deps into the root
`pnpm-lock.yaml`, which is public. **No source leaks, but the package names do** — keep them
uninformative if that matters. A public clone must also use plain `pnpm install`:
`--frozen-lockfile` fails there, because the lockfile names importers that are not on disk.

VS Code will not auto-detect a git repo inside a gitignored folder; `.vscode/settings.json` lists
`games/*` and `games/*/*` in `git.scanRepositories` so it still gets its own Source Control
section.

## Current stage: nested independent repos (pre-submodule)

Each nested repo has its own `.git/`. The root git treats the `libs/` ones as **gitlink entries**
(mode 160000) — root records which commit each is at, but does not track their file contents.

**Important:** When committing, you must commit inside each sub-repo separately, then commit in
root if you want the root to update its gitlink pointer.

```bash
# Typical workflow — change something in controlwrap:
cd libs/controlwrap
git add -A && git commit -m "feat: ..."
cd ../..
git add libs/controlwrap
git commit -m "chore: bump controlwrap ref"
```

A private game has no such second step: nothing in root points at it.

### VS Code Source Control

VS Code shows one section per repository. **Git Graph does not**: it only searches workspace
folders and never descends into a repo it has found, so it lists root and its submodules (`libs/*`)
and nothing gitignored (`notes/`, `experiments/`, private games). Open the multi-root workspace file
`../domgameonline.code-workspace` (beside this repo, outside it, because it names private games and
root is public) and each of those repos is a workspace folder, so Git Graph lists it. A new private
game or notes repo needs one more `folders` entry there.

## Future: promote to proper submodules

When ready to push everything to github:

```bash
# 1. Push each sub-repo to its github remote
cd libs/gamepad_standardizer && git push -u origin main
cd ../controlwrap && git push -u origin main
cd ../domgameui && git push -u origin main
cd ../..

# 2. Convert nested repos to proper submodules in root
mv libs/gamepad_standardizer /tmp/gps_backup
mv libs/controlwrap /tmp/cw_backup
mv libs/domgameui /tmp/dgu_backup
git submodule add https://github.com/Hocti/gamepad_standardizer.git libs/gamepad_standardizer
git submodule add https://github.com/Hocti/controlwrap.git libs/controlwrap
git submodule add https://github.com/Hocti/domgameui.git libs/domgameui
git commit -m "chore: promote packages to submodules"
```

After promotion, `git clone --recursive <root-url>` will fetch all three repos. **A private game
is never promoted** — a submodule would publish its URL, which is the whole thing being avoided.

---

---

[↑ root AGENTS.md](../../AGENTS.md)
