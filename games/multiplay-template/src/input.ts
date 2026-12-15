// controlwrap setup + control-profile persistence.
// The `requirement` / default mappings below are the game's input scheme — a fork edits this.
import { ControlWrap, ControllerId, GamepadMaster, ProfileMapping, type mappingGroup } from 'controlwrap';
import { addLocalOverrides, configureDB, configureLocalOverrides } from 'gamepad_standardizer';
import { notifyHintsChanged } from 'domgameui';
import padOverrides from 'gamepad_standardizer/local_override.txt?raw';
import { settings, MAX_KEYBOARD_PLAYERS } from './store/settings';
import { logLabel, storageKey } from './identity';

// v2: the play buttons were renamed (flap/cancel → boost/brake), and a stored v1 profile would
// have applied a mapping under the old names — leaving the player with no boost key at all.
export const profiles = new ProfileMapping(storageKey('profiles:v2'));

// There were once four more mappings here — LB/RB/LT/RT and F1–F4, "add/remove a lobby CPU".
// They are gone, and not replaced. A global hotkey is the wrong shape for that job: it is
// invisible (nothing on screen is the thing you are pressing), it belongs to no seat, and it was
// never wired to anything a player could reach with a cursor. The roster is now edited where it is
// drawn — confirm on an empty seat column adds a CPU, cancel on a CPU column removes it — and the
// only navigation key involved is LB/RB (`prevTab`/`nextTab`, already declared below), which moves
// the cursor between columns and presses nothing. See `screens/OnlineCharSelectScreen.ts`.

/**
 * The two play buttons, in the order the Controls panel lists them. A paddle has no attack —
 * what it has is the post-hit window (see game/PongGame), where `boost` sends the ball away
 * faster and `brake` slows it down. They are also the game's confirm / cancel (`ui_pair`
 * below), so a player who has remapped them drives the menus with the same two keys.
 */
export const PLAY_BUTTONS = ['boost', 'brake'] as const;
export type PlayButton = (typeof PLAY_BUTTONS)[number];

/**
 * Up to four players share one keyboard, each on a distinct cluster (left→right on the board):
 *   P1 WASD · P2 IJKL · P3 arrows · P4 numpad — so the four "up" keys are W, I, ↑ and Numpad8.
 * Each cluster's two action keys sit just right of its direction keys (F/G, ;/'), so the reach
 * is the same for every seat: `boost` speeds the ball up, `brake` slows it down (see
 * PLAY_BUTTONS), and the pair doubles as the menu's confirm / cancel.
 *
 * `prevTab` / `nextTab` are a pad's LB/RB: they walk the character-select seat row. They have to be
 * *mapped*, because controlwrap's fixed menu keys are only live while one person is driving the UI
 * (`UIInputMode.single`), and character select is `multi`. Not Tab: that key belongs to nobody, it
 * opens the list of players in an online room (`reservedKeys` below).
 *
 * These are also the factory profiles (see registerDefaults below), which is why the table is
 * up here rather than inline in wrappedInit.
 */
export const KEYBOARD_CLUSTERS: mappingGroup[] = [
	{
		up: 'KeyW',
		down: 'KeyS',
		left: 'KeyA',
		right: 'KeyD',
		boost: 'KeyF',
		brake: 'KeyG',
		prevTab: 'KeyQ',
		nextTab: 'KeyE',
	},
	{
		up: 'KeyI',
		down: 'KeyK',
		left: 'KeyJ',
		right: 'KeyL',
		boost: 'Semicolon',
		brake: 'Quote',
		prevTab: 'KeyU',
		nextTab: 'KeyO',
	},
	{
		up: 'ArrowUp',
		down: 'ArrowDown',
		left: 'ArrowLeft',
		right: 'ArrowRight',
		boost: 'Slash',
		brake: 'Period',
		prevTab: 'Comma',
		nextTab: 'ShiftRight',
	},
	{
		up: 'Numpad8',
		down: 'Numpad2',
		left: 'Numpad4',
		right: 'Numpad6',
		boost: 'Numpad0',
		brake: 'NumpadDecimal',
		prevTab: 'Numpad7',
		nextTab: 'Numpad9',
	},
];

const GAMEPAD_MAPPING: mappingGroup = { boost: 'a', brake: 'b' };

/** controlwrap reports one device string for every keyboard seat — they are one keyboard. */
export const KEYBOARD_DEVICE = 'keyboard';
/** Factory profile names are `${prefix}${seat}`; the panel offers them per seat. */
export const KEYBOARD_PROFILE_PREFIX = 'Keyboard ';

export function initInput(): void {
	// Read the SDL controller DB from the copy bundled in gamepad_standardizer instead of the
	// default, which downloads it from GitHub at runtime. A shipped game should not depend on
	// a network round-trip to start, and the electron shells load the page over file://, where
	// Chromium blocks fetch() from the opaque origin — so that download could never succeed
	// there anyway. Only *non-standard* pads consult this DB; a pad reporting
	// `mapping: 'standard'` never reaches it.
	configureDB({ mode: 'bundled' });

	// The per-device overrides (pads the *browser* maps wrongly) normally come from a .txt
	// fetched at runtime — blocked over file:// for the same reason as above. So drop the
	// fetched default and hand the library the very same file, inlined at build time.
	configureLocalOverrides({ includeDefault: false });
	addLocalOverrides(padOverrides);

	const cw = ControlWrap.getInstance();
	cw.wrappedInit({
		requirement: {
			direction: { dpad: true, analog: 1 },
			button: [...PLAY_BUTTONS],
			// LB/RB. Menu keys, not game buttons: they switch settings tabs and walk the
			// character-select seat row, and `optional` so a pad without shoulders still satisfies
			// the requirement.
			ui_optional: ['prevTab', 'nextTab'],
			// One key, two jobs: the play buttons *are* confirm and cancel, so `cancel` is not a
			// mapping of its own (it would be a second key for the same finger) and the menus
			// follow whatever the player rebinds boost/brake to.
			ui_pair: { confirm: 'boost', cancel: 'brake' },
		},
		// A/B are already the pad's confirm/cancel, so boost/brake land there too.
		defaultGamePadmapping: GAMEPAD_MAPPING,
		// Free the arrow keys + Enter from their default "keyboard-0 global UI-nav" reservation
		// so we can give a player the arrow cluster on keyboard 2. (Escape stays reserved always.)
		preserveNavKeys: false,
		reservedKeys: ['Tab'],
		defaultKeyboardmappings: KEYBOARD_CLUSTERS,
		mouse: false,
		virtual: true, // VirtualPad UI decides whether it actually shows
	});

	// The same four clusters, as profiles the player can load onto any seat — and cannot
	// delete, so a mangled mapping is always one "Load profile" away from being right again.
	profiles.registerDefaults(
		KEYBOARD_CLUSTERS.map((mapping, i) => ({
			name: `${KEYBOARD_PROFILE_PREFIX}${i + 1}`,
			device: KEYBOARD_DEVICE,
			xinput: false,
			mapping,
		}))
	);

	// How many players share the keyboard. One by default — extra seats on one keyboard are
	// prone to ghosting, so the player opts in from the Controls tab (which warns about it).
	cw.setPlayerCountFromKeyboard(clampKeyboardPlayers(settings.get().controls.keyboardPlayers));

	// Which *kind* of device was used last, so the UI can dress itself to match (the settings
	// tab bar shows Tab for a keyboard, LB/RB for a pad). controlwrap already tracks the last
	// input index for its own layout switching; this turns that into a subscribable fact.
	cw.addListener('changeLastInputIndex', (e: { index?: number }) => {
		const idx = e?.index ?? -1;
		if (idx < 0) return;
		if (ControllerId.isKeyboard(idx)) {
			setDeviceKind('keyboard');
			markKeyboardUsed();
		} else {
			setDeviceKind('gamepad');
		}
	});

	applyLastProfiles();
	applySavedMappings(); // …and then whatever was rebound on top of them — see saveMapping
	// late-plugged gamepads get their remembered profile too
	GamepadMaster.getInstance().addListener('add', () => {
		applyLastProfiles();
		applySavedMappings();
		notifyHintsChanged(); // a newly-plugged pad may change which family the hints show
	});
}

//keyboard seats=================================================================

export function clampKeyboardPlayers(n: number): number {
	return Math.min(MAX_KEYBOARD_PLAYERS, Math.max(1, Math.round(n) || 1));
}

/**
 * Change how many players share the keyboard, live (controlwrap emits add/remove for the
 * seats, so the Controls tab's device list follows immediately). Seat 1 always exists.
 */
export function setKeyboardPlayers(n: number): void {
	const count = clampKeyboardPlayers(n);
	settings.set({ controls: { keyboardPlayers: count } });
	ControlWrap.getInstance().setPlayerCountFromKeyboard(count);
	// A seat that has just appeared starts on the shipped cluster, which is not what that seat was
	// left on the last time it existed. Same two steps as the boot, for the same reason: the panel
	// that raised the count draws the new column immediately, and it must not show defaults the
	// player would then find replaced on the next launch.
	applyLastProfiles();
	applySavedMappings();
}

//which kind of device is in use=================================================

export type DeviceKind = 'keyboard' | 'gamepad';

let deviceKind: DeviceKind = 'keyboard';
const deviceListeners = new Set<(k: DeviceKind) => void>();

function setDeviceKind(kind: DeviceKind): void {
	if (kind === deviceKind) return;
	deviceKind = kind;
	for (const cb of deviceListeners) cb(kind);
}

/** The kind of controller the player last pressed something on. */
export function lastDeviceKind(): DeviceKind {
	return deviceKind;
}

/** Subscribe to keyboard ↔ gamepad switches. Returns an unsubscribe function. */
export function onDeviceKindChange(cb: (k: DeviceKind) => void): () => void {
	deviceListeners.add(cb);
	return () => {
		deviceListeners.delete(cb);
	};
}

//has a keyboard ever been used?=================================================
// A phone or tablet gets no keyboard rows in the settings: the player has no keys to remap and
// the seat count is meaningless there. But "is a touch device" is not "has no keyboard" — a
// bluetooth keyboard paired with a tablet is a real keyboard, and one press on it is proof
// enough. From that press on, the keyboard settings are offered for the rest of the run.
//
// Deliberately not persisted: the fact it records is "there is a keyboard attached *now*", and
// a keyboard left at home must not keep the rows alive on the next launch. One press brings
// them back.

let keyboardUsed = false;
const keyboardUsedListeners = new Set<() => void>();

function markKeyboardUsed(): void {
	if (keyboardUsed) return;
	keyboardUsed = true;
	for (const cb of keyboardUsedListeners) cb();
}

/** True once any keyboard key has been pressed during this run. */
export function keyboardEverUsed(): boolean {
	return keyboardUsed;
}

/** Fires once, the first time a keyboard is used. Returns an unsubscribe function. */
export function onKeyboardEverUsed(cb: () => void): () => void {
	keyboardUsedListeners.add(cb);
	return () => {
		keyboardUsedListeners.delete(cb);
	};
}

//hint glyphs ==================================================================
// Which controller family the glyphs use is no longer pushed from here. domgameui's
// `hintGlyphCtx()` reads it off controlwrap when it draws (see components/ControlHintBar), so
// there is nothing to keep in sync and nothing to forget to call — the old `refreshHintFont()`
// had to be invoked from eight places, and a missed one left the hints on the wrong pad.

//who is the main player=========================================================
// The title screen decides this once, from *how* the game was started: a key or a gamepad
// button claims that controller, a finger on the glass claims the on-screen pad. Everything
// downstream (which menus are offered, whether the pad is drawn) reads it back from here
// rather than re-sniffing the device — a tablet with a keyboard attached is not a touch player
// unless they actually started with a tap.

/** Claim the on-screen pad as the main player's controller (title screen was tapped). */
export function useVirtualPadPlayer(): void {
	ControlWrap.getInstance().mainControllerIndex = ControllerId.VIRTUAL;
}

/** True when the main player is playing on the on-screen touch pad. */
export function isVirtualPadPlayer(): boolean {
	return ControllerId.isVirtual(ControlWrap.getInstance().mainControllerIndex);
}

/**
 * Key the profile memory by device — except for keyboards, where controlwrap reports the same
 * device string for every seat. Without the seat number, loading a profile on player 2 was
 * remembered for "keyboard" and re-applied to all four seats on the next launch, leaving every
 * player on identical keys.
 */
function profileKey(controllerIndex: number): string {
	const { device } = ControlWrap.getInstance().getDeviceInfo(controllerIndex);
	return ControllerId.isKeyboard(controllerIndex) ? `${device}#${controllerIndex}` : device;
}

/** Re-apply each connected controller's remembered profile. */
export function applyLastProfiles(): void {
	const cw = ControlWrap.getInstance();
	const last = settings.get().controls.lastProfileByDevice;
	for (const idx of cw.getIndexs()) {
		const name = last[profileKey(idx)];
		if (name) loadProfile(idx, name);
	}
}

/** Put a named profile on a controller. False when there is none, or it is for another kind of device. */
export function loadProfile(controllerIndex: number, name: string): boolean {
	const cw = ControlWrap.getInstance();
	return profiles.applyTo(
		{
			getDeviceInfo: (index) => cw.getDeviceInfo(index),
			getAllMapping: (index) => cw.getAllMapping(index),
			setAllMapping: (index, mapping) => cw.setAllMapping(index, fitted(index, mapping)),
		},
		controllerIndex,
		name
	);
}

/** The shipped mapping of a controller: its keyboard cluster, or the gamepad's. */
function shippedMapping(controllerIndex: number): mappingGroup {
	if (ControllerId.isGamepad(controllerIndex)) return GAMEPAD_MAPPING;
	return KEYBOARD_CLUSTERS[controllerIndex - ControllerId.KEYBOARD_1] ?? {};
}

/**
 * A stored mapping, made to fit this build. A key that is reserved by now is dropped from it, and an
 * action it has no key for gets its shipped one, unless the player has put that key to another use.
 */
function fitted(controllerIndex: number, stored: mappingGroup): mappingGroup {
	const cw = ControlWrap.getInstance();
	const kept = Object.entries(stored).filter(([action, keys]) =>
		[keys].flat().every((key) => cw.checkMapping(controllerIndex, action, key))
	);
	const used = new Set(kept.flatMap(([, keys]) => keys));
	const missing = Object.entries(shippedMapping(controllerIndex)).filter(
		([action, keys]) => !kept.some(([name]) => name === action) && [keys].flat().every((key) => !used.has(key))
	);
	return Object.fromEntries([...kept, ...missing]);
}

/**
 * The profile a controller is on — the last one loaded onto it or saved from it, '' if it has
 * never been given one. The remap panels print it beside the device so a player can see which
 * of their layouts a seat is currently wearing.
 */
export function currentProfileName(controllerIndex: number): string {
	return settings.get().controls.lastProfileByDevice[profileKey(controllerIndex)] ?? '';
}

/** Remember which profile a controller last used (so it re-applies next launch). */
export function rememberProfile(controllerIndex: number, profileName: string): void {
	const cur = settings.get().controls.lastProfileByDevice;
	settings.set({ controls: { lastProfileByDevice: { ...cur, [profileKey(controllerIndex)]: profileName } } });
}

//the mapping a controller is actually on========================================
// A *profile* is a layout the player named and asked to keep. A **rebind** is not: pressing
// "Speed up" in the Controls tab and hitting a key is the ordinary way to change a control, and
// it never involved a profile — so it was only ever held in controlwrap's memory and was gone on
// the next launch, which is exactly how it was reported ("每次reload都變回舊setting").
//
// So the live mapping is saved in its own right, keyed the same way profiles are remembered
// ({@link profileKey}), and re-applied at boot *after* the remembered profiles — a rebind is
// something the player did to whatever profile is loaded, so it is the newer word on the subject.

/** Write a controller's current mapping down, so the next launch starts on it. */
export function saveMapping(controllerIndex: number): void {
	const mapping = ControlWrap.getInstance().getAllMapping(controllerIndex);
	if (!mapping) return;
	const key = profileKey(controllerIndex);
	const rest = settings.get().controls.mappings.filter((m) => m.key !== key);
	settings.set({ controls: { mappings: [...rest, { key, mapping }] } });
}

/**
 * Drop a controller's saved mapping — what "Reset to default" has to mean across launches.
 * Dropped rather than overwritten with the defaults, so a corrected default in a later build
 * still reaches a player who has reset that seat.
 */
export function forgetMapping(controllerIndex: number): void {
	const key = profileKey(controllerIndex);
	const rest = settings.get().controls.mappings.filter((m) => m.key !== key);
	if (rest.length === settings.get().controls.mappings.length) return;
	settings.set({ controls: { mappings: rest } });
}

/**
 * Put every saved mapping back on its controller. Tolerant on purpose: one that still does not fit
 * must not take the boot down with it — that seat simply keeps its defaults.
 */
export function applySavedMappings(): void {
	const cw = ControlWrap.getInstance();
	const saved = settings.get().controls.mappings;
	if (saved.length === 0) return;
	for (const idx of cw.getIndexs()) {
		const entry = saved.find((m) => m.key === profileKey(idx));
		if (!entry) continue;
		try {
			cw.setAllMapping(idx, fitted(idx, entry.mapping));
		} catch (e) {
			console.warn(`[${logLabel()}] a saved mapping no longer fits its controller; keeping the defaults`, e);
		}
	}
}
