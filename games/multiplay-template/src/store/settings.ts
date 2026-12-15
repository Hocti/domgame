// The game's settings *shape* + the one store instance the whole app reads.
// The engine (load / deep-merge / persist / notify) lives in the `settings_store` package —
// see its README for read/write patterns. Fork target: change the shape below freely;
// `lastRules` is the only slice whose shape comes from `src/game/`.
import { SettingsStore } from 'settings_store';
import type { AspectChoice } from 'platform_env';
import type { Lang } from 'i18n';
import type { MatchRules } from '../game/types';
import { DEFAULT_FIELD_COLOR, DEFAULT_RULE_LEVELS } from '../game/constants';
import { DEFAULT_CPU_LEVEL, CPU_LEVEL_MIN, CPU_LEVEL_MAX } from '../game/ai';
import { storageKey } from '../identity';

/** Keyboard seats the game ships mappings for (src/input.ts: P1 WASD · P2 UHJK · P3 arrows · P4 numpad). */
export const MAX_KEYBOARD_PLAYERS = 4;

/** One widget's placement, as edited in the on-screen pad editor. */
export type PadWidgetEdit = { id: string; x: number; y: number; scale: number };

/**
 * One controller's live key mapping, exactly as the remap panels left it — controlwrap's
 * `mappingGroup`, spelled out here so the store's shape does not depend on that library's types.
 * `key` is `src/input.ts`'s `profileKey()`: the device string, plus the seat for a keyboard.
 */
export type SavedMapping = { key: string; mapping: Record<string, string | string[]> };

export type GameSettings = {
	version: 1;
	/** '' = never chosen; resolved from the system locale at init (see src/i18n.ts). */
	language: Lang | '';
	/**
	 * `sizePercent` / `aspect` / `displayId` / `maxRefresh` only mean anything under a native shell
	 * (electron/steam) and are ignored on web, where the page *is* the size the player chose and
	 * the game simply renders at it (see src/video.ts). V-sync is deliberately not here: it is a
	 * GPU switch the electron main process must read before chromium starts, so the shell owns it
	 * (platform_env.setVsync).
	 *
	 * There is no stored resolution, on purpose. A pixel size means nothing across machines — most
	 * of a list of them is unreachable on any given monitor, and under a shell the window cannot
	 * take most of the shapes anyway. "How much of my screen, and what shape" survives being moved
	 * between a laptop and an ultrawide; "1920x1080" does not.
	 */
	video: {
		/**
		 * How much of the current screen the game takes, as a percentage in {@link PERCENT_STEP}
		 * steps: the window's size while windowed, the rendered resolution while fullscreen (the
		 * window is the screen then, so size is all that is left to choose). Never small enough to
		 * go under the shell's minimum window — see platform_env's `minPercent`.
		 */
		sizePercent: number;
		/**
		 * The shape of that box. `''` = never chosen, and is resolved from the screen's own shape
		 * on first run, exactly as `language` is resolved from the system locale. `'custom'` is
		 * not a choice but a reading: the player dragged the window into a shape that is none of
		 * the four, and the row says so rather than lying about which one it is.
		 */
		aspect: AspectChoice | '';
		fullscreen: boolean;
		/** electron screen id to open on; 0 = wherever the OS puts the window. */
		displayId: number;
		/** frame cap in Hz; 0 = the screen's own refresh rate (no cap of our own). */
		maxRefresh: number;
	};
	audio: { bgm: number; se: number }; // 0..100
	/** Title-screen opening style: 'classic' = static title wordmark, 'attract' = logos + intro animation. */
	intro: 'classic' | 'attract';
	virtualPad: {
		enabled: boolean;
		opacity: number; // 0..100
		scale: number; // 0..100 — whole-pad scale, on top of each widget's own
		/**
		 * Per-widget edits from the pad editor: `x`/`y` are the widget's offset from its anchor
		 * in layout units (what `PadLayout` calls `offset`), `scale` multiplies its own radius
		 * and is clamped to 0.5..1.5. Widgets not listed keep the shipped placement, so an
		 * edited pad survives a change to the layout.
		 *
		 * A list, not a map, because the store deep-merges: a map could gain entries but never
		 * lose them, so "reset layout" could not clear it. An array is replaced wholesale.
		 */
		layout: PadWidgetEdit[];
	};
	controls: {
		lastProfileByDevice: Record<string, string>; // device string → profile name
		/**
		 * What each controller is actually bound to right now — rebinding a key in the Controls
		 * tab writes the whole seat's mapping here, and `src/input.ts` applies it again on the
		 * next launch. Without it a remap lasted exactly as long as the page did: controlwrap
		 * holds the live mapping in memory, and only a *named profile* was ever persisted, so a
		 * player who simply changed a key (the ordinary thing to do) found the defaults back on
		 * every reload.
		 *
		 * A list, not a map, for the same reason as {@link GameSettings.virtualPad}'s `layout`:
		 * the store deep-merges, so a map could gain entries but never lose one — and "reset this
		 * seat to its defaults" has to be able to *drop* an entry, or the reset itself would be
		 * saved and the shipped defaults could never reach the player again.
		 */
		mappings: SavedMapping[];
		/**
		 * How many players share the one keyboard (1..{@link MAX_KEYBOARD_PLAYERS}). One by
		 * default: extra seats work, but a non-gaming keyboard ghosts when several keys in the
		 * same cluster are held, so the player opts in from the Controls tab.
		 */
		keyboardPlayers: number;
	};
	/**
	 * Tuning that is a *player preference* rather than a per-match rule — it holds for every
	 * match until it is changed, so it lives here and not in `lastRules`.
	 */
	gameplay: {
		/**
		 * How well the CPU paddles play, {@link CPU_LEVEL_MIN}..{@link CPU_LEVEL_MAX}. The level
		 * scales foresight, aim error, reaction time, top speed and boost use together — see the
		 * table in src/game/ai.ts.
		 */
		cpuLevel: number;
	};
	/**
	 * The online lobby's conveniences. Everything here is *tedium removal*, not state: losing it
	 * costs a player some retyping and nothing else.
	 *
	 * A room password is deliberately not here and must never be added. It is typed once, per
	 * join, and forgotten — remembering it would put it in plain text in localStorage in
	 * exchange for saving a few keystrokes on a lock whose whole job is to keep strangers from
	 * wandering in.
	 */
	online: {
		// '' = never chosen. The connect form shows a Player-XXXX rolled fresh for this page load and
		// stores nothing unless the player typed a name of their own — see ConnectPanel.SESSION_NAME.
		userName: string;
		serverUrl: string; // '' = use the dev-server default
		/** The `online` connection's signalling server. '' = the game's own (`identity.ts`). */
		signalUrl: string;
		/** A TURN relay of the player's own, for `online`. Used once all three are filled in. */
		turn: { url: string; username: string; credential: string };
		/** Last room directory browsed or announced to (`host:port`). '' = never used one. */
		directoryUrl: string;
		lastTransport: string; // '' = never chosen
		lastMode: string;
		lastLevel: string;
		/**
		 * Who this install is to a lobby server's ban list (`netlobby`'s `identityToken`), so a
		 * kick-with-ban survives reconnecting and restarting. Random, rolled on the first online
		 * connect ('' = not yet). Not a credential and not personal data: losing it costs a fresh
		 * identity and nothing else — which is also how a determined player gets round a ban.
		 */
		clientKey: string;
	};
	/** Whatever the rules screen was left on — it opens on these next time. */
	lastRules: MatchRules;
};

export const DEFAULT_SETTINGS: GameSettings = {
	version: 1,
	language: '',
	// 80% of the screen, in the screen's own shape ('' resolves on first run): plainly a window
	// rather than a botched fullscreen, and big enough to read. 100% is one row away.
	video: { sizePercent: 80, aspect: '', fullscreen: false, displayId: 0, maxRefresh: 0 },
	audio: { bgm: 70, se: 80 },
	intro: 'attract',
	virtualPad: { enabled: true, opacity: 70, scale: 100, layout: [] },
	controls: { lastProfileByDevice: {}, mappings: [], keyboardPlayers: 1 },
	gameplay: { cpuLevel: DEFAULT_CPU_LEVEL },
	online: {
		userName: '',
		serverUrl: '',
		signalUrl: '',
		turn: { url: '', username: '', credential: '' },
		directoryUrl: '',
		lastTransport: '',
		lastMode: '',
		lastLevel: '',
		clientKey: '',
	},
	lastRules: { targetScore: 5, timeLimitSec: 0, fieldColor: DEFAULT_FIELD_COLOR, ...DEFAULT_RULE_LEVELS },
};

/**
 * The app-wide store. `writeDelay` batches the volume/opacity sliders, which fire on every
 * pointer move; a pending write is flushed on pagehide.
 *
 *   settings.get().audio.bgm          // read
 *   settings.set({ audio: { bgm } })  // write (partial, deep-merged)
 */
export const settings = new SettingsStore<GameSettings>(storageKey('settings:v1'), DEFAULT_SETTINGS, {
	writeDelay: 200,
});
