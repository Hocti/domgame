# The `@hocti/domgame` npm package

The one package this workspace publishes for people who make games. Source: `packages/domgame`.
Libraries under `libs/` keep their own npm packages; nothing new is published beside `@hocti/domgame`.
The plain name `domgame` on npm belongs to somebody else: never write `npx domgame` for a folder
where `@hocti/domgame` is not installed, it would run their package. The command it installs is still `domgame`.

```bash
npx @hocti/domgame create my-game    # asks which versions: Web / PWA, Desktop / Steam (multi-select)
cd my-game && npm install && npm run dev
```

A created game lives in a folder of its own and depends on `@hocti/domgame` alone. Its source is the
multiplayer template unchanged: it still imports `controlwrap`, `platform_env`, … by those names.
Games under `games/` and `pnpm shell` work exactly as before.

## What is in the tarball

`pnpm pack:domgame` (`scripts/pack-domgame.mjs`) assembles `packages/domgame/dist/package` and
packs `packages/domgame/dist/hocti-domgame-<version>.tgz`:

| Part | From | How |
| --- | --- | --- |
| CLI | `packages/domgame/bin`, `src` | as is |
| `shell-web/`, `shell-steam/` | `apps/` | copied; the electron main process is compiled in |
| `template/` | `games/multiplay-template` | the entries in `TEMPLATE_ENTRIES` (`src/create.mjs`) |
| `node_modules/<name>` | `packages/*`, `libs/domgameui-kit/*` | carried inside (`bundleDependencies`): they are not on npm |
| dependencies | the libraries on npm | `^<workspace version>`; `"latest"` becomes `^<installed>` |
| `tsconfig.game.json` | generated | `paths` to the carried packages, for a game's typecheck |

A new carried package goes in both `bundleDependencies` (package.json) and `CARRIED` (the
script); the script fails when they differ. A carried package that ships TypeScript source is
served as source; one that ships built output is pre-bundled with the libraries.

## How a game outside the workspace is mounted

- `GAME_DIR=<folder>` makes `resolveGame()` return that folder (`@mono/configs/gameResolve`).
  The CLI sets it to the current folder; `pnpm shell -F shell-web -Game <folder>` sets it to run
  such a game against this workspace's source.
- `@mono/configs/gameImports` resolves an import the game's own folder cannot answer from
  `frameworkRoot`: `packages/domgame` here, the installed `@hocti/domgame` there. That is why
  `packages/domgame` depends on every framework package.
- In the tarball `@mono/configs` sits at `@hocti/domgame/node_modules/@mono/configs`, where `repoRoot`
  is `null`. Code a shell runs must not assume a workspace.

## Publishing

Only for a big update or a bug fix (root AGENTS.md rule 30). Small changes wait on `main`.

1. Bump `version` in `packages/domgame/package.json`.
2. `pnpm pack:domgame`. It ends with `WAIT` and exit code 1 while a library it depends on is not
   on npm at the workspace version: `pnpm publish:libs <folder>` first, then pack again.
3. `npm publish packages/domgame/dist/hocti-domgame-<version>.tgz --access public`.

Never `npm publish` inside `packages/domgame`: the folder is `private` and holds `workspace:` ranges.

## Checking a tarball before it is on npm

In an empty folder outside the repo: `npm i <tarball>`, `npx @hocti/domgame create my-game --web --steam`,
point the game's `@hocti/domgame` dependency at the tarball (`npm pkg set dependencies.@hocti/domgame=file:<tarball>`),
`npm install`, then `npm run typecheck`, `npm run dev`, `npm run build`, `npm run dev:steam`.
A library fix that is not on npm yet: `pnpm pack` it and `npm pkg set overrides.<lib>=file:<its tarball>`.

## Not done

- Installers for the desktop version (`electron-builder`): `apps/shell-steam/scripts/dist.mjs`
  assumes the shell folder is the project, with its own `node_modules`. Until that is designed,
  the CLI has no `dist` command and the tarball ships no `electron-builder.yml`.
- `i18n` extract / translate for a created game: `packages/i18n/scripts` reads the workspace.
- pnpm and yarn as the game's package manager: only npm was checked.
- The template's tests are not copied into a created game.

---

[↑ root AGENTS.md](../../AGENTS.md)
