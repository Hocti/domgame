// game2 — a single-player game. This milestone is the main menu (localised, with a staggered
// float-in and a per-option background tint), a settings menu that opens and closes with an
// ani-lib transition, and a control-hint bar that live-adapts its glyphs to whatever input
// device the player last touched (keyboard caps ↔ Xbox / PlayStation / Switch buttons).
// See MainMenu.ts + SettingsPanel.ts + ControlHintBar.ts + deviceWatch.ts.
//
// A shell mounts the game by calling mountGame(); every game in the monorepo exports the
// same signature so shells stay game-agnostic (selected via the GAME env var).
import { UIMaster } from 'domgameui';
import { ControlWrap } from 'controlwrap';
import { loadAssets } from 'platform_env';
import { initGameI18n } from './i18n';
import { initInput } from './input';
import { initVideo, frameDue } from './video';
import { startDeviceWatch, pollDevices } from './deviceWatch';
import { createControlHints } from './ControlHintBar';
import { createBackground } from './Background';
import './components';
import './MainMenu';

export async function mountGame(container: HTMLDivElement): Promise<void> {
	initGameI18n(); // synchronous — every locale is compiled in; must precede the first render
	// Root AGENTS.md #21: the runtime asset index is complete before anything is on screen —
	// in every game, whether or not it loads an asset today. `assets()` is synchronous after this.
	await loadAssets();
	initInput();
	initVideo();
	startDeviceWatch();

	const uim = UIMaster.create(container);
	const cw = ControlWrap.getInstance();

	void uim.showBG(createBackground() as never); // the tinted backdrop the menu re-colours

	const hint = createControlHints();
	void uim.showFG(hint as never); // bottom control legend in the fg layer
	hint.show();
	void uim.showMain(document.createElement('g2-mainmenu') as never);

	const loop = (now: number) => {
		requestAnimationFrame(loop);
		if (!frameDue(now)) return; // frame cap (electron display settings; uncapped on web)
		pollDevices(); // catch gamepad button/stick edges → may flip the hint device
		// Menu-only: no game screen wants full input, so this is UI input every frame.
		uim.frameUpdate(cw.update(!uim.wantGameInput()));
	};
	loop(performance.now());
}
