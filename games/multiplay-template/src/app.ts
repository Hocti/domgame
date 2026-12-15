// App router. Screens self-register their custom-element tags and import `nav` from here;
// nav creates screens by tag (no direct class import) so there is no import cycle.
// Game-specific nav methods (toRules/toLocalMatch/toGame/toResult) are wired as those screens land.
import { AlertPanel, UICommandCenter, UIMaster, html } from 'domgameui';
import { ControlWrap, ControllerId, UIInputMode } from 'controlwrap';
import { inviteInLink } from '@domgame-netkit/netlobby';
import { roomInLink } from '@domgame-netkit/netsignal';
import { detectTarget, isDevMode } from 'platform_env';
import { audio } from './audio/AudioBus';
import { t, t2 } from './i18n';
import { settings } from './store/settings';
import { controlHints } from './components/ControlHintBar';
import { createHud } from './components/Hud';
import { connect, connectLocal, disconnect, isLocalSource, netSource, ConnectCancelled } from './net/transport';
import { rulesToRoom } from './net/matchSetup';
import type { PongMatchSession } from './game/matchGame';
import type { MatchConfig, MatchResult, MatchRules } from './game/types';

/** What the rules screen hands the lobby — everything about a match except who is in it. */
export type RulesSetup = MatchRules;

let uim: UIMaster;

/** Packaged Steam has exactly one real transport; the chooser remains a dev diagnostic surface. */
export function skipsTransportPanel(target = detectTarget(), dev = isDevMode()): boolean {
	return target === 'steam' && !dev;
}

let steamConnectPending = false;

async function connectPackagedSteam(): Promise<void> {
	if (steamConnectPending) return;
	steamConnectPending = true;
	settings.set({ online: { lastTransport: 'steam' } });
	try {
		await connect('steam', { userName: '', serverUrl: '' });
		nav.toRoomList();
	} catch (err) {
		if (err instanceof ConnectCancelled) return;
		void AlertPanel.alert(html`${t(err instanceof Error ? err.message : String(err))}`);
	} finally {
		steamConnectPending = false;
	}
}

function makeScreen(tag: string, props: Record<string, unknown> = {}): HTMLElement {
	const el = document.createElement(tag);
	Object.assign(el, props);
	return el;
}

/** The tag of the main screen that is showing *or on its way in* — see {@link setMain}. */
let mainTag = '';
/** Serialises `showMain` calls; see {@link setMain}. */
let mainChain: Promise<void> = Promise.resolve();

type AppUICommand =
	| { type: 'main'; tag: string; props: Record<string, unknown>; repeatable: boolean }
	| { type: 'panel'; tag: string; props: Record<string, unknown> }
	| {
			type: 'room-phase';
			from: 'waiting' | 'characters' | 'stage' | 'result';
			phase: string | undefined;
			start?: () => void;
			routes: Pick<typeof nav, 'toOnlineCharSelect' | 'toStageSelect' | 'toWaitingRoom'>;
	  };

/** Every local/online route reaches the same ordered UI mutation seam. */
export const uiCommandCenter = new UICommandCenter<AppUICommand>();

/**
 * Show a main screen — at most once per tag, and never two transitions at once.
 *
 * Both halves matter online. Every post-join screen navigates *reactively*: it is told which
 * screen to be on by replicated room data (`phase`, `state`), and that data arrives again on
 * every unrelated room-data write — the host's venue cursor alone fires one per hover. Without
 * the tag check, each of those repeats "go to venue select" and builds another venue select.
 *
 * And `UIMaster.showMain` is async — it awaits the outgoing screen's exit animation before the
 * incoming one is appended — so a second call that lands inside that window finds the old screen
 * still `activeMain`, tears it down a second time and overwrites `activeMain` with its own
 * screen: the one in between is left in the DOM forever, never disconnected, still holding its
 * `NetSource` listeners. That is why one dropped connection produced hundreds of alerts.
 *
 * `repeatable` is for the screens whose identity is their props rather than their tag (a match, a
 * result): asking for those twice in a row really does mean two different screens.
 */
function applyMain(tag: string, props: Record<string, unknown>, repeatable: boolean): Promise<void> {
	if (!repeatable && mainTag === tag) return Promise.resolve();
	mainTag = tag;
	const el = makeScreen(tag, props);
	if (tag === 'app-game')
		controlHints.hide(); // the field is kept clean
	else controlHints.show();
	// Panels belong to the screen that opened them. Changing the main screen — especially when
	// something *else* forced the change, like a lost connection dropping everyone back to the
	// menu — must take them with it, or a modal that was asking about a room that no longer
	// exists is left sitting on top of the main menu, still focused, still answering input.
	// Which panels survive is not decided here: `close()` destroys or merely hides according to
	// each panel's own `suspendOnExit`, so a panel that is summonable from anywhere (Settings)
	// stays mounted and cheap to reopen, while a one-question panel is gone for good.
	mainChain = mainChain
		.then(() => uim.closeAllPanel())
		.then(() => uim.showMain(el as never))
		.catch(() => {});
	return mainChain;
}

uiCommandCenter.register('main', (command) => applyMain(command.tag, command.props, command.repeatable));
uiCommandCenter.register('panel', (command) => uim.showPanel(makeScreen(command.tag, command.props) as never));
uiCommandCenter.register('room-phase', (command) => {
	if (command.phase === 'charselect') command.routes.toOnlineCharSelect();
	else if (command.phase === 'stageselect') command.routes.toStageSelect();
	else if (command.phase === 'starting') command.start?.();
	else if (command.phase === undefined && command.from !== 'waiting') command.routes.toWaitingRoom();
});

function setMain(tag: string, props: Record<string, unknown> = {}, repeatable = false): void {
	void uiCommandCenter.applyLocal({ type: 'main', tag, props, repeatable });
}

function showPanel(tag: string, props: Record<string, unknown> = {}): void {
	void uiCommandCenter.applyLocal({ type: 'panel', tag, props });
}

/** Single reducer for navigation caused by replicated room phase. Screens retain only one-shot guards. */
export function routeRoomPhase(
	from: 'waiting' | 'characters' | 'stage' | 'result',
	phase: string | undefined,
	start?: () => void,
	routes: Pick<typeof nav, 'toOnlineCharSelect' | 'toStageSelect' | 'toWaitingRoom'> = nav
): void {
	void uiCommandCenter.applyLocal({ type: 'room-phase', from, phase, start, routes });
}

/**
 * Who the menus answer to, per screen (see controlwrap's UIInputMode).
 *
 * Everything except the lobby and the match is used by **one** person, whichever device they
 * happen to have picked up — so every pad drives the cursor there, and the keyboard's fixed
 * menu keys (arrows / Enter / Backspace / Tab / Esc) work whatever the four seats have mapped
 * for themselves. The lobby and the match are the opposite: four people press their own confirm
 * at their own seat, and none of those presses may move a shared cursor.
 */
function uiMode(mode: UIInputMode): void {
	ControlWrap.getInstance().uiInputMode = mode;
}

export function boot(master: UIMaster): void {
	uim = master;
	uim.showFG(createHud() as never); // help hints + control legend, both in the fg layer
	// A link opened while the game is already on this page changes the address and nothing else.
	addEventListener('hashchange', () => {
		if (wayInLink()) location.reload();
	});
	const way = wayInLink();
	if (!way) {
		setMain('app-title');
		return;
	}
	// The title screen's first press is what says who plays here; a link skips it.
	ControlWrap.getInstance().mainControllerIndex = ControllerId.KEYBOARD_1;
	nav.toMenu(way);
}

/** A link into somebody's room: a listed one by its code, or an invite carried by hand. */
export type WayIn = { room?: string; invite?: string };

function wayInLink(): WayIn | null {
	const room = roomInLink(location.href);
	if (room) return { room };
	const invite = inviteInLink(location.href);
	return invite ? { invite } : null;
}

export const nav = {
	/** Back to "press any key" — clears the main player's seat so it is claimed again. */
	toTitle(): void {
		uiMode(UIInputMode.single);
		ControlWrap.getInstance().mainControllerIndex = -1;
		setMain('app-title');
	},
	/** `way`: where this page's link leads. */
	toMenu(way: WayIn = {}): void {
		uiMode(UIInputMode.single);
		audio.playBgm('menu');
		setMain('app-mainmenu', { way });
	},
	openSettings(): void {
		showPanel('app-settings', { returnBgm: 'menu' });
	},
	// —— online lobby ——
	// Panels, not screens, for everything up to the room list: cancelling a panel puts the
	// player back exactly where they were with the cursor still on the row they pressed, which
	// is what "how do you want to connect?" and "what shall the room be called?" both want.
	// The list and the waiting room are real screens — they are destinations, not questions.
	toOnline(): void {
		if (skipsTransportPanel()) {
			void connectPackagedSteam();
			return;
		}
		showPanel('app-transport-panel');
	},
	toConnect(transport: string): void {
		showPanel('app-connect-panel', { transport });
	},
	/**
	 * "Host a game" — the second modal, over the transport list rather than replacing it, so
	 * cancelling lands back on the row that opened it. Everything about a self-hosted match is
	 * decided there: the room, who may reach it, and whether it goes on a directory.
	 */
	toHostDetail(): void {
		showPanel('app-hostdetail-panel');
	},
	/** "Room directory" — one address, then the ordinary room list reading from it. */
	toDirectory(): void {
		showPanel('app-directory-panel');
	},
	/** `fresh` rebuilds the list even when it is already showing — needed when the source under
	 *  it has just changed (a directory handing over to a server). `room`: one to go straight into. */
	toRoomList({ fresh = false, room = '' } = {}): void {
		// A room that was listed nowhere leaves nothing to browse.
		if (netSource()?.caps().listRooms === false) {
			disconnect();
			nav.toMenu();
			return;
		}
		uiMode(UIInputMode.single); // one person browses; the multi-cursor screens come at M4
		setMain('app-roomlist', { room }, fresh);
	},
	toCreateRoom(): void {
		showPanel('app-createroom-panel');
	},
	toWaitingRoom(): void {
		uiMode(UIInputMode.single);
		setMain('app-waitingroom');
	},
	/** Shared rules modal: guests advise, while its controls enforce host-only commits. */
	toRulesModal(): void {
		showPanel('app-rulesmodal');
	},
	/** Where the waiting room hands off once the host's rules are confirmed and the room is
	 *  locked — every peer lands here off the same `room` event, see WaitingRoomScreen. */
	toOnlineCharSelect(): void {
		// `multi` whether or not there is a server, because this screen is exactly what the mode is
		// for: "a lobby where each seat joins itself" (see controlwrap's UIInputMode). Any
		// controller on this machine may sit down here — that is how one PC sends three players
		// into a four-player online match — and in `single` mode an unseated pad's confirm would
		// also press whatever the shared cursor happened to be on.
		uiMode(UIInputMode.multi);
		// The legend for this screen is the screen's own `getHints()` — and in `multi` there is one
		// box per seat, each naming that seat's keys, which a list written here could never do.
		setMain('app-online-charselect');
	},
	toStageSelect(): void {
		// The venue is one decision for the whole room, taken by whoever opened it — one cursor,
		// even on the couch.
		uiMode(UIInputMode.single);
		setMain('app-stageselect');
	},
	// —— game-specific screens ——
	toRules(): void {
		uiMode(UIInputMode.single);
		setMain('app-rules');
	},
	/**
	 * Start Game — several controllers on this sofa, through the **same** screens as everything
	 * else (see `screens/OnlineCharSelectScreen.ts`). The rules screen has just settled the rules;
	 * this opens a local room carrying them and hands over. No CPU is added: whoever pressed Start
	 * Game is about to be joined by the people next to them, and a CPU that appeared uninvited is
	 * a seat they then have to delete.
	 */
	toLocalMatch(rules: RulesSetup): void {
		void openLocalRoom(rules, []);
	},
	/**
	 * `session` is present exactly when other machines are playing too — see `MatchSession`.
	 * With one, `config` is only this machine's provisional half: the game screen waits for the
	 * host's `init` before it builds anything.
	 */
	toGame(config: MatchConfig, session?: PongMatchSession): void {
		uiMode(UIInputMode.multi);
		audio.playBgm('game');
		setMain('app-game', { config, session }, true);
	},
	toResult(result: MatchResult): void {
		uiMode(UIInputMode.single);
		setMain('app-result', { result }, true);
	},
	/**
	 * Single player — the **same** character select and venue screens the online path uses, on a
	 * `LocalSource` (see `net/localSource.ts`).
	 *
	 * Not a shortcut into a match any more, and not a second copy of the selection UI: one player
	 * against one CPU is just the smallest room there is, so it goes through the same screens
	 * reading the same replicated keys, with the delivery time set to zero. That makes it the
	 * baseline test of that UI — reachable with no server running, and a place where any
	 * misbehaviour is the screen's own, since there is no latency or packet loss to blame.
	 *
	 * The rules come from `lastRules` rather than the rules screen: online writes them from
	 * `RulesModal` before entering char select, and this is that same write.
	 */
	singlePlay(): void {
		// One CPU opponent to start with, on the other team. The player adds or removes more with
		// the same LB/RB Start Game and an online host use — nothing here is single-player-only UI.
		void openLocalRoom(settings.get().lastRules, [
			{ id: 1, team: 'right', colorIdx: 1, cpuLevel: settings.get().gameplay.cpuLevel },
		]);
	},
	/** Which controller drives this machine's own seat — see `matchConfigFrom`. */
	localControllerIndex(): number {
		// -1 until something other than the mouse has been pressed.
		return Math.max(0, ControlWrap.getInstance().mainControllerIndex);
	},
};

/**
 * Open a room with nothing on the other end and hand it to the shared selection screens.
 *
 * Single player and couch multiplayer differ by one argument — the CPU roster to start with —
 * because they are the same thing: a room on this machine. Everything downstream (character
 * select, the venue, `matchConfigFrom`) is the online path, unbranched.
 */
async function openLocalRoom(rules: RulesSetup, cpus: unknown[]): Promise<void> {
	const src = connectLocal(settings.get().online.userName);
	await src.createRoom({
		name: t2('Local Match'),
		maxMembers: 4,
		visibility: 'private',
		password: '',
		mode: settings.get().online.lastMode || 'classic',
		level: settings.get().online.lastLevel || 'neon',
		region: 'local',
	});
	await src.setRoomData({
		...rulesToRoom(rules),
		phase: 'charselect',
		cpus: JSON.stringify(cpus),
	});
	nav.toOnlineCharSelect();
}
