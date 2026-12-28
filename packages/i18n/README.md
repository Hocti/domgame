# i18n

Workspace-only i18next wrapper + the extract → translate → import toolchain. **This package
holds no strings**: every app owns its own catalog, and passes it to `initI18n()`.

## The model

**The English source string is the key.** `t('Start Game')` looks up `'Start Game'` in the
current language and falls back to the literal itself, so a missing translation shows English
rather than a raw key — nothing to keep in sync by hand, and deleting a string from the source
deletes it from the catalog.

**One catalog per package.** Two games are two sets of wording, so they
get separate catalogs — neither ships the other's strings, and translating one never touches
the other's CSV:

```
packages/i18n/
  i18n.config.json                 the language list (en, tc, sc, ja, ko) — shared, project-wide
  src/generated/locales.ts         LOCALES / DEFAULT_LANG / LOCALE_NAMES        (generated)
games/multiplay-template/
  locales/all.csv                  ← the source of truth for this game
  locales/{en,tc,sc,ja,ko}/all.json         (generated; read back by the parser)
  src/generated/resources.ts       what the game hands to initI18n()              (generated)
games/ui-template/
  locales/all.csv                  ← the source of truth for that one
  …
```

A package joins in by depending on `i18n` in its `package.json` — that is what the scripts look
for, so a new game needs no config edit. Its scan covers `apps/<app>/**` plus the shared
`packages/**`, so a string added to a shared library lands in every game's catalog.

The primary system language selects the first-run locale. A saved choice takes precedence. English is the fallback for unsupported system languages and missing catalog strings.

## Using it

```ts
// apps/<game>/src/i18n.ts — the app's own glue, the only place that touches the package
import { initI18n } from 'i18n';
import { resources } from './generated/resources';

initI18n(resources, lang);
```

```ts
import { t, t2 } from '../i18n'; // in screens/components — always via the app's glue module

html`<app-btn>${t('Start Game')}</app-btn>`;
t('Logged in as {{name}}', { name }); // interpolation
```

`t2` is the **deferred** marker — identity at runtime, visible to the extractor. Use it where a
string is _defined_ far from where it is _rendered_ (const tables, option maps, hint lists), then
run the value through `t()` at render time:

```ts
const HINTS = [{ keys: 'Esc / O', label: t2('Back') }]; // extracted, still English
html`<span>${t(h.label)}</span>`; // translated here
```

## Workflow

```bash
pnpm i18n:sync                     # every catalog: extract → translate → import
pnpm i18n:sync --game ui-template   # just that one (also -Game ui-template)
```

or step by step:

| command               | does                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `pnpm i18n:extract`   | per app: scans `apps/<app>/**` + `packages/**` for `t()`/`t2()`, merges into its `all.csv` |
| `pnpm i18n:translate` | fills only the **empty** cells by shelling out to `claude -p --model haiku`                |
| `pnpm i18n:import`    | per app: `all.csv` → `locales/<lng>/all.json` + `src/generated/resources.ts`               |

Every one of them takes `--game <app>` to work on a single catalog.

`<app>/locales/all.csv` is the source of truth and the thing to review in a diff — extract never
overwrites a filled cell, and translate never touches one, so hand-editing a translation is
permanent. `pnpm i18n:translate --force` re-translates everything; `--dry` prints the prompt
without calling anything; `I18N_MODEL=sonnet` overrides the model.

`src/generated/resources.ts` is generated — every locale is compiled into the bundle, which is
why `initI18n()` is synchronous and the same build works under vite, electron (`file://`) and
vitest alike.

## Adding a language

Add it to `i18n.config.json` (`locales` + `localeNames`, and a
`languageNamesForPrompt` entry if the plain name is ambiguous), then `pnpm i18n:sync` — it lands
in every app's catalog. `LOCALE_NAMES` is written in each language's own script and is never
translated — that is what lets the settings panel stay mounted across a switch.

## Gotchas

- **Only string literals are extracted.** `t(someVariable)` logs a warning and is skipped — mark
  the literal with `t2` where it is defined.
- **Don't name an interpolation placeholder `{{key}}`** — i18next-parser reads an options `key`
  property as the key itself. Any other name is fine.
- **No nested `t()` inside an options object** — `t('a {{x}}', { x: t('b') })` loses `'b'`. Hoist
  it to a local first.
- **No commas in translations used as `options=` values** (`RuleScreen`'s field colours / time
  limits) — comma is the option separator.
- **A string shared by both games is translated twice**, once per CSV. That is the price of
  independence; the two copies may legitimately differ in wording.
