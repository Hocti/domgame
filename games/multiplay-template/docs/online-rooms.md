# Online rooms — playing over the internet with no game server

The `online` row on the Connect panel. It is the one way a **browser build** can open a room for
somebody on another network, and it needs nothing running except a small HTTP service that any
serverless platform can host.

## What happens

| Step        | Who           | What                                                                                                                                                                     |
| ----------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Open a room | host          | The host's own page starts the room server (`@domgame-netkit/netlobby`'s `ServerHub`) and lists the room on the signalling server.                                       |
| Browse      | player        | Reads the room list over HTTP.                                                                                                                                           |
| Join        | player → host | The player leaves a WebRTC offer on the signalling server; the host collects it (it asks every 2.5 s while the room is open), answers, and the two connect **directly**. |
| Play        | everyone      | Lobby traffic goes player ↔ host. Match input goes player ↔ player where a direct path exists, through the host where it does not.                                       |

**Web and PWA builds only.** A Steam build has no `online` row and plays through Steam lobbies;
packaged, it skips the Connect panel altogether (`skipsTransportPanel` in `src/app.ts`).

**One server, many games.** A room is listed under `ONLINE_ROOM_GAME`, which is
`DIRECTORY_GAME_ID` plus package.json's `version`, so a build lists only rooms of its own game and
its own version. Bump `version` with every deploy; a fork must change `DIRECTORY_GAME_ID`.

The signalling server (`libs/netkit/netsignal`) carries no game traffic and holds no connection. A room
that is full or in a match costs it one request every 30 s.

## Where it is set

| What                            | Where                                                                |
| ------------------------------- | -------------------------------------------------------------------- |
| The default signalling server   | `SIGNAL_SERVER` in `src/identity.ts`                                 |
| Which rooms are "this game's"   | `ONLINE_ROOM_GAME` in `src/identity.ts`: `DIRECTORY_GAME_ID@version` |
| A player's own choice of server | Connection details, kept in `settings.online.signalUrl`              |
| A player's own TURN server      | Connection details, kept in `settings.online.turn`                   |
| What each failure says          | `explainFailure` in `src/screens/manualConnect.ts`                   |
| The connection itself           | `connect('online', …)` in `src/net/transport.ts` → `P2pLobby`        |
| STUN servers (Google's)         | `STUN` in `src/net/transport.ts`                                     |

Past `connect` nothing knows which transport this is: the room list, the waiting room, character
select and the match read a `NetSource`, as they do for every other row.

## What differs from a relay server

- **The host is the room.** When the host leaves or closes the tab, the room ends for everyone
  (`caps.hostAutoMigrate` and `caps.transferHost` are false, so the room panel offers no
  hand-over and a mid-match host loss ends the match).
- **TURN is the player's own.** A player who cannot reach the host directly — a symmetric NAT,
  some mobile and office networks — is told a TURN server is needed (`peer_unreachable`) and
  offered the place to enter one. One of the two having it is enough. Two guests who cannot
  reach each other still play without: the host relays between them.
- **A vanished host stays listed for up to 90 s.** Joining that row fails when the offer times out.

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
build, not `localhost`. A room that is listed can send invites too (waiting room → Invite a friend).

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
the other connects and is walked into it. The automated cover is
`libs/netkit/netlobby/test/p2p.test.ts` (the lobby, with fake peer connections) and
`libs/netkit/netlobby/test/p2pSignal.test.ts` (the same lobby over a real `@domgame-netkit/netsignal` server).
