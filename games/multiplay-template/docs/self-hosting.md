# Hosting your own game, and the three ways in

The online menu used to ask one question — "which server?" — and every answer led to a room list.
That is still true of Steam and of a relay, and it is no longer true of the two arrangements a
player is most likely to actually use: **running the game on their own machine**, and **being given
an address by a friend**.

This document is the map of what happens in each case, and where the code for it lives. For the
directory service itself — its wire protocol, deployment and storage — see
[`libs/netkit/netdir/README.md`](../../../libs/netkit/netdir/README.md).

---

## The four rows on the transport panel

`src/net/transport.ts` → `transports()`. Every row is one of four arrangements, and there are only
four:

| row                | who holds the rooms                                   | opens                  |
| ------------------ | ----------------------------------------------------- | ---------------------- |
| **Steam**          | Steam                                                 | connects straight away |
| **Host a game**    | _this machine_                                        | `HostDetailPanel`      |
| **Join a game**    | somebody else's server, at an address you type        | `ConnectPanel`         |
| **Room directory** | nobody — it lists addresses of rooms hosted elsewhere | `DirectoryPanel`       |

Plus two developer rows (`Simulated Steam`, `Online (relay only)`), which are the same connection
as _Join a game_ with one variable changed each — see the comments on them.

**Host a game is hidden outside an Electron shell**, not locked: a browser tab has no runtime that
can listen on a socket, so it is not a feature that build will one day gain. Same reasoning as
Steam being hidden outside the Steam shell.

---

## 1. Hosting

`HostDetailPanel` → `transport.hostGame()` → `platform_env.hostLobby()` →
`electron_shell/src/lobbyServer.ts` → `@domgame-netkit/netlobby`'s `createNetlobbyServer({ maxRooms: 1 })`.

Four things are decided on that panel that exist nowhere else in the game:

**Will you play, or only serve?** Asked first, before anything starts, because the two answers want
opposite lifetimes (`HostingMode` in `net/transport.ts`):

| Mode             | Server                         | Host is     | Server stops when                                                              |
| ---------------- | ------------------------------ | ----------- | ------------------------------------------------------------------------------ |
| `play` (default) | `maxRooms: 1`, the host's room | in the room | the host leaves the room or disconnects — it runs in their process, so it must |
| `server`         | relay, any number of rooms     | in no room  | the host picks **Stop server** on the Connect panel, or quits the game         |

`play` therefore offers no host hand-over (`canHandOverHost`): the room ends with its host whoever
holds the title, and "give the room to Bob" would promise Bob a room about to vanish. Leaving asks
only "close for everyone / cancel", and lands the host on the main menu. `server` is for lending a
machine to people who may never see its owner play: whoever arrives first opens a room from the
ordinary room list and decides its password, mode and level, so those rows are not on the panel. A
`server` listing on a directory carries `data.kind = 'server'`, and joining it opens that server's
room list instead of walking into whichever room happens to be on it.

The rest of this section describes `play`.

**One room, enforced by the server.** The server is started with `maxRooms: 1`, so it carries this
player's match and nothing else. The cap lives in `@domgame-netkit/netlobby`'s `RoomDirectory` rather than in this
UI because the UI constrains only the copy of the game it ships with, and the socket is open to
anything that can reach the port — with the cap, a stranger who connects can join the room that is
there and cannot open another beside it. The slot frees when the room empties, so a host who left
can host again without restarting.

Because there is exactly one room, **there is no room list**: hosting lands in the waiting room,
and joining walks straight into the room (see §2).

**Who can reach you.** Loopback-only is the default — two copies of the game on one desk, and no
firewall prompt. "Let other machines connect" widens the bind to `0.0.0.0`.

**How anyone learns your address.** Either you tell them, or the room goes on a directory. Not
listing is the default, because the quiet option should be the one you get by not deciding.

### The address to give out is not the URL the server reports

Binding widely produces `ws://0.0.0.0:54123`, which is a correct bind and a useless instruction. So
`LobbyServerStatus` carries **two** strings: `url` (what this machine connects to) and `lanUrl`
(this machine's own address on the network, or null when loopback-only). `lanUrl` is what
`transport.shareableServerUrl()` returns and what the waiting room prints.

Without a directory, that line in the waiting room **is** the invitation — it is the only place the
address appears, which is why it sits on the screen the host is already sitting on rather than in a
dialog they dismissed before anyone needed it.

### Listing on a directory

`src/net/roomDirectory.ts` owns the whole lifecycle: `announceRoom()` on start,
`stopAnnouncing()` on disconnect, and in between the listing **follows the room** it was given
(`AnnounceOpts.room`) — head count, name, lock and lobby/playing are pushed to the directory the
moment the room's members or data change, not on the next heartbeat.

- **`DIRECTORY_GAME_ID` (in `src/identity.ts`) must change in a fork.** One directory serves many games and filters on
  that string verbatim; leaving the template's id in place puts your rooms in the same list as
  every other fork of it.
- **Only the port is announced, never a host.** The directory fills in where the announcement came
  from — the one address a machine behind a home router cannot discover for itself.
- **Listing implies a wide bind**, and the panel enforces that: a room advertised at an address
  nobody outside this machine can reach costs every browsing player a failed connection to find out.
- **A failing heartbeat is not a match failure.** `RoomListing.refresh()` never throws; everyone
  already in the room is unaffected, and the waiting room shows "not answering right now".
- **The listing dies with the connection.** `transport.disconnect()` drops it, because a room
  advertised at an address nobody is listening on is worse than an unlisted one.

---

## 2. Joining by address

`ConnectPanel` connects, then asks one question — **how many rooms does this server have?**
(`ConnectPanel.enter()`, using `onlyRoom()` from `screens/joinRoom.ts`.)

| rooms     | what happens     | because                                                                                                           |
| --------- | ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| exactly 1 | walk straight in | a host's server carries one match, and a list with one row on it is two presses everybody makes in the same order |
| 0 or many | the room list    | an ordinary relay, or a host between rooms                                                                        |

This is also the only path on which a **password can be asked for without a room list to press a
row on** — which is why the prompt had to move out of `RoomListScreen` in the first place.

---

## 3. Browsing a directory

`DirectoryPanel` → `transport.browseDirectory()` → `net/dirSource.ts`.

`DirSource` is a `NetSource` that answers "what rooms exist" and almost nothing else — no member
list (it has never been in the room), no ping, and `caps.createRoom: false`, which is what locks
[Create room] on the room list.

**The one unusual thing it does is worth knowing about before editing anything nearby:**
`DirSource.joinRoom()` **changes which server the app is connected to**. The directory hands back an
address; joining opens a connection to _that_ machine and enters its single room, and by the time
the promise resolves `netSource()` is a `LobbySource` and the `DirSource` has been disposed.

That is why `RoomListScreen` needs no idea any of it happened, and why the handoff is _injected_
by `transport.browseDirectory()` rather than reached for from inside `dirSource.ts` — which would
be an import cycle and a second place that owns `live`.

The new connection is built completely before the old source is dropped, so a host that quit a
minute ago leaves the player on the room list with an error rather than on nothing at all.

---

## The one join path

`src/screens/joinRoom.ts` — `joinRoom(src, room)` — is used by all three routes above. It owns the
password prompt, the retries and every refusal message, so the three cannot drift.

- A **cancelled** prompt is not a failure. Nothing is shown; the player changed their mind.
- A **wrong** password re-asks, up to three times. Getting it wrong is the expected outcome of
  typing a password, and a flow that punished it by making you find the room again is one nobody
  uses twice.
- Anything that is **not** a password problem (the room filled up while you were typing, the host
  vanished) is shown once and is not retried — re-prompting would be asking the player to solve the
  wrong problem.
- A password is typed once per join and **never stored**. `settings.online` remembers the user
  name, the server address and the directory address, and must never learn this one.
- A **banned** player (`code: 'banned'`) is told once and not re-prompted, like any other refusal.

### Before the join: an address that never answers

An unforwarded port does not refuse — it says nothing, and the OS keeps retrying for anywhere
between twenty seconds and two minutes. Two things keep that from looking like a hung game:

- **`WsLobby` gives the whole handshake 10 s** (`WsLobbyOpts.handshakeTimeoutMs`), then fails with
  a message that names the likely cause (wrong address, closed port).
- **A connection still opening can be abandoned.** `transport.cancelConnect()` disposes the
  half-open lobby and the pending `connect()` rejects with `ConnectCancelled` — which callers ignore,
  since the player chose it. `ConnectPanel.close()` calls it, so every way out of the form (Cancel,
  back, right-click, the ✕) cancels. A second `connect()` overtakes the first the same way: it
  starts with `disconnect()`, and there is only ever one live connection.

---

## Passwords and bans, held by the server

A self-hosted room can be listed on a public directory, so "only an honest client is kept out" is
no longer good enough. On netlobby's own server — every row on the transport panel except Steam —
both are now enforced by the server (`libs/netkit/netlobby`'s `RoomDirectory`), and the game picks the
path by `caps`, never by which transport it is on (`net/lobbySource.ts`).

|                 | server-held (`caps.passwords` / `caps.bans`)                                      | fallback (Steam-shaped: no password; kick without ban)     |
| --------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| password stored | in the server's memory, with the room                                             | in room data, readable by anyone who can list the room     |
| who checks it   | the server, before the join is admitted                                           | the joining client, before calling `joinRoom`              |
| a listing shows | `RoomBrief.locked` → `RoomRow.lock = 'pw'`                                        | `data.lock` → `RoomRow.lock`                               |
| a kick          | `kick(id, reason, { ban: true })`; the server refuses that identity's later joins | the id goes into `data.banned`; the host re-kicks on sight |
| a ban survives  | reconnecting, restarting, the host leaving or handing over                        | the host migrating; a steamId is already stable            |
| it ends         | when the room does                                                                | when the room does                                         |

**What the identity is.** `transport.ts` rolls a random token once (`settings.online.clientKey`)
and hands it to every `WsLobby` as `identityToken`. The server bans that token, never repeats it to
anyone, and falls back to banning the connection when a client sends none.

**Where each one stops — say this, do not oversell it:**

- **A ban is defeated by a new token.** Clearing the game's storage, another browser, or a modified
  client is a new identity. It stops a player who presses Join again or restarts; it does not stop
  someone set on getting back in. Banning by address was the alternative and was rejected: one
  address is a household, a dorm, a carrier NAT, or — behind a TLS proxy — every player at once,
  and two windows on one desk are one address too.
- **Two windows of one install share a token**, so to a ban they are one person.
- **The password crosses the wire as typed.** A self-hosted server speaks `ws://`, so anyone who can
  watch that network can read it; and the server does not rate-limit guesses — the three tries in
  `joinRoom.ts` are the client's. It keeps strangers out of a room; it is still not security, which
  is what the create panel says.
- **There is no way to change or clear a room's password once it is open.** `INetLobby` has no
  room-settings call — name and size are fixed at creation too — and the template has no screen
  for it. Close the room and open another.

---

## Testing it without another machine

```bash
# terminal 1 — a directory
cd libs/netkit/netdir && node server/main.ts --port 9000 --control    # http://localhost:9000/

# then, in the game: Host a game → tick "List on a room directory" → localhost:9000
# and in a second window: Room directory → localhost:9000
```

The control page shows every announced room, its resolved address, and how long since each host
last heartbeated — which is the fastest way to tell "my room is not listed" apart from "my room is
listed and unreachable".

`test/selfHostJourney.test.ts` is that walk with nobody at the keyboard: a real lobby server and a
real directory, a host that lists a locked room, one guest joining by address (wrong password
first), another through the directory, a match between the three, and the host leaving.

Relevant tests: `test/roomDirectory.test.ts` (the listing following its room),
`test/dirSource.test.ts` (browsing and the handoff),
`test/hostDetailPanel.test.ts` (the panel's couplings), `test/joinRoom.test.ts` (the password
flow), `test/lobbySource.test.ts` (server-held password and ban against a real server, and the
Steam-style fallback on loopback), and `libs/netkit/netdir/test/*` for the directory itself.
