# Dev, build, publish

## Development

### Install

```bash
pnpm install            # from root — links all workspace packages
```

### Dev (game template via shell-web, with cross-package HMR)

```bash
pnpm --filter shell-web dev              # → https://localhost:5173 (web/PWA, default game)
pnpm --filter shell-steam dev            # electron + steam (fallback if no Steam)

pnpm shell -F shell-web -Game ui-template   # a different game (see scripts/shell.mjs)
pnpm shell -F shell-web -Game <your-game>   # a private game in games/<your-game>/
pnpm shell -F shell-web -Game nope          # fails fast, listing what is available
```

Each shell reads a `GAME` env var (`scripts/shell.mjs` sets it from `-Game`; defaults to
`multiplay-template` if unset) and hands it to `resolveGame()` to pick which package's entry the
bare `game` import resolves to. Edits to any file under a library's `src/` (or the selected
game's `src/`) trigger instant HMR in the web shell — no page reload.

`scripts/shell.mjs` also merges the chosen game's own `.env` into the child process
(`@mono/configs/gameEnv`), which is where `STEAM_APP_ID` and anything else per-game lives — beside
the game, travelling with its repo, never in the shell. Going through `pnpm shell` / `pnpm play`
rather than `pnpm --filter shell-steam dev` is what applies it; a bare filter run falls back to
`apps/shell-steam/.env` and the default game. A real environment variable still wins:
`STEAM_APP_ID=480 pnpm play steam -G <your-game>`.

**How it works:** Each library's `package.json` has a `"development"` export condition pointing to `src/index.ts`. Vite dev server activates this condition and watches the source files directly.

**Electron shells** are `vite build --watch` + `electron .` (loaded from disk via `file://`, so
`vite base: './'`). The renderer is intentionally identical to shell-web; only the preload differs
(it exposes `window.__SHELL__`, and for steam also `window.__STEAM__`).

### Library standalone demos

```bash
cd libs/gamepad_standardizer && pnpm dev   # → https://localhost:5174
cd libs/controlwrap && pnpm dev            # → https://localhost:5175
cd libs/domgameui && pnpm dev              # → https://localhost:5176
cd libs/domgameui-kit/domvirtualpad && pnpm dev          # → https://localhost:5177
```

Both also have cross-package HMR — editing `gamepad_standardizer/src/` while running controlwrap's demo will update it too.

**Note:** All dev servers use self-signed HTTPS (required for Gamepad API). Accept the browser cert warning once per port.

**One dev server per shell.** Vite locks `apps/<shell>/node_modules/.vite/lock`, and
`pnpm shell` refuses to start while that lock's process lives, naming its PID and age. An agent
that starts a dev server stops it by PID before its turn ends: a leftover one holds the lock for
days and the owner's `pnpm shell` fails. An agent that needs a page while the owner's server runs
builds to a scratch folder instead of passing `--bypass-lock` (the two would share one dep cache).

---

## Building

```bash
pnpm build              # builds gamepad_standardizer then controlwrap (turbo handles dep order)
```

`domgameui` also builds through the same `pnpm build` because its package is workspace-linked; turbo handles the `gamepad_standardizer` → `controlwrap` → `domgameui` order automatically.

### The turbo cache, and the two ways it used to lie

`typecheck` and `test` are cached. A cached result is only honest if its hash changes whenever
anything it read changes, and until 2026-11-07 that failed in two ways:

- **A library change did not invalidate its dependents.** With `dependsOn: []`, a package's hash
  covered its own files only, so editing `libs/netkit/framesync` and re-running `pnpm typecheck` replayed
  the game's old green result. The root `turbo.json` now has a `transit` task (no package defines a
  script by that name, so it never runs) that `typecheck` and `test` depend on: `transit` depends on
  `^transit`, which threads every dependency's file hash into the dependent's.
- **A private game's tasks hashed zero files.** Turbo hashes through the _root_ git index, and the
  root `.gitignore` excludes every private game — so their source never reached the hash and turbo
  replayed whatever it cached first, indefinitely. **Every package of a private game needs a
  `turbo.json`** that `extends: ["//"]` and lists inputs by glob (`"**"`, minus `dist/**`,
  `node_modules/**`, `.turbo/**`) for `transit`, `build`, `test` and `typecheck`; turbo then reads
  those files from disk. It lives in the private game's own repository, so the public repo records
  nothing about it. Check with `npx turbo run test --filter=<pkg> --dry=json`: an `inputs` count of
  0 means the package is not being hashed.

### A package script never builds another package

`typecheck` and `test` depend on `ready`, a script-less task that is nothing but `^build` ("every
package this one imports is built"): several packages are resolved through their built
`dist/` types (`@domgame-netkit/netlobby/server`, `steam_api/node`, `electron_shell`, `webdirlist/node` have no source
entry a consumer may use), so a dependency is built before anything that reads it, and turbo's
cache makes that free the second time. What a package script must not do is build a dependency
itself. `shell-steam` and `electron_shell` used to (`pnpm deps` inside `build` and `typecheck`),
which emptied a `dist/` while another task was reading it and surfaced as an intermittent
`TS5097 … allowImportingTsExtensions` from a file nobody had touched.

The `deps` scripts that remain are for the entry points a person runs by hand — a shell's `dev`
and `dist` — and go through turbo (`pnpm -w exec turbo run build --filter=…`), so they are ordered
and cached like everything else. Never add one to a `build`, `test` or `typecheck` script.

A shell compiles a game it does not depend on (the bare `game` import is an alias), so its own
dependency list says nothing about what that game imports. `apps/*/turbo.json` therefore adds the
default game's `ready` and `transit` to the shell's `build` and `typecheck`: the game's libraries
are built first, and a change to them invalidates the shell's cached result. A shell pointed at
another game with `GAME=` is outside that graph — build that game's dependencies first
(`pnpm turbo run ready --filter=<game>`).

Each library outputs to its own `dist/`:

- `dist/gamepadStandardizer.mjs` / `dist/controlwrap.mjs` / `dist/domgameui.mjs` — ESM
- `dist/gamepadStandardizer.js` / `dist/controlwrap.js` / `dist/domgameui.js` — IIFE (for `<script>` CDN usage)

Types are emitted by plain `tsc -p tsconfig.build.json`, which every library's `build` runs after
`vite build`.

In dev, downstream TypeScript still resolves types from `src/` via the `development` export condition
(`customConditions: ["development"]` in `tsconfig.base.json`).

`dist/` is excluded from each sub-repo's `.gitignore` — don't commit built artifacts.

### Where a game's build lands, and what its bytes are spent on

Everything built from a game goes into that game's own folder (`resolveGame().output`), all gitignored:

| Command | Writes |
| --- | --- |
| `pnpm shell -F shell-web -Game <game> --build` | `<game>/dist/` — the site to deploy |
| `pnpm shell -F shell-web -Game <game> --report` | `<game>/size-report/index.html`, a treemap of the JS bundle; `build/` beside it is the build it measured |
| `pnpm shell -F shell-steam -Game <game> --build` | `<game>/dist-electron/renderer/` — the page electron loads |
| `GAME=<game> pnpm --filter shell-steam dist:linux` (`:win`, `:mac`) | `<game>/dist-electron/release/` — the packaged app |
| `GAME=<game> pnpm --filter shell-steam dist:remote:linux` | `<game>/dist-electron/release-remote-dev/` |

The report's sizes are after minification, before gzip. It covers bundled JS only: CSS,
`assets/` and `public/` are plain files in `build/`, and the libraries below are not in it at all.

### What a web build does not bundle

- **`pixi.js` and `pixi-filters` come from jsDelivr**, at exactly the installed version and checked
  against the installed file's hash (`@mono/configs/cdnModules`). Import them by bare name; a subpath
  such as `pixi.js/…` fails the build, because it would bundle a second copy. A dev server and an
  electron build use the installed package.
- **The gamepad databases are downloaded from GitHub**, one file for the player's system, the first time
  a *non-standard* pad appears. A game never calls `configureDB`. `shell-steam` ships the three desktop
  files, so a desktop game needs no network. Importing one in a web build fails the build.

---

## Publishing a web build to Cloudflare R2

```bash
pnpm shell -F shell-web -Game multiplay-template --build
node apps/shell-web/scripts/r2-upload.mjs multiplay-template pong-web   # needs `npx wrangler login` once
```

The script puts every file of the game's `dist/` into the bucket with its content type;
`chunks/` is cached for a year, everything else `no-cache`. Pong lives in bucket `pong-web`, public at
<https://pub-0f82845c3bf445329b7531874a03c8e6.r2.dev/index.html>. Tank's current web build uses
the `tank` branch of the `domgamenetkit` Pages project at <https://tank.domgamenetkit.pages.dev/>.
A new bucket: `npx wrangler r2 bucket create <name>`, then
`npx wrangler r2 bucket dev-url enable <name>` for its public `r2.dev` address. An `r2.dev` URL serves no index
for `/` and is rate-limited. A Worker can serve a default document from the bucket, as the
legacy Tank Worker does (`games/tanks/cloudflare/`); a custom domain alone
does not provide a default document. Bump the game's
package.json `version` before each deploy — online rooms are listed per version
([online-rooms.md](../../games/multiplay-template/docs/online-rooms.md)).

## npm Publishing

```bash
npm run npm:versions
npm run npm:publish -- --dry-run
npm run npm:publish
```

`npm:versions` compares the workspace versions of packages already on public npm, including
`@hocti/domgame`, with their `latest` tags. `npm:publish` submits every `AHEAD` package in one batch,
in dependency order, and patch-bumps matching versions when the packed payload changed. The comparison ignores
README and license files, source maps, and Vite's build timestamps. Local versions behind npm or
already published under another tag are skipped. Prereleases are published under `next`.

Each interactive publish run starts with `npm login --registry=https://registry.npmjs.org/`
before preparing the release. The dry run builds, packs and validates the release plan without
signing in or updating manifests. For a pending release, the publish command writes automatic
bumps to `package.json`, packs the new versions and prompts for an npm authenticator code before
uploading. Press Enter to use npm's interactive authentication. npm may ask again for later
uploads. A failed upload skips its dependents and the batch continues with independent packages.
After submission, the command checks public npm for up to five minutes and lists versions still
awaiting availability. An incomplete batch exits with an error. Allow accepted uploads to finish
processing and use `npm:versions` to check them before retrying. If publishing returns 404 for an
existing package, check that the account has write access to that package. Automatic bumps remain
in the working tree for retries.

For a targeted library release with manually bumped versions:

```bash
pnpm publish:libs controlwrap netkit --check   # build, pack and check the tarballs; uploads nothing
pnpm publish:libs controlwrap netkit           # the same, then upload (needs `npm login`)
```

Name one or more folders under `libs/`. The script packs every public package in them, checks what a
stranger would install, and uploads in dependency order, skipping versions npm already has. So bump
`version` first, and after a failure run the same command again.

**Never run `npm publish` in a package folder.** It keeps the `workspace:` ranges, and nobody can install
the result (`controlwrap@2.0.1` went out that way).

`publishConfig.exports` is `exports` without the `development` condition: that condition points at `src/`,
which the tarball does not carry, and a consumer's vite dev server would follow it. Change both together.

`@domgame-netkit` is an npm organisation; publishing a netkit package needs membership of it.

`@mono/configs` is `private: true` and is never published on its own.

The `@hocti/domgame` package is packed and published differently: [domgame-package.md](domgame-package.md).

A library's ES build must leave every sub-path of an external dependency external too (`/^lit-html(\/|$)/`,
not `'lit-html'`). `domgameui@3.0.0` inlined lit's production `directives/repeat.js` beside an external
`lit-html`; a consumer's vite dev server loads lit's development build, and the first menu render threw.

---

---

[↑ root AGENTS.md](../../AGENTS.md)
