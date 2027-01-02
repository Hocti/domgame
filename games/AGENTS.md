# Games (`games/`)

- **`multiplay-template`** ★ — the multiplayer template and the **main fork target**. A complete,
  fork-able skeleton for online + local multiplayer: Steam networking, rollback netcode and local
  4-player wired end-to-end. The demo content (Pong) is deliberately trivial; the point is that
  UI, input, settings, netcode and platform plumbing are already correct, so forking means
  swapping `src/game/**` and its screens and keeping everything else.
  **This is the actively developed game.** → [../docs/template-guide.md](../docs/template-guide.md)
- **`ui-template`** — a single-player UI/theming demo. **Parked**, not under active development;
  it will be rebuilt on the multiplayer template's internals once those are stable, rather than
  maintained as a drifting copy.
- **`tanks`** — the second example game, public at github.com/Hocti/domgame-example-tank: `games/tanks/` is its
  own git repo (gitignored here, not a gitlink), holds no package.json, and its packages sit one
  level deeper (`game/`, `test_repo/`). → [tanks/AGENTS.md](tanks/AGENTS.md)

`games/` is **private by default**. The root `.gitignore` ignores `/games/*` and whitelists the
two public templates by name, so a game folder you create is invisible to the public repo without
anyone having to remember a rule. → [../docs/agent/git.md](../docs/agent/git.md)

**And private by default to _read_, too** (root AGENTS.md 25). Unless a task names one, work on
the templates and leave every other game folder unopened: they are
separate repos, mid-flight, with their own conventions, and their state is not evidence about
anything you are doing elsewhere. A private game's red typecheck is not a regression in your task —
exclude it (`--filter='!@<game>/*'`) and say what the verification actually covered.

## The contract

Every game exports `async mountGame(container): Promise<void>`, sets `"game": true` in its
package.json, and owns all its own logic and UI. It depends on `libs/` + `packages/`; nothing
depends on it.

- **`mountGame` is async, and nothing is on screen before the asset index is complete.**
  `await loadAssets()` first, every time, even in a game that loads no asset today — the
  guarantee belongs to the framework, not to the game. After it, `assets()` is synchronous
  everywhere and `assets().get(path)` is how you know a file shipped. Root AGENTS.md #21 →
  [docs/agent/assets.md](../docs/agent/assets.md).
- **Read the environment only through `platform_env`.** Never `window.__SHELL__`, never
  `import 'electron'`, never the Steam SDK directly.
- **Own your settings key.** `<id>:settings:v1` — one JSON blob in localStorage per game, shape
  defined by the game, engine provided by `settings_store`. In multiplay-template every
  identity-derived string (storage keys, room-directory id, Steam lobby tag, cloud save file) comes
  from `src/identity.ts`; a fork edits that file and package.json's `"game"` object, nothing else.
- **Own your string catalog.** `<game>/locales/all.csv` → `src/generated/resources.ts`. One
  game's strings never reach another's bundle.
- **Own your environment.** `<game>/.env` (and `<game-repo>/.env` beside it) holds this game's
  `STEAM_APP_ID` and anything like it; `<game-repo>/electron-builder.json` holds its installer
  identity. `pnpm shell` merges them into the process it spawns — the shells carry no game's ids.
  Gitignored; the `.env.example` next to it is the tracked one. → `@mono/configs/gameEnv`
- **Own your assets.** `<game>/assets/` — beside `src/`, never inside it — is this game's runtime
  asset tree: files loaded by path, indexed at startup. One tree per game; there is no shared one.
  → [docs/agent/assets.md](../docs/agent/assets.md)
- **A game may also ship a `public/` folder** for files it wants served verbatim with no index
  (streamed bgm, atlases); `@mono/configs/gamePublic` serves and copies it.

## Default for new games

Create new games in `games/<name>/` alongside the existing games, with their own Git
repository. Mount them through the Domgame shells. Use DomgameUI and ControlWrap for all
menu navigation, including gamepad-only access to settings and pause. Follow the templates'
settings mechanism for volume, fullscreen, language and controls. Web builds use the
shared shell's PWA installation and offline support. A mobile-first game may fill a
portrait viewport without inheriting the templates' fixed aspect ratios.

## Before touching UI

Buttons are **glyphs**, never strings. Text goes through `t()`. Run `pnpm i18n:sync` only when asked. Settings
are read/written through the `settings` singleton, not localStorage.
→ [../docs/agent/ui-and-i18n.md](../docs/agent/ui-and-i18n.md)

## Cursors, and the rule that no element is an island

A **cursor** is a player's selection — the `domgameui` element they are on, or the container they
are in when it holds none. Never the mouse pointer. There is one cursor per participant, so a
couch match has up to four of them at once and "the cursor" is only ever a shorthand for `PRIMARY`.

**Every selectable element must be reachable using nothing but a gamepad.** That is the point of
the project: apart from typing text, the whole UI is meant to be playable on a pad. A control that
only a mouse can get to is a bug — and the easiest bug to ship, because the person testing it has
a mouse. So:

- Adding a control means adding a _route_ to it. `DguParent` only walks between siblings **inside
  one container**, so a control in a different container is unreachable unless something says how
  to get there: `next-up`/`next-down`/… on the elements, or a screen-level handler that moves the
  cursor between named sibling groups (`OnlineCharSelectScreen.moveBetweenGroups` /
  `switchColumn`, `RoomListScreen`). A single-row `app-grid` has _no_ up/down of its own at all.
- **A whole panel is a cursor stop, not a pile of loose controls.** Wrap it in a container
  (`app-list`, `app-partition`), or `getUIChildren` flattens its contents into the row above and
  the cursor walks past them one at a time instead of entering the panel as a unit. Character
  select's CPU columns were exactly this bug.
- If a thing can be _done_, there must be an element to do it on. Global hotkeys that act on
  nothing visible (the old LB/RB "add CPU") are not a control; they are a secret.
- Check it with the mouse unplugged, and check it for **every** participant on the couch, not just
  `PRIMARY` — an `app-partition` deliberately refuses cursors that do not own it.
- And let the machine check it too: `auditReachability(screen, { participant })` from domgameui
  presses real navigation through UIMaster and lists every island. Add each new screen (and each
  state that opens new controls) to `multiplay-template/test/padReachability.test.ts`.
- **A cursor has to land somewhere it can act from.** When what it was standing in stops being
  that player's — they stand up from a seat, a column is removed — put the cursor on the control
  that undoes it (`OnlineCharSelectScreen.leaveSeat` → the open slot's [Join]). Left where it was,
  nothing is selectable from there and no key does anything; the mouse still works, so it ships.
- **A key with its own meaning on a screen is not also cancel there.** `NO()` is cancel _or_
  escape. A screen that gives start/escape a gesture of its own (the match rules on character and
  venue select) reads `CANCEL()` instead, or the press that opens the rules also takes back the
  player's last choice — or, on the venue screen, puts a guest out of the room.
- **Reachable is not the same as readable.** Anything that scrolls goes in an `app-scroll`, and
  then the right stick scrolls it without moving the cursor (domgameui does this for every
  `DguScrollContainer`; `app-scroll` fades its bottom edge and shows a right-stick glyph while
  there is more below). Content clipped inside a plain `overflow:auto` div is reachable by wheel
  and scrollbar only — i.e. by mouse only, which is rule 13 again wearing a different hat.

## Tuning numbers

Everything in `src/game/` that exists to be _felt_ rather than to be correct is marked
`// **tuning**`. `grep -rn '\*\*tuning\*\*' src/` is the list: paddle length, how fast the centre
strip closes the field, the hitstop formula, the dash payoff, the character table, the CPU levels.
See `src/game/constants.ts`'s header for what the marker promises and what it deliberately is not
on (`FIELD`, `DT`, `len2d` are determinism contracts, not dials).

## One selection UI, offline and online

Character select and venue select exist **once**, in `src/screens/OnlineCharSelectScreen.ts` and
`StageSelectScreen.ts`, and read everything through `NetSource` (`src/net/viewModel.ts`). Single
player and couch multiplayer are not copies of them — both are `LocalSource`
(`src/net/localSource.ts`), the same interface with a delivery time of zero. Every entry point
(Single Play, Start Game, an online room) opens a room and hands it to the same two screens.

- **Test the selection UI with no server running**: main menu → Single Play. If it misbehaves
  there it is the screen's own fault — there is no latency or packet loss to blame. Online can
  only be worse.
- **Never branch a screen on "am I online".** Branch on `SourceCaps` — `topology: 'local'` means
  no server to return to and no remote inputs to wait for; `listRooms: false` means no directory.
- Room-data and member-data key names are the contract between the screens and
  `src/net/matchSetup.ts`, which turns them into a `MatchConfig`. Both sides live in those files.
- **A seat is not a member.** One machine is one member; the people at it are its **seats**, which
  live in that machine's own member data under one key and are read through `src/net/seats.ts`.
  So three players on one PC and one on another is four seats in a room with two members — the
  couch and online are the same shape, and neither `NetSource` nor any adapter needed a word for
  "my other self". Rules that follow from it, and that a change here must keep:
    - **Only this machine writes this machine's seats** — `setSelfData`, which the server already
      restricts to the caller's own row. Nothing else is allowed to be the enforcement.
    - **The list is read-modify-written as a whole**, so it is held locally in `mySeats` and written
      through; two seats editing inside one round trip would otherwise lose each other's change.
    - **Seats decide input routing, and nothing else.** One local seat is domgameui's ordinary
      single-cursor path; two or more are two or more participants, each in its own `app-partition`.
      The grid, the CPU roster, the countdown and every replicated key stay one implementation.
    - A `pad` is an index into **its own machine's** controllers. Never read a remote seat's.

## Where UI is allowed to live

**UI is DOM (`domgameui`) by default.** A thing may be drawn inside the canvas (pixi) only if it
satisfies **all three**:

1. **It is pinned to a game object** — it has to follow a position in the world.
2. **It is display-only** — no hit test, no hover, no callback; a cursor can never reach it.
3. **It cannot affect the simulation** — it reads `fullState` and writes nothing.

Fail any one and it is DOM. The scoreboard is DOM (it is world _information_, but it follows no
object); the pause menu, character select and every panel are DOM. `PaddleTag` — a name and a
recovery bar over a paddle — is the case that passes, and `test/paddleTag.test.ts` holds it there.

The line exists in both directions. In-canvas is right for a pinned label because it shares the
paddle's container and coordinate system: zero conversion, zero layout, and it cannot lag a frame
behind the thing it labels the way a DOM node repositioned per frame does. And **menus must never
migrate into pixi**: multi-cursor, partitions, gamepad navigation, i18n and touch all live in
`domgameui`, and rebuilding them on the canvas means writing `domgameui` a second time.

## Netplay

`multiplay-template` is where rollback netcode lands. Read
[../libs/netkit/netplay/AGENTS.md](../libs/netkit/netplay/AGENTS.md) before changing `src/game/**`.

**The match layer is a library: `libs/netkit/netplay` (`@domgame-netkit/netplay`).** A game imports it, never
copies it. `MatchSession` (handshake, input packet, pulse, pause/resync, checkpoints, migration),
`RollbackDriver` and `MatchRunner` (the frame loop: local vs lockstep vs rollback advance, stalls,
step mode, history, recovery) are generic over a `MatchGame`; Pong's is `src/game/matchGame.ts`,
and screens hold the concrete `PongMatchSession`. `src/screens/GameScreen.ts` is Pong's
presentation only — it samples input when the runner asks and presents the confirmed frames it is
handed. The F9 panel and the `[netdiag]` log see the match through a `MatchObserver`
(`src/net/matchObserver.ts`, which also holds `activeMatchSession()` for the room panel); the
library holds no global state and knows no template file. (`matchSetup.ts`, which turns room data
into a `MatchConfig`, is the one file in `src/net/` that is the game's by nature.) Protocol tests
live in `libs/netkit/netplay/test/`, against neutral games; Pong end-to-end tests stay here.

**Test netcode in the lab before two windows.** `test/matchLab.test.ts` plays whole Pong matches
on virtual time over a simulated lossy link and checks sync, truth and presentation on every frame
([libs/netkit/netplay/docs/LAB.md](../libs/netkit/netplay/docs/LAB.md)); a change to `src/game/**` or to how a
screen drives the runner is not done until it passes there.

Four rules the simulation already keeps, and that a change to `src/game/**` must not break:

- **State is JSON, exactly.** Finite numbers, strings, booleans, `null`, arrays, plain objects. A
  checkpoint crosses the wire as JSON, where `Infinity` and `NaN` are `null` and `undefined`
  vanishes — the guest then hashes a different state and refuses every pause sync and resync. The
  host now refuses to publish such a state and says which frame, but the fix is in the state.

- **The frame number is `PongState.tick`** — 0 at kick-off, `+1` in exactly one place, and frozen
  while the match is paused. It is not a diagnostic: draws are derived from it and peers name it to
  each other.
- **No randomness is stored.** `src/game/random.ts`'s `frameDraw(seed, frame, objectId, salt)` is
  the only way to draw a number; `Math.random()` and any generator kept between frames are both
  desyncs waiting to happen. The seed travels in the initial state and nowhere else.
- **Pausing is a protocol, not a boolean** — `MatchSession` in `libs/netkit/netplay`. Anyone may stop the
  match, everyone stops at once, the host publishes one frame plus its whole state, and resume is
  refused until every machine has confirmed it is holding that frame.

### Hosting your own game

"Host a game" runs the lobby server in this machine's own Electron main process, carrying exactly
one room, and the address is either read out by hand or listed on a **room directory**
(`libs/netkit/netdir`). Three routes now lead into a room — the room list, an address, and a directory
listing — and they share one join path (`src/screens/joinRoom.ts`), which is where the password
prompt lives.

The one thing to know before editing anything near it: `net/dirSource.ts`'s `joinRoom()`
**changes which server the app is connected to**. Everything else, and why:
→ [multiplay-template/docs/self-hosting.md](multiplay-template/docs/self-hosting.md)

### The room panel

Who is here, their ping and voice level, the host's kick / hand-over / voice switch, the delay and
rollback dials, and voice chat — one panel, live from the moment you are in a room until you leave
it, over the lobby screens and over a running match alike.

The panel itself is **`libs/domgameui-kit/roompanel`**, which knows nothing about this game: it is handed a
`RoomPort` and a `VoiceTransport` by `src/net/roomPanel.ts`, and that adapter is the only file here
that may grow when the panel does. Do not reach into the library from a screen, and do not teach
the library what a `NetSource` is.

- **`info` opens it — tapped.** Back on a pad, CapsLock or `` ` `` on a keyboard (controlwrap's
  `KEYBOARD_HARDCODE_UI_BUTTON_STRUCT`, live in both UI modes so it works mid-match).
- **`info` held toggles your microphone**, without opening anything. The gesture is read from the
  raw system channel in the frame loop, _not_ from `captureInput` — a UI tap fires on key-down, so
  a tap-driven reading would flash the panel open at the start of every hold.
- **Tab taps toggle it, and holds show it until release**, except on a screen of tabs (`tabOpensPanel`). So Tab is a reserved key
  (`initInput`'s `reservedKeys`): no player's mapping may use it, and no game ships one that does.
- **Leaving a room always asks there** (`askToLeaveRoom`): a host with company chooses a successor or
  closes the room. No screen calls `leaveRoom()` itself.
- **F8 still opens it in a dev build** (`devFlow.ts`), and is only muscle memory from when this was
  a mouse-only debug overlay.
- **A kick is a ban for the life of the room.** Where the transport can hold it (`caps.bans` —
  netlobby's own server, so every self-hosted and relayed room), `LobbySource` kicks with
  `{ ban: true }` and the _server_ refuses that player's later joins, keyed on the identity token
  `transport.ts` keeps in `settings.online.clientKey`. On a transport that can kick but not ban,
  `LobbySource` keeps the ids in room data — so the list survives host migration — and re-kicks on
  sight, which is sound only where an id is a person (a steamId is; Steam has no kick at all today). `INetLobby` still has no ban _list_ — nothing reads, edits or
  lifts one — only a flag on `kick`. It grew that flag because on WebSocket the id in room data is
  a connection, not a person, and only the server sees a join before it is admitted.
- **The room password is the server's, where it can be** (`caps.passwords`): it goes to
  `createRoom` and nowhere else, joiners see `RoomBrief.locked`, and a wrong one comes back as
  `wrongPassword` for `screens/joinRoom.ts` to re-ask. Only on Steam does it still sit in room data
  and get compared in the joining client.
  → [multiplay-template/docs/self-hosting.md](multiplay-template/docs/self-hosting.md#passwords-and-bans-held-by-the-server)
