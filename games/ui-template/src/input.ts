// controlwrap setup for game2 — a single-player game.
//
// Key difference from the Pong template: `preserveNavKeys: true` (the default). The arrow
// keys + Enter stay reserved as GLOBAL system UI-navigation keys and cannot be handed to a
// player mapping — exactly what's wanted here, since the menu is driven as "system UI" and
// the arrow cluster belongs to the system, never to a claimed player. (Escape is always
// reserved regardless of the flag.)
import { ControlWrap, GamepadMaster, ProfileMapping } from 'controlwrap';
import { addLocalOverrides, configureDB, configureLocalOverrides } from 'gamepad_standardizer';
import padOverrides from 'gamepad_standardizer/local_override.txt?raw';

/**
 * Remapping storage. game2's settings menu has no profile UI — one implicit slot per device
 * is enough — so each controller's mapping is saved under its own device id and re-applied
 * on the next launch (and when that pad is plugged back in).
 */
export const profiles = new ProfileMapping('game2:profiles:v1');

export function initInput(): void {
	// Bundled SDL controller DB, not the default runtime download from GitHub: a shipped game
	// should not need the network to start, and file:// blocks the fetch outright. Only
	// non-standard pads consult it. See games/multiplay-template/src/input.ts.
	configureDB({ mode: 'bundled' });

	// Same for the per-device overrides: their .txt is normally fetched at runtime, which
	// file:// blocks — inline the shipped default instead. See games/multiplay-template/src/input.ts.
	configureLocalOverrides({ includeDefault: false });
	addLocalOverrides(padOverrides);

	const cw = ControlWrap.getInstance();
	cw.wrappedInit({
		requirement: {
			direction: { dpad: true, analog: 1 },
			button: ['action'],
			ui_optional: ['cancel'],
			ui_pair: { confirm: 'action' },
		},
		defaultGamePadmapping: { action: 'a' },
		preserveNavKeys: true,
		// One player. Arrows/Enter/Esc are the system UI keys; a pad or these keys navigate.
		defaultKeyboardmappings: [
			{ up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', action: 'Space', cancel: 'ShiftLeft' },
		],
		mouse: false,
		virtual: false,
	});

	// The menu is "system UI", not a claimed player: no title screen ever sets
	// mainControllerIndex, so by default only the keyboard's reserved nav keys reach the UI
	// channel and gamepads can't move the cursor. This flag feeds EVERY controller's UI input
	// into the system/UI channel, so any keyboard or any gamepad navigates the menu.
	cw.allowMainPlayerUseAllController = true;

	applySavedMappings();
	// a pad plugged in later gets its remembered mapping too
	GamepadMaster.getInstance().addListener('add', applySavedMappings);
}

/** Persist a controller's current mapping under its device id (call after every rebind). */
export function rememberMapping(controllerIndex: number): void {
	const cw = ControlWrap.getInstance();
	const { device } = cw.getDeviceInfo(controllerIndex);
	profiles.captureFrom(cw, controllerIndex, device);
}

/** Re-apply every connected controller's saved mapping. */
export function applySavedMappings(): void {
	const cw = ControlWrap.getInstance();
	for (const idx of cw.getIndexs()) {
		const { device } = cw.getDeviceInfo(idx);
		if (profiles.get(device)) profiles.applyTo(cw, idx, device);
	}
}
