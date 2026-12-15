# utils

Workspace-only helpers with **no dependencies** — not published, not a git repo of its own.
Every helper is exported from its own subpath as well as from the root, and the export map
points at the **TypeScript source**, so a consumer takes exactly one file and no build step:

```ts
import { Rng } from 'utils/rng'; // just the generator
import { Rng, hashSeed } from 'utils'; // or everything
```

Add a helper by dropping `src/<name>.ts`, re-exporting it from `src/index.ts`, and adding
`"./<name>": "./src/<name>.ts"` to the `exports` map.

## `utils/rng` — seeded random

`new Rng(seed)` takes **any string, any length** and turns it into one fixed stream: same seed
→ same numbers, on every machine and every run. `Math.random()` cannot be reproduced, so use an
`Rng` wherever the result must be replayable (match replays, a seed shared over the network, "this
level always generates the same way") and keep `Math.random()` for cosmetic jitter only.

```ts
const rng = new Rng('match-42'); // or new Rng() for a random seed; rng.seed keeps it
rng.next(); //  0 ≤ n < 1
rng.range(-0.2, 0.2); //  float in a range      rng.spread(0.2) is the same, centred on 0
rng.int(1, 5); //  integer, both ends included
rng.chance(0.3); //  true 30% of the time
rng.pick(items); //  one item          rng.shuffle(items) — in place, returns it
rng.gaussian(); //  mean 0, sd 1 — error that clusters near zero, the odd big miss
```

**`fork(label)`** derives an independent generator from the same seed, so each consumer draws
from its own stream and adding a call in one place cannot shift what another place gets:

```ts
const match = new Rng(seed);
const serve = match.fork('serve'); // unaffected by how much the CPUs draw
const cpu2 = match.fork('cpu:2');
```

**`save()` / `load(state)`** snapshot and rewind the 128-bit state (four ints, JSON-safe) —
what rollback netcode needs to re-simulate a tick and get the same numbers back.

Under the hood: `cyrb128` mixes the seed string into four words, `sfc32` generates. Both are
32-bit integer math (`Math.imul`, `|0`), so results are bit-identical across engines.

### Determinism rules

The stream is only reproducible if every draw is. Keep to these:

- One `Rng` per purpose, created from the match/level seed — never a module-level shared one.
- Draw the same number of times regardless of frame rate: seed at fixed-timestep points, not
  in render code.
- Store the seed with the thing it generated (match config, save file), not just the result.
