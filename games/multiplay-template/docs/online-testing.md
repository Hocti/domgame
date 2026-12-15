# Testing online play with two browser tabs

繁體中文版：[online-testing.zh-TW.md](online-testing.zh-TW.md)

This is the "Simulated Steam" transport — real client/server traffic over `libs/netkit/netlobby`'s dev
WebSocket server, standing in for Steam lobbies until the real Steam adapter exists. It is real
data end to end: two tabs connecting to the same server genuinely see each other's rooms and
roster changes, nothing is canned.

(FakeNetSource — the seeded, deliberately hostile room list used by the game's own automated UI
tests — is a separate thing and does not appear here. This page is about talking to a real
server.)

## 1. Start the dev server

From the repo root:

```bash
pnpm --filter @domgame-netkit/netlobby serve
```

You should see:

```
netlobby dev server → ws://127.0.0.1:8787   [node]
  control page  → http://127.0.0.1:8787/
  preset        → perfect   (unreliable emulated over TCP)
```

`pnpm --filter @domgame-netkit/netlobby serve:bun` runs the same server under bun instead of node — pick whichever
runtime you have; behaviour is identical.

Leave this running. Open **http://localhost:8787/** in a browser tab if you want to watch — the
control page lists connected peers and rooms live, and lets you dial in artificial latency/loss
per link (useful later, not needed for the basic flow below).

## 2. Start the game

In another terminal:

```bash
pnpm shell -F shell-web
```

This defaults to `multiplay-template` already. Vite prints a local URL, e.g.
`https://localhost:5173/`. It is **https** with a self-signed dev certificate — your browser will
warn about it once per tab; accept it to continue (this is a plain local dev cert, not a real
concern for `localhost`).

## 3. Open two tabs and connect both

Open that URL in two separate tabs (or two separate browser windows — two tabs of the _same_
browser is the easiest way to get two independent identities without juggling profiles).

In each tab: **Main menu → Online → Simulated Steam**. You'll land on a form with a name and a
server address:

- **Name** — anything; give the two tabs different names (e.g. `Alice` / `Bob`) so you can tell
  them apart in the room list and waiting room.
- **Server** — leave it as `ws://localhost:8787` (the default already matches the server above).

Press **Connect** in both tabs.

## 4. Create a room in one tab, join it from the other

- Tab A: **Create room**, give it a name, leave the password off for the first try, **Create**.
- Tab B: you should see Tab A's room appear in the list within a few seconds (the list re-fetches
  automatically; no manual refresh button). Select it, **Join**.
- Both tabs now show the same waiting room, live: the roster, ready flags, and the host crown all
  update in each tab as the other one changes them — that's the two-tab proof that this isn't
  fake data.

Try toggling **Ready** in Tab B and watch it update in Tab A without touching Tab A at all. Try
**Leave** in Tab A (the host) — Tab B should pick up host automatically (`hostAutoMigrate`) and
the room list should show Tab B as the new host's name shortly after.

### Password-protected rooms

Tick the password checkbox when creating a room and set one. The other tab will be asked for it
on Join. Worth knowing: like a real Steam lobby, there's no server-side password enforcement —
the room's other settings (mode, region, etc.) are visible to anyone browsing the list the moment
it's created, same as the password check itself, which happens on the joiner's own machine before
it calls `joinRoom`. It keeps casual strangers out; it is not security. (See the comment at the
top of `src/net/lobbySource.ts` if you want the full reasoning.)

## Dev shortcuts — the fast version of all of the above

Everything in steps 3–4 is eight menu presses per tab, and you do it again after every code
change. These keys skip it. **They only exist in a dev build** (`isDevMode()` — an unpackaged
electron/steam run, or a vite dev server); a packaged game has none of them.

| Key    | Where              | What it does                                                                                                                                                                                                                        |
| ------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F5** | title screen       | Connect to `ws://localhost:8787` and **be in a room**: join the newest one that will take you, or open one if there is none. Press it in both tabs and they are in the same room. (F5 anywhere else is still the browser's reload.) |
| **F6** | anywhere in a room | Take every remaining decision — ready up, pick a character, fill the empty side with a CPU, choose a venue — and start the match. Press it again to cancel. Each tab drives its own seat, so press it in both.                      |
| **F1** | in a match         | Step mode on/off. Off by default; on, the match stops between frames.                                                                                                                                                               |
| **F2** | in a match         | Run exactly one frame (and turn step mode on if it was off).                                                                                                                                                                        |
| **F3** | in a match         | Save the live frame into the dev state box.                                                                                                                                                                                         |
| **F4** | in a match         | Load whatever is in that box — including hand-edited numbers.                                                                                                                                                                       |
| **F7** | in a match         | Arm/disarm the per-frame full-state stream (see below). Each tab arms its own — not the host's alone, unlike F1–F4.                                                                                                                 |
| **F9** | anywhere           | The dev panel: the netplay readout (last packet sent and received, the tuning, who is still answering) and the state box itself, which is an editable textarea backed by localStorage.                                              |

**Online, F1–F4 are the host's alone** and travel on the reliable channel: the host presses, every
machine obeys. A guest pressing them does nothing, deliberately — each of those keys decides what
frame the match is on, and that is one machine's decision in the same way the seed is.

The combination is the point: **F5 · F6 · F4 · F2** is "get online, get into a match, load the
frame I am arguing with, and run one frame of it" — on two tabs at once, in about four seconds. Add
**F3** before it and **F2** again after loading to compare: step to the frame you suspect, F3 to
mark it, F4 to reload it (on both tabs, since F4 is a broadcast), F2 to re-run it, and see whether
the result differs from what actually happened the first time.

### The full-state stream (F7) — for when the hash alone isn't enough

The state hash below (in "While a match is running") already names _which frame_ two machines
disagree on. It cannot say _which field_ — a hash collapses the whole state to one number on
purpose, so a hash mismatch is where the manual F3/F4/F2 dance above usually starts. **F7** skips
that: armed, each tab ships its own whole state to the other every single frame (dev-only, and off
by default even in a dev build — this is real bandwidth a shipped match must never pay, see
`src/net/stateVerify.ts`), and the F9 panel's `verify:` line names the exact field the moment two
tabs' states differ — `MISMATCH @4102 $.ball.x: mine 1.001 · theirs 1.002` — instead of only the
frame. Arm it on both tabs before the frame you're chasing; `off` / `armed, no data yet` / `OK @n`
are the other three things the line can say.

### While a match is running

The host republishes the input delay and the prediction window every five seconds, on the reliable
channel, naming the frame the numbers take effect on; every other machine answers. That answer is
also the **liveness check**: a machine that stops answering for ~12 s is declared gone, its paddle
stops being waited for, and the others see "X lost connection" and carry on. Watch it happen in
the F9 panel's `alive:` line, or force it with the control page's `freeze` on one peer — a frozen
tab is exactly the case that used to leave everybody waiting forever.

The same pulse carries the host's **state hash**, so a desync names its frame instead of being
argued about: the panel's `state:` line reads `in sync` or `DESYNC @4102`, and the match says so on
screen. Compared at the frame the host named, not on arrival — the machines are a few frames apart
by construction.

The F9 panel's command menu can also move those numbers while you watch: **Netplay → Input delay
±1 / Rollback frames ±1**, on the host only. The change is announced with the frame it applies to
and lands about a second later on every machine at once — the `tuning:` line names that frame.

### When the match stops moving and nothing says why

A match can stop for reasons no single machine considers an error — everybody politely waiting for
somebody else is, to each of them, the netcode working. So there is a watchdog on the one fact that
means it has really stopped: **a frame the loop wanted to run and would not, for longer than
1.5 s** (`netDiag.STALL_STUCK_MS`). When it trips, the console gets one block, and _then_ the match
repairs itself:

```
[netdiag] +48.2s STUCK
  frame 2891 · self peer-2 · host peer-1
  waiting on: seat 1 (peer-1, sent to 2879, 12 behind)
  delay 0, rollback 0, my head 2891, live frame 2891, advantage 1.4
  heads: peer-1=2879 peer-2=2891
  peer-1 sees: peer-1=2879 peer-2=2884
  rtt: peer-1=41ms
  inputs 2890: s0=1,-2 s1=0,0
  inputs 2891: s0=-1,0 s1=·          ← the hole
  inputs 2892: —
  state 2890 (hash 118…): {"tick":2890,"ball":{…
  state 2891 (hash 214…): {"tick":2891,"ball":{…
[netdiag] +48.2s RESYNC stuck → forced every machine onto frame 2884
```

Read it in this order: **`waiting on`** names the seat and the machine that owes it, and how far
behind that machine is. A peer several frames back is a slow or stalled _sender_ and the fault is on
their machine; a peer whose head is already past the frame has sent it and it was lost or is still
in flight, so the fault is on the wire. **`heads` vs `X sees`** is the same question from the other
end — a peer whose row is stale about a _third_ machine is a different fault from one that has
stopped hearing you. Then the two input rows either side of the hole, and the two states, which is
what a divergence would show up in.

The repair is a **forced resync**: the host publishes its newest confirmed frame as a checkpoint and
re-founds its own input timeline on it, so every machine — the host included — lands on the same
frame with the same input schedule. It is the same hard jump a pause performs, which is why pressing
pause and then resume used to get a stuck match going again by hand; that is now automatic. A guest
that gets stuck _asks_ the host to do it rather than jumping by itself, because a machine that
re-founds its own timeline alone is how the deadlock is created rather than repaired.

It is rate-limited to one every five seconds (`RESYNC_COOLDOWN_MS`), so a repair that did not work
shows up as a **series** of `RESYNC` lines — which is the evidence that the fault is not one lost
packet. A healthy match prints none of this at all.

**Zero input delay is not a bug fix.** With `delay 0` and no prediction (`rollback 0`) a frame
cannot be simulated until the other machine's input for that very frame has arrived, so the match
advances at one frame per round trip — 30 fps on a 33 ms link, 10 fps on a 100 ms one — and every
jitter spike is a visible stop. That is delay-based lockstep working as designed, not a stall, and
the watchdog will (correctly) leave it alone until it crosses 1.5 s. If zero delay is what you want,
raise the **prediction** window with it.

## What's real here, and what's still a stub

- Room list, create, join, leave, ready flags, host migration: real, server-round-tripped.
- **Ping** next to each member: not shown yet (`—`/`…`) — it needs an actual peer connection to
  measure, which doesn't exist until a match starts. Nothing to fix here yet; it's next work.
- **Room visibility** (Public/Friends/Private): accepted by the create form but not enforced yet
  — only the password lock actually gates a join. Same gap the old fake data had.

## Troubleshooting

- **"cannot reach ws://localhost:8787"** — the dev server (step 1) isn't running, or it's on a
  different port. Check the terminal it's running in for the actual port/host it bound to.
- **Testing across two different machines on a LAN** — use the server machine's LAN IP instead of
  `localhost` in the Server field (`ws://192.168.x.x:8787`), and start the server with
  `--host 0.0.0.0` so it accepts non-loopback connections. One thing to know: `shell-web` serves
  the game over **https**, and browsers block a plain **ws://** connection from an https page as
  "mixed content" — except loopback addresses (`localhost`/`127.0.0.1`) are specifically exempted.
  Two tabs on the same machine work with no extra steps; a _second physical machine_ opening
  `https://<your-lan-ip>:5173` and then trying to reach a plain `ws://` server will likely be
  blocked by the browser. If you hit that, it's a browser security feature, not a bug in either
  package.
- **Port 5173 already in use** — vite just picks the next free port and prints it; check the
  actual URL it printed.

## Whole matches on a bad network, in a test

`test/matchLab.test.ts` plays complete Pong matches — real `PongGame`, real `MatchSession` and
`MatchRunner` on every machine — on virtual time over a simulated datagram link with latency,
jitter, loss, reordering and duplicates, and checks on every frame that the machines agree, that
what they agree on is what the players' real inputs produce, and that every goal was presented
once. A minute of match takes a fraction of a second. Reach for it before two windows whenever the
question is "does this still stay in sync when…": change the preset, the tuning or the roster in
the test and run it. How the simulator works: [libs/netkit/netplay/docs/LAB.md](../../../libs/netkit/netplay/docs/LAB.md).

```bash
pnpm --filter multiplay-template exec vitest run test/matchLab.test.ts
```

## No browser handy? There's a headless equivalent

`test/lobbySource.test.ts` (in this package) spins up the exact same dev server as a real child
process and drives two independent connections through it — the automated equivalent of the two
tabs above, useful for a fast repro without opening a browser at all:

```bash
pnpm --filter multiplay-template exec vitest run test/lobbySource.test.ts
```
