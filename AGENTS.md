# Monorepo agent guide

pnpm workspace + turbo. Four publishable TypeScript libraries, some workspace-only packages, and
**games** mounted by two shells (web/PWA, electron+steam). A shell picks its game at
build/dev time; only one game is ever bundled.

```
libs/       standalone npm libraries, each with its own git repo
packages/   workspace-only, private, never published — except what `packages/domgame` carries to npm
games/      the template games (multiplay-template ★, ui-template) — each with its own assets/
apps/       the two shells — game-agnostic
docs/       plans and this guide's detail files
```

---

## Read this next — routing

Load only what the task needs. Each file is self-contained.

| Working on…                                                                                              | Read                                                                                              |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| **"where is this up to?"** — start here every session                                                    | [notes/PROGRESS.md](notes/PROGRESS.md) — the owner's private notes repo; absent in a public clone |
| package layout, what may import what, how a shell finds its game                                         | [docs/agent/architecture.md](docs/agent/architecture.md)                                          |
| a shell (`apps/`), display/window control, Steam appid                                                   | [apps/AGENTS.md](apps/AGENTS.md)                                                                  |
| a game (`games/`), screens, settings                                                                     | [games/AGENTS.md](games/AGENTS.md)                                                                |
| button glyphs, i18n, settings persistence                                                                | [docs/agent/ui-and-i18n.md](docs/agent/ui-and-i18n.md)                                            |
| **audio / any file loaded by path at runtime** — each game's own `assets/` tree                          | [docs/agent/assets.md](docs/agent/assets.md)                                                      |
| committing, sub-repos, keeping a game private                                                            | [docs/agent/git.md](docs/agent/git.md)                                                            |
| running dev servers, building, publishing to npm                                                         | [docs/agent/dev-build.md](docs/agent/dev-build.md)                                                |
| tsconfig / prettier / eslint / `global.d.ts`                                                             | [docs/agent/configs.md](docs/agent/configs.md)                                                    |
| "why is it like this?"                                                                                   | [docs/agent/decisions.md](docs/agent/decisions.md)                                                |
| **`libs/netkit`** — every netcode package (netplay, framesync, rollback, netlobby, netsignal, netdir, …) | [libs/netkit/AGENTS.md](libs/netkit/AGENTS.md), then that package's own `AGENTS.md`               |
| **`libs/domgameui-kit`** — ready-made domgameui panels (roompanel, connectpanel, domvirtualpad)          | [libs/domgameui-kit/AGENTS.md](libs/domgameui-kit/AGENTS.md), then that package's own docs        |
| hosting your own game, joining by address, browsing a directory                                          | [games/multiplay-template/docs/self-hosting.md](games/multiplay-template/docs/self-hosting.md)    |
| **online rooms from a browser build** — WebRTC between players, no game server                           | [games/multiplay-template/docs/online-rooms.md](games/multiplay-template/docs/online-rooms.md)    |
| `libs/webdirlist` specifically                                                                           | [libs/webdirlist/AGENTS.md](libs/webdirlist/AGENTS.md)                                            |
| **the `@hocti/domgame` npm package** — `domgame create`, a game outside the workspace, packing and publishing | [docs/agent/domgame-package.md](docs/agent/domgame-package.md) |
| forking this repo into a real game                                                                       | [docs/template-guide.md](docs/template-guide.md)                                                  |

Each `libs/*` package also has its own `AGENTS.md`.

---

## Hard rules

These hold everywhere. Everything else is detail in the files above.

1. **`libs/` may not import from `packages/` or `apps/`.** A standalone library that reaches into
   the workspace is not standalone. `packages/` may depend on `libs/`; games depend on both.
2. **No game logic in a shell, ever.** A shell creates a window, declares `window.__SHELL__`, and
   bridges platform services. The same shell code runs unchanged for every game.
3. **Games read the environment only through `platform_env`.** Never `window.__SHELL__`, never
   `import 'electron'`, never `import 'steamworks…'`.
4. **Buttons in player-facing UI are glyphs from `gamepad_fonts`, never strings.** Printing
   `leftshoulder` is wrong three ways at once. Developer/debug surfaces are the one exception.
   → [docs/agent/ui-and-i18n.md](docs/agent/ui-and-i18n.md)
5. **All user-facing text goes through `t()`.** Do **not** run `pnpm i18n:sync` as a matter of
   course — it is slow and its translate step calls a model. Run it only when the user asks.
   Adding a `t()` string and leaving the catalog for later is fine and expected.
6. **Public exported `.d.ts` signatures use `number`, never the ambient `int`/`uint`.**
7. **Never commit `dist/`.** It is gitignored in every sub-repo.
8. **Do not `git add`/`commit`/`push` unless asked.** The user reviews and commits.
9. **`pnpm sync-configs` overwrites each package's `tsconfig.base.json`, `.prettierrc.json` and
   `global.d.ts` wholesale.** Package-specific options go in that package's own `tsconfig.json`.
10. **Code in English, reply in 繁體中文.** Everything written _into_ the repo — code, comments,
    doc files, commit messages, test names — stays English. The chat reply that reports the work
    is written in Traditional Chinese.
11. **"記住 X" means write X into this file** (or the nearest `AGENTS.md` / `CLAUDE.md` for the
    area it concerns), not into a scratch note or an agent's private memory. It is a request to
    change the standing instructions, so it must survive into the repo where the next session
    reads it.
12. **"Cursor" never means the mouse pointer.** A **cursor** is one player's selection — the
    `domgameui` element they are currently on, or the container they are in when it holds no
    element. There is one per participant (`PRIMARY`, `seat-1`, …), and four people on a sofa have
    four of them. Say "mouse pointer" when you mean the mouse.
13. **No element is an island: everything selectable must be reachable with a gamepad alone.**
    The goal of this project is that the entire UI, text input aside, is playable on a pad. So any
    `DguElement` that can ever be selected must have a route to it from wherever a cursor already
    is — a container walk, an explicit `next-*`, or a screen that routes between sibling groups.
    Reachable _only_ by mouse is a bug, not a limitation, and it is the easiest kind to ship
    without noticing because the mouse hides it. Test every new control by putting the mouse down.
    → [games/AGENTS.md](games/AGENTS.md)
14. **Right-click is cancel, everywhere, by default.** Left-click presses what the pointer is on;
    right-click is the same "back" a pad and a keyboard already have, routed as an ordinary
    synthetic `cancel` tap (`UIMaster.rightClickCancels`), so it walks the chain a real press
    walks and every screen's cancel _stack_ keeps working with no mouse-specific code. Concretely:
    right-click on a CPU seat in character select removes it. An element with its own
    `DguElement.onContext` handler still wins.
15. **A mouse reaches any control directly, so a guard in the navigation is not a guard.** Holding
    the cursor somewhere (a colour grid until something is committed, `Btn.trap` on a ready seat)
    only constrains a pad and a keyboard. Every write path must re-check the same condition, or the
    mouse is a way round it — and it will be found by a player before it is found by a test.
    Rule 13's advice inverts here: also test every new control with the _keyboard_ down.
16. **Randomness in a simulation is derived, never streamed.** Every draw is a pure function of
    _(match seed, who is asking, which frame it is, what for)_ — see
    `games/multiplay-template/src/game/random.ts`. The seed is exchanged **once, in the initial
    state**, before frame 0 (the host authors it; `MatchSession`'s step 1 puts it on the
    wire). No generator state may live in a snapshot: a stream binds each number to how many draws
    came before it, so one machine asking a different number of times shifts every later number,
    which is a desync nothing can see. The frame number is `PongState.tick` — 0 at kick-off, +1 per
    simulated frame, and **not advanced while paused**.
17. **A frame loop is not `requestAnimationFrame` alone, and never key off `visibilitychange`.**
    The browser stops giving rAF to a window nobody is looking at for several different reasons —
    a hidden tab, an unfocused window, an occluded one — and a networked peer that stops running
    stops sending, which stalls every other machine. Two windows side by side are **both
    `visible`**, so a driver that switches on visibility fixes nothing and looks like it works.
    `games/multiplay-template/src/clock.ts` instead watches whether rAF is actually delivering and
    lets a worker timer take over when it is not; anything that drives a simulation must use it
    rather than calling rAF itself. **This cannot be judged in a window you are looking at** — one
    in front always gets rAF. Two windows side by side, or nothing was tested.
18. **Update [notes/PROGRESS.md](notes/PROGRESS.md) at the end of every task** (when `notes/`
    is checked out — it is the owner's private repo, gitignored here). What was finished, what was
    found broken, and what the next session should start on. Reference the detailed docs rather
    than repeating them ("did points 13–16 of xxx.md; next is yyy.md, then back to point 17").
19. **Choose `libs/` by reuse boundary, not by how generic a name sounds.** Code in `libs/` must
    be viable as an independent repository and useful to people building unrelated projects. It
    may depend on external packages or other `libs/`, but never on workspace-only `packages/`.
    Workspace-specific composition, shell bridges and private adapters belong in `packages/`.
20. **A file a game loads by path at runtime is not a module and does not live in `src/`.** Audio,
    level packs, a `characters/` folder whose sub-folders _are_ the roster — they go in that
    game's own **`games/<game>/assets/`** tree, beside `src/` rather than inside it, and are
    reached through `platform_env`'s `assets()` / `assetUrl()`. Put one under `src/` and the
    bundler renames it, may inline it as a data URI, and leaves no folder behind to ask about,
    which is exactly what "add a character by adding a folder" needs. **One tree per game**, never
    a shared one: a shared tree puts every game's audio in every other game's build, and answers
    "what is in `characters/`?" with somebody else's characters.
    → [docs/agent/assets.md](docs/agent/assets.md)
21. **A game does not exist until its asset index does.** `mountGame` is `async` in **every**
    game on this framework, and the first thing it does is `await loadAssets()` — so by the time
    anything is on screen, the whole `assets/` tree is known: every file, its size, its mtime.
    Not "in flight", not "usually there by the time the music starts". That is what makes every
    later query synchronous — `assets().files('characters')` while building a screen,
    `assets().get(path)` to decide whether a sound exists — and `assets()` **throws** rather than
    returning empty, because a game that has to ask "is the index in yet?" at each call site is a
    game where half the call sites forgot to. The same startup function is where a Steam build
    asks Steam its one question (DLC, achievements, workshop subscriptions, stats, cloud), so the
    two round trips overlap and both are logged before the first frame.
    → [docs/agent/assets.md](docs/agent/assets.md), `games/multiplay-template/src/startup.ts`

22. **Split documentation to reduce required context.** A small code change should require one
    narrow, self-contained leaf document plus its directly relevant source, not every historical
    plan. Routing documents point to the exact leaf; leaf documents state their own contracts and
    link outward only for genuinely separate concerns. Do not solve doc growth by making a new
    omnibus plan.

23. **One version of a thing across the workspace, and it is the newest one.** Whenever two
    packages would resolve different versions of the same dependency, the answer is always
    _latest_ — bump every one of them, never pin the odd one back to keep the peace. Shared dev
    tooling (`typescript`, `vite`, `vitest`, `@types/node`, `happy-dom`) is spelled `"latest"` in
    every package that declares it, and **a pin is a bug**: pnpm computes a peer set per spec
    string, so one narrowed spec splits that set for every sibling sharing it — and the failure
    surfaces in _those_ packages, not in the one that pinned. It reads as nonsense about
    `_clearScreenPending` in a `vite.config.ts` nobody edited. Note that `"latest"` is resolved
    once and then **frozen in the lockfile**: it does not drift forward on its own, `pnpm install`
    will not move it, and `pnpm up -r --latest <pkg>` is what does.
24. **No accommodation for old browsers, ever.** No `browserslist`, no `@vitejs/plugin-legacy`, no
    polyfill, no transpiling down. Target the newest — `ES2024` in the shared tsconfig today, and
    whatever supersedes it tomorrow. What ships is Steam (Electron: a Chromium you ship yourself)
    and a modern PWA; there is no old browser in the picture, and pretending otherwise costs bundle
    size and a class of bug nobody here can reproduce. The same goes for node and every runtime
    API: use the current one, never feature-detect a fallback for something every target has.
25. **Do not read a private game in `games/` unless the task names it.** `games/` holds the two
    public templates _and_ whole separate games — private games, each in its own folder,
    whatever appears there. Each is its own repository with its own history, conventions and in-progress
    breakage; reading one costs context and reporting on its state is noise in a task that was
    never about it. **Default to the templates** (`multiplay-template`, `ui-template`) and treat
    the rest of `games/` as out of scope until asked for by name. It follows that a private game's
    failing typecheck or test is **not** a result to report against unrelated work: filter it out
    (`--filter='!@<game>/*'`) and say which games the verification covered.
26. **A game with local multiplayer keeps it online: a machine is not a player.** (owner,
    2026-12-14) Every person at a machine's controllers plays — two machines with four keyboard
    clusters and four pads each are sixteen players, capped only by the game's own seat limit,
    never by "one per machine". Seats live in each machine's own member data; the match's owners
    list repeats a member once per seat (`seatOwners`). **Who is P1 is whoever pressed confirm
    first**, then P2, and so on — on the couch and online alike, across machines (the host
    records the order it sees seats appear in). The one exception is a **phone or tablet**
    (`isMobileDevice()`): it has no P2+, so it offers one seat that every controller on it drives,
    on the same screen as everyone else. Its Controls settings start with the keyboard and every
    gamepad after the first folded away. **Online, a player is shown as `<machine>-<player>`**:
    the machine's online name, a dash, then that player's seat name (rule 28) — "PCA-keyboard-1",
    "PCA-Peter", "PCB-gamepad-1". Pong: `net/seats.ts`; tanks: `net/online.ts` + `JoinScreen` +
    Settings › Controls.
27. **Rollback and UDP are two independent switches; the delay is automatic unless the host sets
    it.** (owner, 2026-12-14) A game's online room offers both to the host. Under any setting, every
    input row also travels the **reliable** channel (`MatchSession.sendReliable`): datagrams are
    the fast path, never the only one. A row that arrives reliably after a datagram was lost
    replaces the prediction, and rollback re-simulates from it. `MatchSession` turns the auto
    delay on by default (`autoTuning`); with prediction off, the auto delay covers the whole
    link by itself. → [libs/netkit/netplay/AGENTS.md](libs/netkit/netplay/AGENTS.md)
28. **A local player's name is the name of their active control profile.** A profile stores the
    player's keyboard or gamepad bindings and is selected, saved, loaded, or renamed at the top
    of that device's settings. Default names are `keyboard-1`, `keyboard-2`, `gamepad-1`, etc.
    Show the gamepad model alongside its profile (e.g. `John-8BitDo`). Keyboard seats in use must
    have distinct profiles. Gamepads can share one. P1, P2, and so on still reflect match join
    order. Tank is the reference implementation. → [UI and i18n](docs/agent/ui-and-i18n.md)
29. **Every doc written for the owner is Traditional Chinese HTML that an ADHD reader finishes.**
    (owner, 2026-12-16) Assume the reader leaves the moment it gets dull. Conclusion first, cut
    hard, one screen per section, and give every section its own hook: something to click, a
    picture, a progress bar, a question before its answer. A hook must carry the content, never
    decorate it. Agent-facing docs (`AGENTS.md`, `docs/agent/`, package READMEs,
    `notes/PROGRESS.md`) stay short English Markdown.
30. **One npm package for game makers: `@hocti/domgame`.** (owner, 2026-12-16) Everything a game needs
    that is not already a library on npm goes out inside that one package, never as a new package
    of its own. The libraries in `libs/` stay as they are, and so does developing a game under
    `games/`: `@hocti/domgame` is an additional way in, not a migration. `domgame create` starts by
    asking which versions to make (Web / PWA, Desktop / Steam), and more than one may be chosen.
    **Publish to npm only for a big update or a bug fix** (owner, 2026-12-16), this package and the
    libraries alike: a small change is committed and pushed, and waits for the next release.
    → [docs/agent/domgame-package.md](docs/agent/domgame-package.md)
31. **No "ready" where a player has nothing to choose.** (owner, 2026-12-18) In a game with no
    per-player setup before a match (no character, no colour, no loadout), a player who sat down is
    ready: one press joins, and Start may begin as soon as somebody has. Confirm-then-ready is only
    for a selection screen, where "ready" means "I have finished choosing". Any button that means
    join on that device joins: the game's own (fire) and the pad's confirm alike. In Tank versus, a player
    joins, chooses a colour, and confirms. Hosts may start immediately during the countdown, and
    any seated player may cancel it by becoming unready. Tanks:
    `screens/JoinScreen.ts`, `joinRoster.ts`.
32. **The match rules open over the join screen, never a screen before it.** (owner, 2026-12-18)
    Whoever may change them (anyone on the couch, an online room's host) opens them as an overlay at
    any moment, so nobody is sent back a screen to change the map. Online, the rules are two tabs:
    the game, and the connection. A pad's Start offers Start, Close and Cancel there. How many CPUs
    play is set on the join screen's corners, not in the rules. Tanks: `screens/MatchRulesPanel.ts`.

33. **Every online mode needs room notification sounds.** Play distinct join and leave sounds for
    other members through a background-capable audio path, independent of game audio suspension and
    the render loop. The player list lets each member send another member an attention sound and
    hold to speak privately to that member. Private speech replaces the current outgoing audience
    until release. Offer Everyone / Team only during a match where the local player has remote
    human teammates and human opponents, and reset it when returning to the lobby. Keep team
    traffic off machines shared with an opponent. Use the shared `roompanel` ports.

34. **Bucket-based asset management is fundamental to every Domgame game.** Apply it by
    default, even when the owner does not mention assets. After `await loadAssets()`, create
    one manager via `platform_env.createAssetManager`. Compose reusable, nested asset groups
    from files, folders and other groups. Give independent lifetimes (UI, story, stage, each
    streamed world region) their own buckets. Pass the complete next requirements to `swap`.
    Use `swapDeferred` for overlap and `flush` after the outgoing scene stops using its assets.
    Keep a stage through its shop and clear its bucket on exit. Await required assets before
    play and network readiness. Shared assets survive until their last owner leaves, permanent
    assets for the session. Design for large worlds: bound concurrent work and keep a region
    change local to its requirements. See [runtime assets](docs/agent/assets.md).

35. **Every session that changes a versioned package increments its patch version once.**
    Update the affected `package.json` manifests by `0.0.1` before committing. For packages
    already published to npm, compare the installable payload with the latest published
    release and include every package that has changed without a version bump. Keep local
    versions ahead of published versions and skip any version already present on npm.
    A version bump prepares the next release. Follow rule 30 for npm publication.

36. **Default to the primary system language on first launch in every Domgame game.**
    Preserve a language the player chose. Hong Kong, Macau, Taiwan, and Traditional Chinese
    use 正體中文. Mainland China, Singapore, and Simplified Chinese use 简体中文.
    Japanese and Korean use 日本語 and 한국어. Every other language defaults to English.
    Use the shared `i18n` resolver and obtain Electron's OS language through `platform_env`.

37. **Keep modal actions outside scroll views in every DomgameUI project.** Put Back, Close,
    Cancel, Confirm, Save and equivalent final actions in a non-scrolling footer. Give the body
    its own bounded scroll container, keep the footer visible on phones at either scroll extreme,
    and make it reachable by gamepad from the body.
    → [UI and i18n](docs/agent/ui-and-i18n.md)

38. **Use the npm package `ani-lib` for UI animation by default** unless the owner specifies otherwise.
    Prefer DomgameUI’s `makeAnimScreen` and `makeAnimPanel` for screen and panel transitions.

---

## Commands

`node`, `npm` and `pnpm` come from **nvm**, which `~/.bashrc` loads. A non-interactive shell does not have
them on its `PATH`: run `source ~/.bashrc` first in the same command. "command not found" means
that, not that node is missing.

```bash
pnpm install                              # from root; links every workspace package
pnpm --filter shell-web dev               # https://localhost:5173 (default game)
pnpm shell -F shell-web -Game ui-template  # a different game
pnpm build | pnpm test | pnpm typecheck    # turbo, whole workspace
pnpm i18n:sync                             # after changing any t() string
pnpm sync-configs                          # after changing packages/configs/
```

Dev servers use self-signed HTTPS (the Gamepad API requires it) — accept the warning once per
port. Library demos: gamepad_standardizer 5174, controlwrap 5175, domgameui 5176,
domvirtualpad 5177.

---

## Git, in one paragraph

Several independent repos. Those born inside the **domgame** family carry its name; the three older
standalone libraries (controlwrap, gamepad_standardizer, Webdirlist) keep theirs. Root is [Hocti/domgame](https://github.com/Hocti/domgame). Gitlinks in its index:
`libs/domgameui` (domgameui), `libs/domgameui-kit` (domgameui-kit: roompanel + connectpanel + domvirtualpad),
`libs/controlwrap` (controlwrap), `libs/gamepad_standardizer`
(gamepad_standardizer), `libs/gamepad_fonts` (domgameui-gamepad-fonts), `libs/netkit`
(domgame-netkit, every netcode package one level down), `libs/webdirlist` (Webdirlist), `libs/domgame-assets` (domgame-assets). Not recorded by root at all, each gitignored: every game
in `games/<name>/` that has its own repo, `experiments/` (private, unfinished work) and `notes/`
(private: PROGRESS, plans, status reports). `games/` is **private by default**: the root
`.gitignore` ignores `/games/*` and whitelists the public templates by name, so a new game leaks
nothing even if nobody remembers to add a rule; `pnpm check:public` fails if any tracked file,
the lockfile included, names one.
**Commit inside each sub-repo first, then in root to move its gitlink** (a private game has no
such second step — nothing in root points at it).
→ [docs/agent/git.md](docs/agent/git.md)
