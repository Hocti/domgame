# settings_store

Typed, `localStorage`-backed settings for a game. The **shape** stays in the app (each game
wants different things); this package is the engine: load → deep-merge patches → persist →
notify.

Workspace-only (`"settings_store": "workspace:*"`), no runtime dependencies.

## Where does a game's config live?

In `localStorage`, as **one JSON blob per store**, under the key the app passes in:

| app   | storage key            | shape                                  |
| ----- | ---------------------- | -------------------------------------- |
| multiplay-template | `<GAME_ID>:settings:v1` (`src/identity.ts`; the template's `GAME_ID` is `pong`) | `GameSettings` — `src/store/settings.ts` |
| ui-template | `game2:settings:v1` (legacy name)    | `Game2Settings` — `src/settings.ts`      |

Controller remappings are **not** in there — `ProfileMapping` (controlwrap) owns its own key
(`controlwrap:profiles:v1` by default; multiplay-template passes `<GAME_ID>:profiles:v2`). To inspect a blob by hand: devtools → Application → Local Storage,
or `JSON.parse(localStorage['<GAME_ID>:settings:v1'])` in the console.

## Read / write

Each app exports one ready-made `settings` singleton; import that, never the raw key.

```ts
import { settings } from './store/settings'; // multiplay-template

settings.get().audio.bgm; // 70          — whole tree, read-only
settings.select((s) => s.audio.bgm); // 70          — one value
settings.set({ audio: { bgm: 50 } }); // deep-merged, persisted, subscribers notified
```

`set()` is a **partial** patch at any depth: `{ audio: { bgm: 50 } }` leaves `audio.se`
— and everything else — untouched. Arrays and `Record` values are replaced wholesale, so
patch them from the current value:

```ts
const cur = settings.get().controls.lastProfileByDevice;
settings.set({ controls: { lastProfileByDevice: { ...cur, [device]: name } } });
```

## React to changes

```ts
// one value — fires only when it actually changes
settings.watch((s) => s.audio.bgm, (v) => bus.setBgmVolume(v), { immediate: true });

// anything at all (used by VirtualPad, which re-reads three fields at once)
const off = settings.on((s) => applySettings(s));
off(); // unsubscribe
```

`watch` compares with `Object.is`, so selecting a whole branch (`(s) => s.virtualPad`) also
works: untouched branches keep their identity across a `set()`.

## Adding a field

Add it to the app's shape **and** to its defaults object — that's it. A player's stored blob
predates the field, and the loader merges the stored values over the defaults, so old blobs
just pick the new default up.

Change `version` only for a **breaking** change (a field that means something different now).
Stored blobs on another version are dropped back to defaults unless you pass `migrate`:

```ts
new SettingsStore('my-game:settings:v2', DEFAULTS, {
	migrate: (old) => ({ audio: { bgm: Number(old.volume) } }), // salvage what you can
});
```

## Options

| option       | default        | what it does                                                                        |
| ------------ | -------------- | ----------------------------------------------------------------------------------- |
| `storage`    | `localStorage` | any `getItem/setItem/removeItem` — `memoryStorage()`, sessionStorage, a cloud bridge |
| `writeDelay` | `0`            | ms to coalesce writes (sliders); flushed on `pagehide` and by `flush()`              |
| `migrate`    | —              | rescue values from a blob written by another `version`                               |

localStorage that is missing or throws (private mode, some webviews) silently degrades to
memory: the session works, it just isn't remembered. Settings never crash a boot.

Other methods: `reset()` (back to defaults + clear the key), `flush()`, `storageKey`.
