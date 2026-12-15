# Key design decisions

Why things are the way they are. Read before proposing a structural change.

| Decision                                                   | Rationale                                                                                                                                                                                                                               |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"development"` export condition                           | Enables cross-package HMR without build step; Vite activates this condition in dev mode                                                                                                                                                 |
| `workspace:^` for controlwrap→gamepad_standardizer dep     | Auto-converts to real semver on publish; workspace symlink in dev                                                                                                                                                                       |
| Vite library mode (`formats: ['es', 'iife']`)              | Single tool for both dev and build; identical output to hand-written rollup config                                                                                                                                                      |
| Nested independent git repos (pre-submodule)               | Allows independent github history per package; root still records gitlink pointers; easy to promote to real submodules later                                                                                                            |
| `optimizeDeps.exclude` for workspace packages              | Prevents Vite from pre-bundling workspace packages, which would break HMR                                                                                                                                                               |
| Games in `games/`, shells alone in `apps/`                 | The two had different roles and the same folder; separating them is what lets a private game sit inside `games/` as an ordinary peer rather than a special case                                                                         |
| Shells depend on no game; `resolveGame()` finds it         | A public shell can mount a private game it must never name. Also kills the `game1`/`game2` literals that were spread over 3 vite configs, 3 tsconfigs and 3 package.jsons                                                               |
| A private game gitignored rather than a gitlink            | The root repo is public: a gitlink would publish the private repo's commit SHAs, and a real submodule would publish its URL. Written as a whitelist over `games/*`, because the blacklist form lost its one line in an unrelated commit |
| Buttons drawn from `gamepad_fonts`, never printed as names | One slot, one codepoint, per-vendor art: the pad in the player's hands is drawn as itself (`b` = `○` on PlayStation), key caps look like the key, and nothing needs translating. See "Buttons are glyphs"                               |

---

[↑ root AGENTS.md](../../AGENTS.md)
