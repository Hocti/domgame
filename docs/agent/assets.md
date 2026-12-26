# Runtime assets

Files a game loads **by path, at the moment it needs them** — audio, level packs, character
folders, texture atlases. **One tree per game**, beside its `src/`, never inside it:

```
games/multiplay-template/
├── src/            code — modules, bundled
└── assets/         files, served as files
    └── audio/
        ├── bgm-menu.wav
        └── se-hit.wav …
```

Only one game is ever bundled, so from inside the running page it is simply "the assets", served
at `assets/` relative to it, in every shell and every build.

## Why not `src/assets/`

Because a file under `src/` is a **module**. The bundler renames it, sometimes inlines it as a
data URI, and — the part that actually matters — after bundling there is no folder left to ask
about. A game that wants its characters to _be_ the sub-folders of `characters/`, so that adding
one is adding a folder rather than editing a registry someone will forget, needs the folder to
still exist at runtime. Runtime assets are not modules and do not live in a package's source.

## Why not one shared tree at the repo root

Tried, and wrong. Games do not share assets: a shared tree puts every game's audio in every other
game's build, and answers "what is in `characters/`?" with somebody else's characters. The tree
belongs to the game the same way its `locales/` and its settings key do.
`resolveGame().assetsDir` is what finds the mounted one — the same module that already answers
"where does this game live?".

A game may _also_ ship a `public/` folder, for files it wants served verbatim with no index at
all — see `packages/configs/gamePublic.mjs`.

## The two halves

|                  | listing comes from                          | `refresh()` re-reads       | a file changed under a running app   |
| ---------------- | ------------------------------------------- | -------------------------- | ------------------------------------ |
| web / PWA        | `assets/files.txt`, generated at build      | the manifest, over `fetch` | invisible — a static host cannot say |
| electron / steam | the main process walking the real directory | the real directory         | reported to `watch()`, logged        |

A browser cannot list a directory, so something must write down what is there. A desktop shell
carries a node runtime and has no such excuse, so it answers from the disk as it is _now_. Both
arrive as `webdirlist`'s `DirList` and **a game cannot tell which one it holds** — the shell rule
(root `AGENTS.md` #3) in its usual shape.

## The pieces

| where                                                | what it does                                                                                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`libs/webdirlist`](../../libs/webdirlist/AGENTS.md) | the library: `DirList`, the manifest format, the manifest backend (`.`) and the filesystem one (`webdirlist/node`)                                           |
| `packages/configs/gameResolve.mjs`                   | `resolveGame().assetsDir` — where the mounted game's tree is                                                                                                 |
| `packages/configs/assetsDir.mjs`                     | vite plugin — serves that tree at `/assets/**` in dev with a per-request manifest, copies it + writes one `files.txt` at build                               |
| `packages/electron_shell/src/fileBridge.ts`          | main process: `files:scan` walks the real directory per call; `files:changed` pushes watcher events                                                          |
| `packages/platform_env/src/assets.ts`                | `openAssetDir()` picks the backend; `loadAssets()` / `assets()` are the app's one index; `assetUrl()` gives the load URL                                     |
| `games/multiplay-template/src/startup.ts`            | that game's one asynchronous startup step: the index, and (on Steam) the Steam snapshot. A simpler game just awaits `loadAssets()` — see `games/ui-template` |

## Startup: the index is a prerequisite, not a race

`mountGame` is **`async` in every game**, and the first thing it does is await the index:

```ts
export async function mountGame(container: HTMLDivElement): Promise<void> {
	initGameI18n();
	const { steam } = await runStartup(); // ← the whole assets/ tree is known after this line
	audio.init(); // …so this is synchronous
	// …nothing was on screen before here…
}
```

Everything after that line may call `assets()` synchronously, and `assets()` **throws** if it is
somehow reached first — deliberately. A listing that quietly answered "no files yet" would make
every call site responsible for a state that, by construction, cannot happen.

`runStartup()` (`games/multiplay-template/src/startup.ts`) runs two round trips in parallel:

|                       | what it answers                                                                                                                                                                                          | reported as                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `loadAssets()`        | the whole `assets/` tree                                                                                                                                                                                 | one dev-build line: file count, total KB, folder count, and which backend |
| `loadSteamSnapshot()` | player, ownership, **every DLC and which are owned**, **every achievement and which are unlocked**, **which workshop items are subscribed** (+ how many the workshop holds), declared stats, cloud files | one collapsed `console.group`, always                                     |

Neither can hang a launch: `loadSteam` never rejects, and its network parts (the workshop catalog
query, the avatar fetch) are behind a timeout in the main process. Outside Steam the snapshot is
`{ available: false }` and prints one line saying so. Empty catalogues are printed as empty —
that _is_ the answer for an app whose Steamworks page has nothing configured yet.

The ownership gate runs **after** `boot()`, because its alert needs a UIMaster to live in.

## Rules

1. **`mountGame` awaits `loadAssets()` before it builds any UI** — root AGENTS.md #21. A game with
   no assets of its own still does it (see `games/ui-template`), because the guarantee is the
   framework's, not the game's.
2. **A game reaches assets through `platform_env`**, never through `fetch('/assets/…')` or a
   `webdirlist` backend it chose itself. That is what keeps one call site working in both
   environments.
3. **`assetUrl()` is relative to `document.baseURI`**, never `/assets`. The packaged electron page
   is loaded over `file://`, where an absolute path means the filesystem root — and that is the
   one case nobody tests until it ships.
4. **Vite's own output goes in `chunks/`, not `assets/`** (`build.assetsDir: 'chunks'` in both
   shells). Otherwise the two share a directory and the generated `files.txt` lists every JS chunk
   as though it were a game asset.
5. **`electron-builder` must unpack `dist/assets/**`** from the asar. `fs.watch` cannot watch
   inside an archive, and unpacked assets are ordinary files a player or a modder can replace.
6. **A game with no `assets/` gets an empty index, not a 404.** Every game awaits its index
   before it starts, so "this game has no assets" must not be indistinguishable from "this build
   is broken". `assetsDir()` never returns a null plugin — unlike `gamePublic()`.
7. **A watch event does not reload anything.** It is logged and that is all — see
   `reportChanges` in `packages/platform_env/src/assets.ts`. Rebuilding a `Howl` that may be
   mid-play, under a running match, is worse than the developer pressing F5.
8. **`webdirlist/node` is built JS, deliberately** (it has no `development` export condition,
   because vite configs and node scripts resolve it themselves). Anything that imports it must run
   `pnpm --filter webdirlist build` first — each shell's `deps` script does.

## Adding assets

Drop files into that game's `assets/`. Nothing to register:

- dev — the manifest is regenerated per request, so a reload lists the new file;
- build — the tree is copied and one manifest written, in the plugin's `writeBundle`;
- electron — nothing is generated at all; the directory is read.

The template's own WAVs are synthesised, not sourced: `pnpm --filter multiplay-template gen-audio`
writes into `games/multiplay-template/assets/audio/`.

---

---

[↑ root AGENTS.md](../../AGENTS.md)

## Asset buckets for every game

After `await loadAssets()`, create one `const media = createAssetManager(Assets)` with
`createAssetManager` from `platform_env` and `Assets` from Pixi. The factory supplies the game's
index and URL resolver. A compatible loader may own decoding for other formats.

Compose `AssetGroup` objects such as `{ group: [weather, { folder: 'forest' }, 'hero.png'] }`.
Use one bucket per independent lifetime, including each active world region. Await
`media.swap('stage', plan)` before starting simulation or signalling network readiness.
For a transition, await `media.swapDeferred('stage', next)`, switch scenes, then call
`await media.flush('stage')`. A shop between stages leaves this bucket alone. On actual exit
call `await media.clear('stage')`. See the [manager API](../../libs/domgame-assets/README.md)
for background loading, progress, shared assets and failure handling.
