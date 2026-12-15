# games/multiplay-template — the multiplayer game template (Pong), and your fork target

This folder **is** the game. It exports one function:

```ts
import { mountGame } from 'game';
mountGame(document.getElementById('app') as HTMLDivElement);
```

Every shell (`shell-web`, `shell-steam`) does exactly that — a shell resolves the
bare `game` specifier to whichever package `GAME=` names (`"game": true` in package.json is what
marks a package as mountable). Forking this repo into your own game means editing **only this
folder** — see the full walkthrough in [docs/template-guide.md](../../docs/template-guide.md).

## Layout

```
src/
  index.ts        mountGame() — entry point
  identity.ts     who the game is: id (storage keys), title, room-directory id, Steam lobby tag
  app.ts          nav router + boot (screen navigation)
  input.ts        input setup (controlwrap init + profile persistence)
  video.ts        display size % + aspect + fullscreen + (native shells) screen choice & frame cap
  game/           ★ Pong-specific: PongMatch (pure logic + tests), types, render (pixi), inputAdapter
  screens/        Title · MainMenu · SettingsPanel (+Keyboard/Gamepad/Profile panels) · Rule · Lobby · Game · Pause · Result
  components/     copy-to-own domgameui subclasses (buttons/lists/tabs/sliders) — edit directly
                  MenuList.ts builds a list from an array (MainMenu's rows) + slides a highlight
                  VirtualPad.ts is only the game's `PadLayout` (Pong's today); the element is domvirtualpad's
  store/          settings.ts — this game's settings shape + store (engine: settings_store pkg)
  audio/          AudioBus (howler) + gen-audio script
  startup.ts      the one async step of a launch: the asset index + (on Steam) the Steam
                  snapshot, in parallel — mountGame awaits it before anything is on screen
```

## Who drives the menus

Everything except the lobby and the match is used by **one** person, whoever picked up a
controller — so `nav` puts controlwrap in `UIInputMode.single` there (and the pause menu does the
same, see `GameScreen.setPaused`). Every connected pad drives the cursor in that mode, and the
keyboard's fixed menu keys — `↑↓←→` `Enter` `Backspace` `Tab` `Esc` — are live whatever the four
seats have mapped for themselves. The lobby and the match switch to `UIInputMode.multi`, where
each seat is read from `ips.player` on its own keys and none of them can move a shared cursor.

`preserveNavKeys: false` in [`input.ts`](src/input.ts) is a separate thing: it frees the arrows
and Enter so keyboard 3 can *play* with them. It no longer costs the menus their arrow keys.

## Settings: Controls

The Controls tab asks **which kind** of device you mean (Keyboard / Gamepad) and opens the mapping
rows in a sub-modal (stacked with `UIMaster.showPanel`), because the two questions are not the
same one — a keyboard is seats sharing one board, a pad is one of several devices:

- **[`KeyboardPanel.ts`](src/screens/KeyboardPanel.ts)** — every seat at once, as a grid: actions
  down the left, one column per seat, each column headed by its name and the profile it is
  wearing. **Players on one keyboard** (1–4, default 1) sits on top, since it is what decides how
  many columns there are; it calls `setKeyboardPlayers()` → `ControlWrap.setPlayerCountFromKeyboard()`
  live, and above 1 it warns about key ghosting on a non-gaming keyboard. Underneath is a picture
  of a whole keyboard ([`keyboardMap.ts`](src/screens/keyboardMap.ts)) with every taken key
  coloured in — blue for spoken for, **red for taken twice**, which controlwrap allows and the
  game cannot. Keys no mapping may use (Escape, F1–F12) are not drawn.
- **[`GamepadPanel.ts`](src/screens/GamepadPanel.ts)** — the connected pads by name, numbered 1..4
  (the panel's own numbers; the mixed index 100..103 is plumbing). You pick one by **pressing
  confirm on the pad you mean**: three identical pads make three identical rows, and the press is
  the only thing that says *this* one. Start closes the panel and cancel steps back, so a player
  holding nothing but a controller is never trapped. The row is locked while no pad is connected,
  and the on-screen pad is in neither list — it has no buttons to rebind, only a layout (below).

Every row is named in words ([`actionLabels.ts`](src/screens/actionLabels.ts)) rather than by the
internal button id. There are two play buttons — `boost` (speed up) and `brake` (speed down),
`PLAY_BUTTONS` in [`input.ts`](src/input.ts) — and they are also the game's confirm / cancel
(`ui_pair`), so remapping them moves the menu keys with them.

**Profiles** are the player's own, named layouts, one modal down again
([`ProfilePanel.ts`](src/screens/ProfilePanel.ts), opened by the _Profiles_ button under _Reset_ —
per pad, per seat on the keyboard grid). _Save slot_ lists the ones they have saved for this
device plus **New profile…**, which asks for a name (`components/TextPrompt.ts` — a focused text
field that keeps its keystrokes out of controlwrap while it is up, or typing would play the menu).
Save writes the slot, Delete removes it; factory profiles are neither, so they are offered under
_Load profile_ only.

Each keyboard seat has its own cluster — `KEYBOARD_CLUSTERS` in [`input.ts`](src/input.ts), up =
`W` / `I` / `↑` / `Numpad8` — and the same four are registered as **factory profiles**
("Keyboard 1".."Keyboard 4"), which can be loaded onto any seat but never deleted. The profile
memory is keyed per seat for keyboards, because controlwrap reports one device string for all of
them.

On a phone or tablet (`isMobileDevice()`, not merely "has a touchscreen") the keyboard side is
dropped entirely — until a keyboard is actually used. One press is proof enough (`keyboardEverUsed()`
in [`input.ts`](src/input.ts)) and the row is back for the rest of the run; a bluetooth keyboard
paired with a tablet is a real keyboard. In its place are the **Virtual gamepad** rows, which
include **Edit pad layout** →
[`screens/VirtualPadEditor.ts`](src/screens/VirtualPadEditor.ts): a full-screen view of the real
pad, where a widget is tapped to select, dragged to move and pinched to resize (50%–150%). Buttons
may crowd each other by at most `MAX_OVERLAP` (25% of the smaller one's area, `overlapFraction()` in
[`components/VirtualPad.ts`](src/components/VirtualPad.ts)) and never stack. The top-left bar holds
two **hold-to-activate** buttons (domgameui's `DguHoldButton` → `components/HoldBtn.ts`) for back and
reset — a mis-tap there would throw the arrangement away — plus a _Try it_ toggle that makes the pad
live so the layout can be tested. Edits are written to `settings.virtualPad.layout` as they happen
(a list, not a map: the settings store deep-merges, so only an array can be cleared).

The tab bar's own switch keys name the real binding and follow the device last used: `Tab` (which
loops, hence the same cap on both sides) for a keyboard, the LB/RB glyphs for a pad — controlwrap
pairs `prevTab`/`nextTab` to the shoulder buttons. `input.ts` exports `lastDeviceKind()` /
`onDeviceKindChange()` for anything else that wants to dress itself the same way.

## Hints (two kinds)

The foreground HUD (`components/Hud.ts`) carries both:

- **control hints** (`components/ControlHintBar.ts`) — the bottom legend, "which button does what
  right here". Nothing sets it: the bar walks out from whatever the cursor is on and asks each
  level for its `getHints()`, so a toggle says "Toggle" where a button says "Confirm" and a slider
  hides the Confirm that would do nothing on it. It names the keys of the **one** device in use —
  a keyboard player never sees a pad's buttons — and every key token is also a mouse button, so
  clicking one sends that input. A touch player gets no legend at all.
- **help hints** (`components/HelpHintBar.ts`) — the line above it, "what the selected control
  does". It follows the cursor by itself; the text lives on the controls as `help=` / `lockhelp=`.

How to write the text for either (and the i18n rules): **[domgameui docs/hints.md](../../libs/domgameui/docs/hints.md)** — English + 繁體中文.

## Match rules and the lobby

`RuleScreen` writes a `MatchRules` (`game/types.ts`) and the lobby turns it into a `MatchConfig` by
adding the players. Four of the rules are **levels**, not physical values — `PongMatch` owns the
tables that turn a level into field units, so the UI never mentions pixels per second:

| Rule                                    | Levels          | Default |
| --------------------------------------- | --------------- | ------- |
| Ball speed                              | 1–5             | 3       |
| Paddle speed                            | 1–5             | 2       |
| Paddle length                           | 1–5             | 2       |
| Ball acceleration (gain per paddle hit) | 0–5, `0` = none | 0       |

The lobby can fill either side with **CPU team-mates**: confirm on an empty seat adds one, cancel
on a CPU seat removes it. There are no global add/remove hotkeys any more — LB/RB now walk the
cursor between the seat columns, which is what makes the CPU and empty ones reachable from a pad
at all. (A hotkey that acts on nothing visible is not a control, it is a secret; see
`games/AGENTS.md`.) CPUs share the human seat budget (4 in total, 3 per side) and are always
ready.

A match still needs at least one human, so an all-CPU roster never starts the countdown.

## Online (Simulated Steam)

`src/net/` is the lobby seam — `NetSource` (`viewModel.ts`) is all any screen is allowed to
know about the network. Two implementations sit behind it today: `FakeNetSource` (seeded,
deliberately hostile canned data, used only by this game's own automated UI tests) and
`LobbySource` (a real adapter over `libs/netkit/netlobby`'s `WsLobby`, wired up as the "Simulated Steam"
transport). For how to actually run the dev server and try two-tab online play yourself:
**[docs/online-testing.md](docs/online-testing.md)** (English) / **[docs/online-testing.zh-TW.md](docs/online-testing.zh-TW.md)** (繁體中文).

## Replacing Pong with your own game (the whole point)

The Pong-specific part is deliberately isolated so you can rip it out:

**Pong-specific (replace these):**

- `src/game/**` — `PongMatch` (pure step/serve logic + tests), `types.ts`, `render.ts` (pixi draw),
  `inputAdapter.ts` (InputGroup → your per-player input).
- game-flow screens: `screens/RuleScreen`, `LobbyScreen`, `GameScreen`, `PausePanel`, `ResultScreen`.
- the `MatchConfig`/`RulesSetup` shapes in `app.ts` nav + `MainMenu`'s Quick-Match config.

**Reusable template infra (keep):** `input.ts`, `store/`, `audio/`, `components/`, `video.ts`,
`screens/TitleScreen` + `MainMenu` + `SettingsPanel` + the `Keyboard`/`Gamepad`/`Profile` panels,
`app.ts` (the `nav` router),
`index.ts` (`mountGame`).

**Steps:** (0) edit `src/identity.ts` and package.json's `"game"` object — the game's id, name,
room-directory id and Steam lobby tag live there and nowhere else. (1) write your own logic under `src/game/` (keep it pure + tested, like `PongMatch`).
(2) Replace the game-flow screens; each is a `DguScreen`/`DguPanel` that reads input via
`captureAllInput` and draws with pixi or DOM. (3) Point `nav.toGame`/`toResult` at your config/result
types. (4) Adjust `input.ts`'s `requirement`/default mappings to your control scheme. The menu,
settings, audio, components, persistence, virtual pad and multi-shell packaging all keep working.

The Pong logic never imports UI, audio, or the shells — it's plain functions over a `MatchState`, so
it's unit-testable on its own (`pnpm --filter game test`).

## Multi-shell

The same `mountGame` runs under both shells with no changes:

| Shell     | Command                                                | Notes                                                                    |
| --------- | ------------------------------------------------------ | ------------------------------------------------------------------------ |
| Web / PWA | `pnpm --filter shell-web dev` / `build`                | `window.__SHELL__ = 'web'`                                               |
| Desktop / Steam | `pnpm --filter shell-steam dev` / `build` + `start` | `__SHELL__ = 'steam'`, plus `__STEAM__`; graceful fallback without Steam |

**This folder must stay shell-agnostic:** never import `electron`/the Steam SDK, never read
`window.__SHELL__`. Read the environment through [`platform_env`](../../packages/platform_env/)
(`detectTarget`, `isTouchDevice`, `isSteam`, `steamInfo`). `TitleScreen.ts` shows the pattern —
it displays the Steam player name via `steamInfo()`, staying unaware that a Steam SDK exists.

## Touch play

The on-screen pad is [domvirtualpad](../../libs/domgameui-kit/domvirtualpad/); this app supplies only its
layout ([`components/VirtualPad.ts`](src/components/VirtualPad.ts)): an up/down-only wheel, a
**speed up** / **speed down** pair (they pair to confirm/cancel → the post-hit boost/brake
window) and a ☰ for pause.

A player is a touch player only if they **started the game with a tap** on the title screen —
that claims `ControllerId.VIRTUAL` as the main controller (`useVirtualPadPlayer()` in
[`input.ts`](src/input.ts)). Merely running on touch-capable hardware does not count. Because
the pad is drawn during gameplay only, a touch player is offered Single Play (1 vs CPU) alone;
the multiplayer lobby is joined with raw controller input and would strand them.
