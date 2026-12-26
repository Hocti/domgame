# Online rooms — playing over the internet with no game server

The `online` row on the Connect panel. It is the one way a **browser build** can open a room for
somebody on another network, and it needs nothing running except a small HTTP service that any
serverless platform can host.

## What happens

| Step        | Who           | What                                                                                                                                                                     |
| ----------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Open a room | host          | The host's own page starts the room server (`@domgame-netkit/netlobby`'s `ServerHub`) and lists the room on the signalling server.                                       |
| Browse      | player        | Reads the room list over HTTP.                                                                                                                                           |
| Join        | player → host | The player leaves a WebRTC offer on the signalling server. The host collects it and answers. WebRTC prefers a direct path and can use TURN when a relay is available. |
| Play        | everyone      | Lobby traffic goes player ↔ host. Match input goes player ↔ player where a direct path exists, through the host where it does not.                                       |

**Web and PWA builds only.** A Steam build has no `online` row and plays through Steam lobbies;
packaged, it skips the Connect panel altogether (`skipsTransportPanel` in `src/app.ts`).

**One server, many games.** A room is listed under `ONLINE_ROOM_GAME`, which is
`DIRECTORY_GAME_ID` plus package.json's `version`, so a build lists only rooms of its own game and
its own version. Bump `version` with every deploy; a fork must change `DIRECTORY_GAME_ID`.

The signalling server (`libs/netkit/netsignal`) carries no game traffic and holds no connection. A room
that is full costs it one request every 30 s.

An HTTPS game origin allowed by the signalling deployment can get short-lived TURN credentials
for its rooms. For the server-side settings, see [netsignal's optional TURN setup](../../../libs/netkit/netsignal/README.md#optional-cloudflare-realtime-turn).

## Where it is set

| What                            | Where                                                                |
| ------------------------------- | -------------------------------------------------------------------- |
| The default signalling server   | `SIGNAL_SERVER` in `src/identity.ts`                                 |
| Which rooms are "this game's"   | `ONLINE_ROOM_GAME` in `src/identity.ts`: `DIRECTORY_GAME_ID@version` |
| A player's own choice of server | Connection details, kept in `settings.online.signalUrl`              |
| A player's own TURN server      | Connection details, kept in `settings.online.turn`                   |
| What each failure says          | `explainFailure` in `src/screens/manualConnect.ts`                   |
| Room links and codes            | `src/screens/roomLink.ts`                                            |
| The connection itself           | `connect('online', …)` in `src/net/transport.ts` → `P2pLobby`        |
| STUN servers (Google's)         | `STUN` in `src/net/transport.ts`                                     |

Past `connect` nothing knows which transport this is: the room list, the waiting room, character
select and the match read a `NetSource`, as they do for every other row.

## Bringing a friend in

| Room                   | In the list | How a friend comes in                                        |
| ---------------------- | ----------- | ------------------------------------------------------------ |
| Public                 | yes         | The list, or the invite                                      |
| Public with a password | yes         | The same, then the password                                  |
| Private                | no          | The invite only                                              |
| Manual (no server)     | no          | [Manual connection](#manual-connection-no-signalling-server) |

- **The invite is the room's code.** One press of Copy invite link (Copy invite code in an Electron
  build) copies `<page>#room=<code>`, or the code alone. It is good for any number of friends and
  needs no reply. The waiting room of a private room shows it as well.
- **Opening the link** connects to the server and goes into the room (`followRoomLink`). In the room
  list, Join by room code takes the link or the code, by paste only.
- **The password is checked by the signalling server**, before it passes on anything that holds an
  address. Five wrong ones from one address close that room to it for ten minutes.
- Offered where `SourceCaps.roomCodes` is true: this transport. A Steam room is joined through
  Steam's own invites.

## When a player drops off the network

| Time without contact        | What happens                                                   |
| --------------------------- | -------------------------------------------------------------- |
| A short gap                 | The match stops and says who is missing, with the seconds left |
| Back in time                | "… is back", and the match goes on from the same frame         |
| Longer than the host's wait | The match goes on without them                                 |

The host sets the wait in the rules: 5, 10, 15, 20 or 30 s, 10 by default (`roomWait` in
`src/net/roomTuning.ts`, room data `wait`). The room keeps the player's place for the same time.

## What differs from a relay server

- **The host is the room.** A host that leaves between matches chooses who runs it from here, or
  closes it: the next host's page connects to everyone, then the room moves there. A host that
  closes the tab or loses its connection takes the room and the match with it
  (`caps.hostAutoMigrate` is false).
- **TURN is the player's own.** A player who cannot reach the host directly — a symmetric NAT,
  some mobile and office networks — is told a TURN server is needed (`peer_unreachable`) and
  offered the place to enter one. One of the two having it is enough. Two guests who cannot
  reach each other still play without: the host relays between them.
- **A vanished host stays listed for up to 90 s.** Joining that row fails when the offer times out.

## A room outlives its matches

The same on every online transport, Steam and self-hosted included:

| Rule                                                                                                                         | Where                                                         |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| A room can be joined at any time; whoever comes during a match waits in the waiting room for the next                        | `LobbySource.begin` / `reopen`                                |
| Each machine says where it is (`at`: `room` or `match`); the host freezes who is in the match when it starts (`machines`)    | `src/net/roster.ts`                                           |
| Nobody is seated by itself online. A machine where nobody joins watches                                                      | `OnlineCharSelectScreen` `arrive`, `openSlotColumn`           |
| The host starts by hand, once at least one player has joined and all who joined are ready. Alone, a CPU takes the other side | `startProblem`, `start`                                       |
| Pause › Back to the waiting room: a guest goes alone, the host ends the match for everyone; the room stays                   | `GameScreen.leaveOnline`                                      |
| Who is here, ping, kick, delay and rollback, voice, leaving, "joined / left" notes                                           | `libs/domgameui-kit/roompanel`, fed by `src/net/roomPanel.ts` |
| The host's delay and rollback are room data; absent means automatic                                                          | `src/net/roomTuning.ts`                                       |

The panel opens with CapsLock or a pad's Select everywhere, and with Tab where Tab is not already
moving between tabs. Tab is a reserved key: no player's controls can be put on it.

## Manual connection: no signalling server

For when the server is down. Connect panel → Manual connection; the panels are
[`connectpanel`](../../../libs/domgameui-kit/connectpanel/README.md), the codes netlobby's invites.

1. The host opens a room (listed nowhere) and gets an invite: a link, its QR code, or text.
2. The friend opens the link, or pastes the text under Manual connection → I have an invite, and
   gets a **reply code**.
3. They send it back, the host pastes it, and both are in the room.

One invite is for one friend, good until the host leaves the room; the friend waits up to 20
minutes. Neither may close or reload the page in between. The link starts with the address the
host is playing at, so it works only where the friend can open that address: a deployed web
build, not `localhost`.

## Running your own signalling server

```bash
# on a machine: one process, rooms in memory
node libs/netkit/netsignal/server/main.ts --port 9100 --host 0.0.0.0

# on Vercel: needs an Upstash Redis database connected to the project
cd libs/netkit/netsignal && pnpm run deploy
```

`GET <server>/api/health` answers `"store":"shared"` on a working serverless deployment. Details:
[libs/netkit/netsignal/README.md](../../../libs/netkit/netsignal/README.md).

## Testing it on one machine

```bash
node libs/netkit/netsignal/server/main.ts --port 9100
pnpm --filter shell-web dev
```

Two browser windows → Online → Online rooms → Connection details → Server `http://localhost:9100` → one creates a room,
the other connects and joins it from the list. The automated cover is
`libs/netkit/netlobby/test/p2p.test.ts` (the lobby, with fake peer connections) and
`libs/netkit/netlobby/test/p2pSignal.test.ts` (the same lobby over a real `@domgame-netkit/netsignal` server).
