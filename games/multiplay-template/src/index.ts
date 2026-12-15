// Entry point of the game template. A shell mounts the game by calling mountGame().
//
// To fork into your own game, edit src/identity.ts (and package.json's "game" object), then
// replace the game-specific parts:
//   - src/game/**            pure match logic + pixi renderer + input adapter
//   - src/screens/Rule|Lobby|Game|Result   the game-flow screens
// The reusable template infra stays: input.ts, store/, audio/, components/,
// screens/TitleScreen + MainMenu + SettingsPanel, app.ts (nav).

import { UIMaster } from 'domgameui';
import { ControlWrap } from 'controlwrap';
import { audio } from './audio/AudioBus';
import { runStartup } from './startup';
import { initGameI18n } from './i18n';
import { initInput } from './input';
import { initVideo, frameDue } from './video';
import { startFrameLoop, hiddenNow } from './clock';
import { boot } from './app';
import { enforceSteamOwnership } from './steam';
import { initDebugOverlay, debugOverlayFrame } from './debugOverlay'; // dev panel (F9)
import { initDevMenu } from './devMenu'; // its commands, shared with the electron dev menu bar
import { initDevFlow } from './devFlow'; // dev shortcuts: F5 straight online, F6 straight into a match
import { initGameRoomPanel, roomPanelFrame } from './net/roomPanel'; // the in-room panel + voice chat (`info`)
import { initSteamInviteJoin } from './net/steamInvite';
import { isDevMode } from './devMode';
import './components';
import './screens';

/**
 * Mount the game. Asynchronous for exactly one reason: nothing is put on screen until the
 * runtime asset index is **complete** — see `startup.ts` and root AGENTS.md #21. The Steam
 * snapshot is asked for in the same breath, so the two round trips overlap.
 *
 * Everything after the await is synchronous, and every asset query from here on is too.
 */
export async function mountGame(container: HTMLDivElement): Promise<void> {
	initGameI18n(); // synchronous — every locale is compiled in; must precede the first render
	const { steam } = await runStartup();
	audio.init(); // synchronous now: the index it reads is already in
	initInput();
	const uim = UIMaster.create(container);
	initVideo();
	const cw = ControlWrap.getInstance();
	if (isDevMode()) {
		initDebugOverlay();
		initDevMenu(); // after the panel exists — it hands the panel its commands
		initDevFlow();
	}
	// Not a bare requestAnimationFrame: a hidden tab gets none, and a networked peer that stops
	// running stops sending, which stalls every other machine. See `clock.ts`.
	startFrameLoop((now: number) => {
		// Frame cap (electron display settings; uncapped everywhere else). Skipping the whole
		// tick also skips input polling, which is what a frame cap should do — GameScreen's
		// accumulator is fed real elapsed time, so the match runs at the same speed regardless.
		// It is a *display* cap, so it does not apply to a hidden tab, which draws nothing and
		// must keep simulating at full rate for everyone else's sake.
		if (!hiddenNow() && !frameDue(now)) return;
		// When a menu/panel has focus (incl. the pause menu) only UI input is processed —
		// the game is not driven. Only the running, unpaused GameScreen asks for full input.
		const ips = cw.update(!uim.wantGameInput());
		debugOverlayFrame(ips); // TEMP: reuses this frame's result — update() must run once
		// Before `frameUpdate`, and reading the raw system channel rather than a cursor: `info`
		// is a tap *or* a hold, and only the raw press stream can tell those apart in time.
		roomPanelFrame(ips.system);
		uim.frameUpdate(ips);
	});
	boot(uim);
	initGameRoomPanel(); // after boot: it opens a panel, so it needs a live UIMaster
	initSteamInviteJoin();
	// The ownership gate, on the snapshot `runStartup` already has. After boot, not before: its
	// alert needs a UIMaster to live in. A no-op outside the steam shell, and on Valve's dev appid.
	void enforceSteamOwnership(steam);
}
