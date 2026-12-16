# Shared config & the sync model

`packages/configs/` is the **source of truth** for shared config:

- `tsconfig.base.json` — base TypeScript config (ES2024, strict, Bundler resolution)
- `prettier.json` — Prettier config
- `eslint.js` — ESLint config
- `vitest.base.ts` — shared vitest config (happy-dom, `test/**/*.test.ts`)

It also holds the build-tool modules that are **not** synced anywhere, because they are imported
rather than copied:

- `gameResolve.mjs` — where a game lives, and which one `GAME` selected.
- `gameEnv.mjs` — that game's own `.env` and `electron-builder.json`, i.e. every setting that
  belongs to the game rather than to a shell (`STEAM_APP_ID`, appId, productName).
- `cdnModules.mjs` — what a web build loads from a CDN instead of bundling, see
  [dev-build.md](dev-build.md#what-a-web-build-does-not-bundle).
- `gamePublic.mjs` — a game's own `public/`, served verbatim.
- `assetsDir.mjs` — the mounted game's `assets/` tree and its generated `files.txt`, see
  [assets.md](assets.md). It imports `webdirlist/node`, which is built JS, so anything using it
  must build `webdirlist` first — each shell's `deps` script does.
- `gameTailwind.mjs` — points Tailwind at the mounted game's source. Needed because Tailwind
  applies `.gitignore` to wildcard `@source` patterns, so a glob over `games/` silently skips a
  private game and every class it uses comes out missing from a build that logged no error.

**Distribution model (sync, not `extends`):** because each library is an independently
publishable repo, it must build standalone — so libraries **do not** `extends "@mono/configs/…"`
(that breaks a standalone clone). Instead run:

```sh
pnpm sync-configs   # scripts/sync-configs.mjs
```

This **copies** `tsconfig.base.json`, `prettier.json` (→ `.prettierrc.json`) and the root
`global.d.ts` into every target package. Each package then does `extends "./tsconfig.base.json"`
and Prettier auto-discovers the local `.prettierrc.json`. The copied files are committed inside
each sub-repo, so every repo is fully self-contained.

Targets are **every workspace package with a `tsconfig.json`** — derived, not hand-listed, so a
new game or a private game's package is covered with no edit to the script (and so is
`libs/gamepad_fonts`, which the old hardcoded array had quietly omitted for months).

⚠️ **The copies are overwritten wholesale.** Anything package-specific must live in that
package's own `tsconfig.json`, never in its `tsconfig.base.json` or `global.d.ts`. Two things
were being silently deleted on every run before this was understood: the shells' `paths.game`
(now in `apps/shell-*/tsconfig.json`) and the games' `declare module '*.txt?raw'` (now in the
root `global.d.ts`, where it belongs — it is a vite feature, not a game feature).

**Workflow to change shared config:** edit `packages/configs/` (or root `global.d.ts`) →
`pnpm sync-configs` → commit the updated copies in each affected sub-repo. One-way and mechanical.
`@mono/configs` stays a `workspace:*` devDependency (it is the sync source) but nothing
`build`/`typecheck` depends on resolving it anymore.

### `global.d.ts` / int / uint rule

Root `global.d.ts` declares the ambient helpers `int` / `uint` (both `= number`) and is synced to
every package. **These ambient types are for internal code only.** Any **public exported `.d.ts`
signature must use `number`, never `int`/`uint`** — an npm consumer without these ambient
declarations would otherwise get type errors.

---

---

[↑ root AGENTS.md](../../AGENTS.md)
