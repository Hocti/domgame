# UI, input glyphs, settings, i18n

### Settings / persistence

Player config is one JSON blob in `localStorage` per game, driven by the `settings_store`
package, under `<id>:settings:v1` — multiplay-template builds its keys from `GAME_ID` in
`src/identity.ts` (`storageKey('settings:v1')`; the template's id is `pong`), ui-template uses
`game2:settings:v1`. Every game must pick its own id. The **shape** stays with the game
(`games/multiplay-template/src/store/settings.ts`, `games/ui-template/src/settings.ts`) and exports a
`settings` singleton — read `settings.get().audio.bgm`, write `settings.set({ audio: { bgm } })`
(partial, deep-merged), react with `settings.watch(s => s.audio.bgm, cb)`.

**Control profiles name local players.** In Tank, Settings › Controls shows the active profile
above each keyboard seat's or gamepad's bindings. Save records the current mapping, Load restores
a recorded mapping, Save as creates a profile, and Rename updates its display name. Live edits
persist as a draft until saved or replaced by loading a profile. Load lists only available
keyboard profiles for that seat. Gamepads can share a profile. Legacy seat names and mappings
are migrated when the device is first available. See `games/tanks/game/src/input.ts`.

**V-sync is not in the store at all** — the electron main process owns it (see Display / window
control above).
See [packages/settings_store/README.md](../../packages/settings_store/README.md).

### Tabs and viewport screens

Tabs share a baseline, show one selected tab, and give keyboard or controller selection its own
focus cue. Set `static viewport = true` on a `DguScreen` that needs the whole host container.
UIMaster restores the regular aspect ratio when navigating away. Room directories should opt in,
keep an inset on every edge, and put the list inside a gamepad-scrollable container.

### Scrollable modals

Use a bounded flex column for the modal, a `min-h-0` scroll body, and a non-shrinking footer
as a sibling of the body. Keep Back, Cancel, Close, Confirm, Save and other terminal actions
in the footer. A touch user must be able to use them from the top or bottom of the list.
Use normal DomgameUI controls and preserve directional navigation between the body and footer.

### Localisation

All user-facing text goes through `t()` / `t2()` from the game's own `src/i18n.ts`. The English
source string is the key. Catalogs are compiled into the bundle, so init is synchronous and a
language switch re-renders live. The primary system locale supplies the first-run default through
the shared resolver. Electron reports the OS preference through `platform_env`. Supported locales
are English, Traditional Chinese, Simplified Chinese, Japanese, and Korean. An unsupported system
locale uses English.

**Every game owns its own catalog**: `<game>/locales/all.csv` → `<game>/src/generated/resources.ts`,
which that game passes to `initI18n()`. One game's strings never reach another's bundle. The `i18n`
package holds only the runtime and the toolchain; the shared part is the _language list_
(`packages/i18n/i18n.config.json`). When the owner asks to sync UI strings, run **`pnpm i18n:sync`**
(add `--game ui-template` for one game) and review its `locales/all.csv` — see
[packages/i18n/README.md](../../packages/i18n/README.md) for the workflow and its gotchas.

Discovery is workspace-wide, not `apps/`-wide: any package that declares a dependency on `i18n`
owns a catalog, wherever it lives. The files scanned for `t()` calls are that package's own
sources **plus every workspace package it depends on, transitively** — which is how a game in
a private game picks up strings from its sibling UI packages.

### Buttons are glyphs — never strings

**Any button shown in player-facing UI must be drawn from the `gamepad_fonts` webfont. No
exceptions, anywhere: hints, help text, remap rows, key charts, tutorials, prompts.** A button's
name is an internal id, and printing it is wrong three ways at once — `leftshoulder` is not a
word, `KeyBracketRight` is not what is printed on the key, and on a PlayStation pad the button
the game calls `b` says `○`. The font solves all three: the same slot draws the art the device
in the player's hands actually has, and a language switch cannot break it because there is no
text to translate.

This applies to _the button_, not the sentence around it — "Press %a% to start" is text through
`t()` with one glyph in it, which is exactly the shape to aim for.

Three entry points, all from `domgameui` (which re-exports what it needs from `gamepad_fonts`):

| you have                         | use                                          | example                                                     |
| -------------------------------- | -------------------------------------------- | ----------------------------------------------------------- |
| a sentence with `%token%`s       | `renderKeyText(text, ctx)` / `<dgu-keytext>` | `renderKeyText('Hold %lt% + %a%', ctx)`                     |
| a concrete name a mapping stores | `renderKeyName(name, ctx)`                   | `renderKeyName('leftshoulder', ctx)`                        |
| a controlwrap index to draw for  | `glyphCtxForPlayer(index)` → the `ctx` above | picks the pad's own family, or key caps for a keyboard seat |

`renderKeyName` falls back to printing the name when the font has no such glyph, so an unmapped
name stays visible instead of leaving a blank cell — if you see a raw id on screen, that is the
bug, not the design. See `libs/domgameui/src/hud/keyGlyph.ts` for the token vocabulary and
[libs/gamepad_fonts/GLYPHS.md](../../libs/gamepad_fonts/GLYPHS.md) for every slot that exists.

**A touch-only player sees no glyphs, by default** (owner, 2026-12-18). domgameui's touch-only mode
(`src/hud/touchOnly.ts`) turns on at a touch, off at a key, mouse or pad press, and starts on for a
phone or tablet. While on, every `.dgu-keyglyph` is hidden and the hint bars hide themselves. A
label that is nothing but a key hint ("%escape% Menu") should be left out altogether then:
`isTouchOnly()`, and `onHintsChanged` to re-render when it flips.

The one exception is **developer** surfaces — a debug overlay dumping raw mapping state is
reading out ids on purpose, and ids are what it should print.

---

[↑ root AGENTS.md](../../AGENTS.md)
