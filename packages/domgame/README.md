# @hocti/domgame

Make a gamepad-first game for the web, phones and Steam from one project. One install brings the
UI framework, input, rollback netcode, both shells and the build tooling.

```bash
npx @hocti/domgame create my-game     # asks which versions: Web / PWA, Desktop / Steam
cd my-game
npm install
npm run dev                    # https://localhost:5173
```

The new project is the multiplayer template (Pong, 2 to 4 players, local and online). Replace
`src/game/` and the gameplay screens with your game; `src/identity.ts` and the `"game"` object in
`package.json` name it.

| Command | Does |
| --- | --- |
| `domgame dev [web\|steam]` | runs the game in the current folder |
| `domgame build [web\|steam]` | production build: `dist/` (web), `dist-electron/` (steam) |
| `domgame start steam` | runs the built desktop version |

The steam version needs `electron` in the project; `create` adds them when
you choose it, with a `.env` holding `STEAM_APP_ID`. Steam itself is optional at run time: put Valve's
SDK redistributables in `steamworks_sdk/redistributable_bin/`.

Imports in a game are the libraries' own names (`domgameui`, `controlwrap`,
`@domgame-netkit/netplay`, `platform_env`, …); `@hocti/domgame` resolves them, so the project lists no
other framework dependency. Installers for the desktop version are not built from here yet: the
workspace's own `shell-steam` does that. Source: <https://github.com/Hocti/domgame>.
