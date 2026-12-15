// The match, as a player sees it: Pong's renderer, sounds, scoreboard, pause menu and the room
// around it. Local and online are the same screen; the difference is one object.
//
// Deciding *which frame runs next, and with what inputs* is not this file's job — it is
// `@hocti/netplay`'s `MatchRunner`, which every game on this framework shares: the fixed-timestep
// accumulator, local vs lockstep vs rollback advance, stalls, step mode, history scrubbing, the
// confirmed snapshot a pause sync reads, checkpoint recovery. This screen samples the controllers
// when the runner asks, presents the confirmed frames it is handed, and draws whatever the newest
// state is. A new game writes its own version of this file and none of the runner.
import { UIMaster, register, html } from 'domgameui';
import { ControlWrap, ControllerId, PAUSE, UIInputMode, type InputGroup } from 'controlwrap';
import { FrameHistory, QuickSLStateController } from '@domgame-netkit/modelstategame';
import { MatchRunner } from '@domgame-netkit/netplay';
import { isTouchDevice } from 'platform_env';
import { PongGame } from '../game/PongGame';
import { DT } from '../game/constants';
import { PongRenderer } from '../game/render';
import { adaptInputs } from '../game/inputAdapter';
import { Ev, Phase, type MatchConfig, type PongConst, type PongInput, type PongState } from '../game/types';
import { audio } from '../audio/AudioBus';
import { ExplosionAudioTracker } from '../audio/ExplosionAudioTracker';
import { settings } from '../store/settings';
import { t } from '../i18n';
import { nav } from '../app';
import { netSource } from '../net/transport';
import { roomNotice } from '../net/roomPanel';
import { AlertRank, alertOnce, wireNetLifecycle } from './netLifecycle';
import { pauseKeyDown } from './pauseKey';
import { StateVerify } from '../net/stateVerify';
import { netDiag } from '../net/netDiag';
import { matchObserver } from '../net/matchObserver';
import type { PongMatchSession } from '../game/matchGame';
import { createVirtualPad, type VirtualPad } from '../components/VirtualPad';
import { hiddenNow } from '../clock';
import { devState, isDevMode } from '../devMode';
import { AnimScreen } from './transitions';

/** How long "somebody dropped out" stays on screen. */
const LOST_NOTE_MS = 6000;

export class GameScreen extends AnimScreen {
	static readonly tag = 'app-game';
	static suspendOnExit = false;

	config!: MatchConfig;

	/**
	 * The game-agnostic frame loop — see this file's header. It owns the simulation and the session;
	 * {@link game} and {@link session} are this screen's views of them.
	 */
	private readonly runner = new MatchRunner<PongState, PongInput, PongGame, MatchConfig>({
		frameSeconds: DT,
		present: (confirmed) => this.presentConfirmed(confirmed),
		onFrame: (state) => this.stateVerify?.report(state.tick, state),
		onJump: (state) => this.presentJump(state),
		onRecovered: (state) => this.presentRecovered(state),
		onStepModeChange: (on) => {
			audio.se(on ? 'select' : 'back');
			this.requestUpdate();
		},
		// A CPU seat ignores whatever arrives for it — the simulation drives it itself, from state,
		// so that a CPU needs no packets and survives a rollback.
		isCpuSeat: (seat) => !!this.config.players[seat]?.cpu,
		observer: matchObserver,
	});

	/** Set by `nav.toGame` when other machines are playing too. Owned here: disposed with the screen. */
	get session(): PongMatchSession | undefined {
		return this.runner.session;
	}
	set session(session: PongMatchSession | undefined) {
		this.runner.session = session;
	}

	/** Built from the *host's* config in a networked match, so not until `init` lands — every
	 *  `this.game` read is already guarded by the `!this.game` checks the loop had anyway. */
	private get game(): PongGame {
		return this.runner.game!;
	}
	private set game(game: PongGame) {
		this.runner.game = game;
	}
	private saveSlots!: QuickSLStateController<PongState, PongConst, PongInput>;
	private unwatch?: () => void;
	private renderer?: PongRenderer;
	private canvasResizeObserver?: ResizeObserver;
	private vpad?: VirtualPad;
	private vpadDispose?: () => void;
	private paused = false;
	/** False while a panel is open, until the pause key is let go — see `pauseKeyDown`. */
	private pauseArmed = true;
	/** Who stopped the game — see {@link pauser}. */
	private pausedBy: number = ControllerId.SYSTEM;
	/** The open pause menu, so a *remote* resume can take it off the screen. */
	private pausePanel?: { requestUpdate(): void; close(): Promise<void> };
	/** Set when somebody else's machine stopped the match — then no local controller did. */
	private remotePauser?: string;
	private lastScoreKey = '';
	/**
	 * The newest frame whose events have already been turned into sound. A rollback (and a
	 * quick-load) re-runs frames that were played once already; without this the replayed frames
	 * would fire their hit and goal samples a second time.
	 */
	private lastPresentedTick = -1;
	/** Local dev matches only (F10/F11), handed to the runner as its `history`. Online timelines
	 *  belong to rollback/framesync, not this inspector. */
	private get frameHistory(): FrameHistory<PongState, PongInput> | undefined {
		return this.runner.history as FrameHistory<PongState, PongInput> | undefined;
	}
	/** What just happened to the match ("Bob lost connection"), cleared after {@link LOST_NOTE_MS}. */
	private lostNote = '';
	private lostTimer = 0;
	/** The machines the match is waiting for: out of contact, not given up on. */
	private readonly missing = new Set<string>();
	private missingTimer = 0;
	private off: (() => void)[] = [];
	/** Members present when the match began, so a disappearance can be spotted — see `dropPeer`. */
	private knownPeers: string[] = [];
	/** Every peer's name, as last seen in the room — kept so a departed peer's name is still known
	 *  after `currentRoom()` no longer lists them (see `noteGone`/`peerName`). */
	private peerNames = new Map<string, string>();
	/** The room's host, as last seen — so a departure can be told apart from any other peer's, see
	 *  {@link hostLeft}. */
	private hostPeerId?: string;
	/** Set once {@link hostLeft} has fired, so the timeout path and the membership-diff path (both
	 *  of which can observe the same departure) do not each try to end the match a second time. */
	private endingMatch = false;
	/** F7's per-frame full-state stream — dev-only, armed manually, see `net/stateVerify.ts`. Only
	 *  exists online: there is nobody to compare against offline. */
	private stateVerify?: StateVerify;
	/** Nobody on this machine plays in this match: it is here to see it. */
	get watching(): boolean {
		return !!this.session && !this.config.players.some((p) => !p.cpu && p.controllerIndex >= 0);
	}

	/** Guard the one navigation triggered by a confirmed end frame. */
	private finished = false;
	/** Keeps each paddle-hit explosion's sound in step with its (possibly corrected) slot — see
	 *  `audio/ExplosionAudioTracker.ts`. Needs no session; a local match corrects too (F4). */
	private explosionAudio = new ExplosionAudioTracker();

	/**
	 * With a session, nothing is built until the host's match arrives — that wait *is* step 1 of
	 * the handshake, and acking before the game exists would be a lie the whole protocol rests on
	 * not being told. Without one, the config in hand is already the match.
	 */
	protected firstUpdated() {
		if (!this.session) {
			this.buildMatch(this.config);
			return;
		}
		netDiag.begin();
		this.watchPeers();
		const link = netSource()?.link();
		if (link && isDevMode()) this.stateVerify = new StateVerify(link);
		this.session.onStart(() => {
			this.runner.start(); // the clock starts at `start`, not at whenever this screen mounted
			this.requestUpdate();
		});
		this.watchRoom();
		this.wirePause(this.session);
		this.session.onConfig((cfg) => {
			this.config = cfg;
			this.buildMatch(cfg);
			// Step 2, and only now: assets loaded, simulation built, view on screen.
			this.session!.declareReady();
			this.requestUpdate();
		});
	}

	/**
	 * A machine that left mid-match stops being waited for. Read off the room's own membership
	 * rather than a timeout, because that is the fact — a peer whose packets are merely late is
	 * still playing, and dropping them would desync everyone who did not.
	 */
	private watchPeers(): void {
		const src = netSource();
		if (!src) return;
		const members = src.currentRoom()?.members ?? [];
		this.knownPeers = members.map((m) => m.id);
		this.hostPeerId = members.find((m) => m.isHost)?.id;
		for (const m of members) this.peerNames.set(m.id, m.name);
		this.off.push(
			src.on('members', () => {
				const members = src.currentRoom()?.members ?? [];
				const here = new Set(members.map((m) => m.id));
				const oldHost = this.hostPeerId;
				const hostGone = oldHost !== undefined && !here.has(oldHost);
				for (const id of this.knownPeers) {
					if (here.has(id)) continue;
					this.dropPeer(id); // the room panel has told this player who left the room
				}
				this.knownPeers = this.knownPeers.filter((id) => here.has(id));
				const successor = members.find((m) => m.isHost)?.id;
				this.hostPeerId = successor;
				for (const m of members) this.peerNames.set(m.id, m.name);
				if (!hostGone) return;
				if (!successor || !this.session?.migrateHost(successor)) this.hostLeft();
			})
		);
	}

	//end game (online)===========================================
	//
	// **A networked match is left through the room, not through the menu stack**: the room is still
	// there and so is everybody in it, so the way out of a match is the waiting room. Leaving the
	// *room* is asked for there, or in the room panel.
	//
	// The host ends the match for everybody: it reopens the room, and every machine, the host
	// included, only reacts to the phase going away. A guest decides about itself alone: it leaves the
	// running match and says so (`MatchSession.declareLeaving`), so that nobody waits for its seats —
	// leaving a match is invisible to the room's own membership.

	/** Where the host takes the room while this machine is still playing. */
	private watchRoom(): void {
		const src = netSource();
		if (!src) return;
		this.off.push(
			...wireNetLifecycle(src),
			src.on('room', () => {
				const room = src.currentRoom()?.room;
				if (!room) return;
				if (room.data.phase === undefined) this.matchEnded();
				// The host is past the result already, and this machine has not seen its last frame.
				else if (room.data.phase === 'charselect') this.leaveMatch(() => nav.toOnlineCharSelect());
			})
		);
	}

	/** The host ended the match, and the room goes on. */
	private matchEnded(): void {
		if (this.endingMatch) return;
		roomNotice(t('The host ended the match.'));
		this.leaveMatch();
	}

	/** The pause menu's way out: for the host everybody's, for a guest its own. */
	leaveOnline(): void {
		const src = netSource();
		const host = src?.currentRoom()?.members.some((m) => m.isSelf && m.isHost) === true;
		this.leaveMatch();
		if (src && host) void src.reopen().catch(() => {});
	}

	private leaveMatch(go: () => void = () => nav.toWaitingRoom()): void {
		if (this.endingMatch) return;
		this.endingMatch = true; // stops the loop simulating a match this machine has left
		// Before the screen goes: everyone still playing is waiting on this machine's input.
		this.session?.declareLeaving();
		this.setPaused(false);
		this.closePause();
		go();
	}

	/**
	 * Fallback when no transport-selected successor exists. Normal auto-migration is handled above:
	 * the session advances term and publishes a confirmed migration checkpoint without leaving the
	 * game. A timeout with no membership ruling cannot safely invent its own successor.
	 */
	private hostLeft(): void {
		if (this.endingMatch) return;
		this.endingMatch = true;
		this.closePause(); // tidy up an open pause menu; harmless if there wasn't one
		const src = netSource();
		const amNewHost = !!src?.currentRoom()?.members.find((m) => m.isSelf)?.isHost;
		alertOnce(
			t('The host lost connection — the match has ended.'),
			() => {
				if (amNewHost) void src?.reopen();
				nav.toWaitingRoom();
			},
			AlertRank.notice
		);
	}

	private buildMatch(config: MatchConfig) {
		this.game = new PongGame(config, settings.get().gameplay.cpuLevel);
		this.saveSlots = new QuickSLStateController(this.game);
		if (isDevMode() && !this.session) {
			const history = new FrameHistory<PongState, PongInput>({ capacity: 300 });
			history.record({ frame: this.game.fullState!.tick, state: this.game.fullState! });
			this.runner.history = history;
		}
		this.watchCpuLevel();
		const host = this.querySelector('.canvas-host') as HTMLElement;
		this.renderer = new PongRenderer(host, this.game.fullConst!);
		// pixi's `resizeTo: container` keeps the *canvas* sized to the host, but the field's
		// centring offset is only recomputed when we explicitly call resize(). At firstUpdated
		// the host may not be laid out yet (→ field ends up off-centre / clipped to one side),
		// so observe the host and re-centre on every size change.
		this.canvasResizeObserver = new ResizeObserver(() => {
			if (host.clientWidth > 0 && host.clientHeight > 0) {
				this.renderer?.ready.then(() => this.renderer?.resize(host.clientWidth, host.clientHeight));
			}
		});
		this.canvasResizeObserver.observe(host);

		// touch overlay lives only inside gameplay, and only for a player who is actually on it
		if (this.usesVirtualPad()) {
			const { pad, dispose } = createVirtualPad();
			this.vpad = pad;
			this.vpadDispose = dispose;
			this.appendChild(pad);
		}

		if (isDevMode()) window.addEventListener('keydown', this.onDebugKey);
		this.updateVirtualPad();
		this.updateScoreboard();
	}

	async enterAni() {
		audio.playBgm('game');
		await super.enterAni();
	}

	/**
	 * Difficulty is a stored preference, not a match rule, so the seats start from Settings unless
	 * the caller pinned one on the config (a replay would). The settings panel is reachable from
	 * the pause menu mid-match: apply a change at once rather than only from the next match.
	 *
	 * This writes into `fullConst`, which a netplay match must never do — the constants are
	 * hashed, and one machine changing them mid-match is a desync by construction. Online it is
	 * therefore refused outright rather than left to the assumption that nobody will open the
	 * settings panel: the pause menu reaches it, and a networked match can now be paused.
	 */
	private watchCpuLevel(): void {
		this.unwatch = settings.watch(
			(s) => s.gameplay.cpuLevel,
			(v) => {
				if (this.session || this.config.cpuLevel !== undefined) return;
				this.config.players.forEach((p, i) => {
					const seat = this.game.fullConst!.seats[i];
					// A seat that pinned its own level in character select keeps it.
					if (seat?.cpu && p.cpuLevel === undefined) seat.cpuLevel = v;
				});
			}
		);
	}

	disconnectedCallback() {
		this.unwatch?.();
		this.unwatch = undefined;
		if (this.lostTimer) clearTimeout(this.lostTimer);
		this.lostTimer = 0;
		clearInterval(this.missingTimer);
		for (const f of this.off) f();
		this.off = [];
		// The session is this screen's, and it holds a transport subscription and (on the host) a
		// resend timer. A match that ends with either still running keeps writing into the wire for
		// a game nobody is playing.
		if (this.session) netDiag.report();
		this.runner.dispose();
		this.stateVerify?.dispose();
		this.stateVerify = undefined;
		this.explosionAudio.dispose();
		window.removeEventListener('keydown', this.onDebugKey);
		this.vpadDispose?.();
		this.vpadDispose = undefined;
		this.canvasResizeObserver?.disconnect();
		this.canvasResizeObserver = undefined;
		this.renderer?.destroy();
		this.renderer = undefined;
		super.disconnectedCallback();
	}

	/** Tells UIMaster/loop to feed full game input only while actually playing (see wantGameInput). */
	wantsGameInput(): boolean {
		return !!this.game && !this.paused;
	}

	/** UIMaster calls this every frame (GameScreen is the activeUI). */
	captureAllInput(ips: InputGroup): boolean {
		if (!this.game) return false;
		// The host is gone and the match is over — see `hostLeft`. Stop simulating (there is nobody
		// left to be authoritative about a frame) and let the pending alert/navigation take it from
		// here rather than racing it.
		if (this.endingMatch || this.paused) return false;

		// The press that closes a panel over the match is not a press in the match.
		if (UIMaster.instance.hasPanel) this.pauseArmed = false;
		else if (!this.pauseArmed) this.pauseArmed = !pauseKeyDown(ips);
		const by = this.pauseArmed ? this.pauseRequestedBy(ips) : undefined;
		if (by !== undefined) {
			this.openPause(by);
			if (!this.watching) return true;
		}

		// CPU seats ignore whatever arrives here — the simulation drives them itself, from state.
		const step = this.runner.advance(() => adaptInputs(ips, this.config.players));
		// Nothing to draw before the host's `start` (or before the game exists), and nothing more
		// to draw once the confirmed end frame has sent this screen to the results.
		if (step === 'handshake' || step === 'finished') return true;
		// A hidden tab still simulates and still sends — that is the whole point of `clock.ts` —
		// but nothing it draws is composited, so the GPU work is pure waste.
		if (!hiddenNow()) this.renderer?.draw(this.game.fullState!);
		this.updateScoreboard();
		return true;
	}

	/** What a networked match says while it is not running yet. '' once it is (and always, offline). */
	private waitLine(): string {
		if (!this.session || this.runner.started) return '';
		return this.session.stage === 'init' ? t('Waiting for the host…') : t('Waiting for players…');
	}

	/**
	 * The runner's `present` hook: a frame that will never be re-simulated. Rendering still gets the
	 * newest (possibly speculative) state every tick, so movement stays responsive; only what a
	 * rollback cannot undo — sound, Result navigation and its room writes — waits for this.
	 */
	private presentConfirmed(confirmed: PongState): boolean {
		this.presentEvents(confirmed);
		if (confirmed.phase !== Phase.ended || this.finished) return false;
		this.finished = true;
		this.finish(confirmed);
		return true;
	}

	/** Play this confirmed frame's sounds — once, however many times it was simulated. */
	private presentEvents(state: PongState): void {
		if (state.tick <= this.lastPresentedTick) return;
		this.lastPresentedTick = state.tick;
		// Driven by `state.explosions` itself, not `Ev.hit` — see `ExplosionAudioTracker`'s own
		// header for why that is what stays correct across a hard jump (F4, and later a rollback
		// correction) with no special-casing here.
		this.explosionAudio.sync(state.explosions, state.tick);
		for (const ev of state.events) {
			switch (ev.k) {
				case Ev.wall:
					audio.se('wall');
					break;
				case Ev.score:
					audio.se('score');
					break;
				case Ev.boost:
					audio.se('click'); // no sample of its own — it reuses the menu click
					break;
				case Ev.dash:
					audio.se('move');
					break;
				case Ev.dashWall:
					audio.se('back');
					break;
			}
		}
	}

	private finish(state: PongState): void {
		this.updateVirtualPad();
		nav.toResult(this.game.getResult(state));
	}

	//dev: step, save/load and inspect local frame history=================
	//
	// **F1** stops the match between frames, **F2** runs exactly one, **F3** writes the live frame
	// into the dev state box and **F4** puts whatever is in that box back. Together they are the
	// answer to "does this frame produce the result I expect" — a question that cannot be asked at
	// 60 Hz, and that a physics or a netcode change asks constantly.
	//
	// **Online, all four are the host's.** Not because a guest could not be trusted, but because
	// every one of them decides what frame the match is on, and that is the host's decision in the
	// same way the seed and the start are: two machines each granting themselves a frame is two
	// simulations. They travel on the reliable channel (`MatchSession`'s step-mode section) and
	// every machine obeys the same message.
	//
	// **F7 is different, and not host-restricted.** It arms `stateVerify.ts`'s per-frame full-state
	// stream — diagnostics about what *this* machine sees, not a decision about what frame anyone
	// runs — so each machine arms its own independently; see that file's header for the wire and
	// `docs/online-testing.md` for the F9 panel's `verify:` line.
	//
	// A plain `keydown` listener rather than a controlwrap binding, deliberately: it has to keep
	// working when the game screen is not the active UI (paused, dev panel open), and a developer
	// surface is the one place exempt from "buttons are glyphs, never key names".

	private onDebugKey = (e: KeyboardEvent): void => {
		if (e.repeat || !this.game || !isDevMode()) return;
		switch (e.key) {
			case 'F1':
				e.preventDefault();
				this.runner.toggleStepMode();
				break;
			case 'F2':
				e.preventDefault();
				if (this.runner.inspectingHistory) this.resumeFromHistory();
				else this.runner.stepOnce();
				break;
			case 'F3':
				e.preventDefault();
				this.saveDevState();
				break;
			case 'F4':
				e.preventDefault();
				this.loadDevState();
				break;
			case 'F7':
				e.preventDefault();
				this.stateVerify?.toggle();
				break;
			case 'F10':
				e.preventDefault();
				this.moveInHistory(-1);
				break;
			case 'F11':
				e.preventDefault();
				this.moveInHistory(1);
				break;
		}
	};

	/** F10/F11. Deliberately local-only: {@link frameHistory} is never created for a session. */
	private moveInHistory(direction: -1 | 1): boolean {
		if (!this.runner.moveInHistory(direction)) return false;
		audio.se('move');
		this.requestUpdate();
		return true;
	}

	/**
	 * F2 while inspecting history: abandon the old future and resume the ordinary 60 Hz loop from
	 * this exact frame. This is a branch operation, not the usual one-frame step command.
	 */
	private resumeFromHistory(): void {
		this.runner.resumeFromHistory();
		audio.se('select');
		this.requestUpdate();
	}

	/**
	 * F3 — the live frame, as text, in the dev state box (and therefore in localStorage, so it
	 * survives the reload that every code change goes through). The F9 panel shows the same text
	 * and lets it be edited by hand; F4 loads back whatever is in there.
	 */
	saveDevState(): void {
		devState.write(this.saveSlots.exportJSONState());
		audio.se('select');
	}

	/**
	 * F4 — hold the state in the box.
	 *
	 * Offline that is a local restore. Online it is the host publishing a state for the whole
	 * match, which is the same hard jump a pause's resync performs — refused during a network
	 * pause, which has a sync of its own in flight and must not have a second one fighting it.
	 */
	loadDevState(): boolean {
		if (!this.runner.drivesFrames) return false;
		const json = devState.read();
		if (!json) return false;
		if (this.session?.pause) {
			console.warn('[dev] F4 is refused while the match is paused — resume, then load.');
			return false;
		}
		try {
			this.saveSlots.importJSONState(json);
		} catch (err) {
			console.warn('[dev] the state box does not parse:', err);
			return false;
		}
		this.runner.commitLoad();
		audio.se('back');
		return true;
	}

	/**
	 * The runner's `onJump` hook: a hard jump (pause sync, F4 load, resync, history step) has
	 * replaced the state, and the runner has already put its own timeline straight.
	 */
	private presentJump(state: PongState): void {
		this.finished = false;
		// The restored frame has already been seen once; do not replay its sounds, and do not
		// treat the frames after it as already presented either.
		this.lastPresentedTick = state.tick;
		// Explosions are the one exception to "do not replay its sounds": a jump can reveal, move
		// or cancel one, and unlike the rest of `presentEvents` (one-shot events, nothing to
		// resync) an explosion is ongoing state that has to be put right immediately, the same way
		// the render below already is.
		this.explosionAudio.sync(state.explosions, state.tick);
		this.renderer?.draw(state);
		this.updateScoreboard();
		this.updateVirtualPad();
	}

	/**
	 * The runner's `onRecovered` hook: a rollback recovery corrected the timeline in place, and
	 * `state` is its former tip. Refreshed without replaying one-shot effects from the repaired frames.
	 */
	private presentRecovered(state: PongState): void {
		this.explosionAudio.sync(state.explosions, state.tick);
		this.renderer?.draw(state);
		this.updateScoreboard();
		this.updateVirtualPad();
	}

	//pause========================================================

	/**
	 * The controller that asked to pause this frame, or undefined if nobody did.
	 *
	 * A match runs in UIInputMode.multi, where the shared UI channel carries only the *main*
	 * player's device — so reading `ips.system` alone (what this used to do) made seat 1 the
	 * only person who could stop the game. Everyone who is actually playing is read from their
	 * own channel instead, so any of them can press start.
	 *
	 * The keyboard is the exception, and it needs no seat: Escape is a fixed system key
	 * (controlwrap never lets a player map it away), so it arrives on `ips.system` with no
	 * controller attached. That case reports ControllerId.SYSTEM — "a keyboard did this" —
	 * which is all the pause menu needs in order to open the right controls panel.
	 */
	private pauseRequestedBy(ips: InputGroup): number | undefined {
		for (const p of this.config.players) {
			if (p.cpu) continue; // a CPU seat has no controller to press start on
			const ip = ips.player[p.controllerIndex];
			if (ip && PAUSE(ip)) return p.controllerIndex;
		}
		if (this.watching) {
			for (const key in ips.player) if (PAUSE(ips.player[Number(key)]!)) return Number(key);
		}
		// Escape — the way out that works from any seat, and never belongs to one.
		if (PAUSE(ips.system)) return ControllerId.SYSTEM;
		return undefined;
	}

	/**
	 * Which controller opened the pause menu. The menu prints it ("Paused by Gamepad 2") and
	 * its Controls entry edits *that* device, so the player who stopped the game is the one
	 * whose buttons they get to fix. ControllerId.SYSTEM means a keyboard's Escape key.
	 */
	get pauser(): number {
		return this.pausedBy;
	}

	/** Human-readable name of {@link pauser}, for the pause menu's heading. */
	pauserName(): string {
		// Somebody else's machine: which controller they used is their business and is not
		// replicated. The player's name is the answer to "who stopped this" there.
		if (this.remotePauser !== undefined) return this.remotePauser;
		const by = this.pausedBy;
		if (ControllerId.isVirtual(by)) return t('Virtual gamepad');
		if (ControllerId.isKeyboard(by)) return t('Keyboard {{n}}', { n: by + 1 });
		if (!ControllerId.isGamepad(by)) return t('Keyboard');
		const cw = ControlWrap.getInstance();
		const seat = cw.getIndexs().filter(ControllerId.isGamepad).indexOf(by) + 1;
		return cw.getName(by) || t('Gamepad {{n}}', { n: seat });
	}

	/**
	 * Stop the match — locally when there is nobody else in it, and by asking everybody otherwise.
	 *
	 * Online this returns without opening anything: the pause is not a fact until the session has
	 * recorded it, and the session announces it back through {@link wirePause} on the very same
	 * turn. That gives one path for "I paused" and "somebody else did", which is what stops the
	 * two from drifting into different menus with different rules.
	 */
	openPause(by: number = ControllerId.SYSTEM): void {
		if (this.watching) {
			// The match is the players' to stop: this machine gets the menu, over a match that goes on.
			this.pausedBy = by;
			ControlWrap.getInstance().uiInputMode = UIInputMode.single;
			this.showPause();
			return;
		}
		if (this.session) {
			if (!this.runner.started || this.session.pause) return;
			this.pausedBy = by; // remembered for the menu; the announcement is what opens it
			this.session.requestPause(this.game.fullState!.tick);
			return;
		}
		this.pausedBy = by;
		this.setPaused(true);
		this.showPause();
	}

	private showPause(): void {
		void import('./PausePanel').then(({ PausePanel }) => {
			const p = document.createElement(PausePanel.tag) as InstanceType<typeof PausePanel>;
			p.game = this;
			this.pausePanel = p;
			UIMaster.instance.showPanel(p as never);
		});
	}

	/**
	 * The three things a networked pause does to this screen, and nothing else lives here.
	 *
	 * The protocol itself — who may stop the match, who may start it, and the state everybody is
	 * forced onto in between — is `MatchSession`'s, deliberately: this screen is a renderer
	 * of a simulation, and "are we all on frame 4102" is not a rendering question.
	 */
	private wirePause(session: PongMatchSession): void {
		// The snapshot a pause sync and the pulse hash read, the hard jump a sync performs, checkpoint
		// recovery, and replicated step mode — the game-agnostic half, which is the runner's.
		this.runner.wire(session);
		session.onPeerLost((id, wasHost, why) => {
			// Everybody says goodbye at once when the host ends the match; none of that is news to a
			// screen already on its way out.
			if (this.endingMatch) return;
			this.setMissing(id, false);
			if (id === netSource()?.self()?.id) {
				roomNotice(t('You were out of contact for too long. The match went on without you.'));
				this.leaveMatch();
			} else if (wasHost) {
				const host = netSource()
					?.currentRoom()
					?.members.find((member) => member.isHost)?.id;
				if (host && host !== id && session.migrateHost(host)) this.noteGone(id, why);
				else if (host === id && why === 'left') this.matchEnded();
				else this.hostLeft();
			} else {
				this.dropPeer(id);
				this.noteGone(id, why);
			}
		});
		session.onConnection((id, what) => {
			const back = what === 'resumed' && this.missing.has(id);
			this.setMissing(id, what === 'interrupted');
			if (back) this.say(t('{{who}} is back.', { who: this.peerName(id) }));
		});
		// A desync used to be silent, and silence is what made it an argument rather than a bug
		// report. Said out loud, with the frame — see `MatchSession.checkHash`.
		session.onDesync((frame) => this.say(t('Out of sync at frame {{n}}.', { n: frame })));
		session.onPauseChange((info) => {
			if (!info) {
				this.setPaused(false);
				this.closePause();
				return;
			}
			this.remotePauser = info.self ? undefined : this.peerName(info.by);
			if (!this.paused) {
				this.closePause(); // the menu a watcher had open
				this.setPaused(true);
				this.showPause();
			}
			// `ready` flipping is what unlocks the Resume button — the menu is already up by then.
			else this.pausePanel?.requestUpdate();
		});
	}

	private closePause(): void {
		const p = this.pausePanel;
		this.pausePanel = undefined;
		void p?.close();
	}

	/** A peer's name as the room knows it — the pause menu says who stopped the match. Checked
	 *  against the cache first so a peer who has already left still gets their name, not the
	 *  generic fallback. */
	private peerName(id: string): string {
		return (
			this.peerNames.get(id) ??
			netSource()
				?.currentRoom()
				?.members.find((m) => m.id === id)?.name ??
			t('Another player')
		);
	}

	/** Both input gates — the session's lockstep one and the rollback driver's — via the runner. */
	private dropPeer(id: string): void {
		this.setMissing(id, false);
		this.runner.dropPeer(id);
	}

	/** A machine that only watches holds nobody up, unless it is the host. */
	private setMissing(id: string, missing: boolean): void {
		const holdsUp = (): boolean => id === this.hostPeerId || !!this.session?.seatsForPeer(id).length;
		if (missing && holdsUp()) this.missing.add(id);
		else if (!this.missing.delete(id)) return;
		clearInterval(this.missingTimer);
		if (this.missing.size) this.missingTimer = window.setInterval(() => this.requestUpdate(), 250);
		this.requestUpdate();
	}

	private renderMissing() {
		const ids = [...this.missing];
		if (!ids.length || this.finished || this.endingMatch) return '';
		const left = ids.map((id) => this.session?.peerStats(id)).map((s) => (s ? s.timeoutMs - s.silentMs : 0));
		const seconds = Math.max(0, Math.ceil(Math.max(...left) / 1000));
		return html`<div
			class="missing pointer-events-none absolute left-1/2 top-[30%] flex -translate-x-1/2 items-center gap-5 rounded-xl bg-black/80 px-7 py-3 text-amber-300"
		>
			<div>
				<div class="text-[1.4rem] font-black">
					${t('No contact with {{who}}', { who: ids.map((id) => this.peerName(id)).join(' · ') })}
				</div>
				<div class="text-[1.1rem] font-bold text-white/80">${t('Reconnecting…')}</div>
			</div>
			<div class="text-[2.8rem] font-black tabular-nums leading-none">${seconds}</div>
		</div>`;
	}

	/**
	 * Say out loud that a machine still in the room is out of the match: its player quit it
	 * (`MatchSession.declareLeaving`), or its heartbeat timed out (a frozen tab). One that left the
	 * *room* is announced by the room panel, on every screen.
	 */
	private noteGone(id: string, reason: 'left' | 'timeout'): void {
		const who = this.peerName(id);
		this.say(reason === 'left' ? t('{{who}} left the match.', { who }) : t('{{who}} lost connection.', { who }));
	}

	private say(note: string): void {
		this.lostNote = note;
		this.requestUpdate();
		if (this.lostTimer) clearTimeout(this.lostTimer);
		this.lostTimer = window.setTimeout(() => {
			this.lostNote = '';
			this.lostTimer = 0;
			this.requestUpdate();
		}, LOST_NOTE_MS);
	}

	/** True while this machine is not allowed to restart the match by itself — see `PausePanel`. */
	get pauseInfo() {
		return this.session?.pause ?? null;
	}

	/**
	 * Called by the pause menu's Resume. Online it is a request that the session may refuse or
	 * defer; offline it is the thing itself.
	 *
	 * Not named `resume` — `DguScreen.resume` is the screen-lifecycle hook (a suspended screen
	 * coming back), and a match resuming is a different event that happens to share the word.
	 */
	resumeMatch(): void {
		if (this.watching && !this.paused) {
			this.closePause();
			ControlWrap.getInstance().uiInputMode = UIInputMode.multi;
			return;
		}
		if (this.session) {
			this.session.requestResume();
			return;
		}
		this.setPaused(false);
		this.closePause();
	}

	setPaused(v: boolean): void {
		this.paused = v;
		// A stopped match is not a stalled one, and a resumed one must not repay the time it spent
		// stopped as a big dt jump.
		this.runner.pauseChanged(v);
		// A pause menu is a menu: whoever reached for a controller to bring it up is the one
		// person driving it, so every device drives it. The match itself is the opposite —
		// four seats pressing their own keys, none of them touching a shared cursor.
		ControlWrap.getInstance().uiInputMode = v ? UIInputMode.single : UIInputMode.multi;
		this.updateVirtualPad();
	}

	//virtual pad show/hide (strict rule)==========================

	/**
	 * The pad is for the one human who started the game by touching the glass (title screen →
	 * useVirtualPadPlayer → their seat's controllerIndex is the virtual pad). A keyboard or
	 * gamepad player on a touch-capable laptop never gets one.
	 */
	private usesVirtualPad(): boolean {
		return isTouchDevice() && this.config.players.some((p) => !p.cpu && ControllerId.isVirtual(p.controllerIndex));
	}

	updateVirtualPad(): void {
		if (!this.vpad) return;
		const want = settings.get().virtualPad.enabled && this.game?.fullState!.phase !== Phase.ended && !this.paused;
		if (want) this.vpad.show();
		else this.vpad.hide();
	}

	//scoreboard===================================================

	private updateScoreboard(): void {
		const s = this.game.fullState!;
		const mp = this.config.targetScore - 1; // one point from winning → flash
		const timeStr = this.config.timeLimitSec > 0 ? `${Math.ceil(s.timeLeftSec)}` : '';
		const key = `${s.scores[0]}|${s.scores[1]}@${timeStr}`;
		if (key === this.lastScoreKey) return;
		this.lastScoreKey = key;

		const setSide = (sel: string, score: number) => {
			const el = this.querySelector(sel) as HTMLElement | null;
			if (!el) return;
			el.textContent = String(score);
			// font grows with the score; flashes amber at match point
			el.style.fontSize = Math.min(3 + score * 0.7, 9) + 'rem';
			const matchPoint = score >= mp;
			el.classList.toggle('animate-pulse', matchPoint);
			el.classList.toggle('text-accent', matchPoint);
			el.classList.toggle('text-white', !matchPoint);
		};
		setSide('.score-left', s.scores[0]);
		setSide('.score-right', s.scores[1]);
		const t = this.querySelector('.score-time');
		if (t) t.textContent = timeStr ? `${timeStr}s` : '';
	}

	render() {
		const waiting = this.waitLine();
		const historyFrame = this.frameHistory?.currentFrame;
		const historyLatest = this.frameHistory?.latestFrame;
		return html`<div class="canvas-host absolute inset-0"></div>
			${this.renderMissing()}
			${
				waiting
					? html`<div class="pointer-events-none absolute inset-0 grid place-items-center bg-black/60">
							<span class="text-[1.6rem] font-bold tracking-wide text-white/80">${waiting}</span>
						</div>`
					: ''
			}
			${
				/* Dev surfaces, both of them: plain key names on purpose (root AGENTS.md rule 4's
				  one exemption), and neither can appear in a build a player runs. */ ''
			}
			${
				this.runner.inspectingHistory
					? html`<div
							class="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded bg-black/75 px-3 py-1
								font-mono text-[0.9rem] text-cyan-200"
						>
							HISTORY PLAYBACK · FRAME ${historyFrame ?? '—'} / ${historyLatest ?? '—'} · F10 BACK · F11
							FORWARD · F2 RESUME HERE
						</div>`
					: this.runner.stepping
						? html`<div
								class="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded bg-black/70 px-3 py-1
								font-mono text-[0.9rem] text-amber-300"
							>
								STEP MODE · F2 = one frame · F1 = off
							</div>`
						: ''
			}
			${
				this.lostNote
					? html`<div
							class="pointer-events-none absolute top-1/3 left-1/2 -translate-x-1/2 rounded bg-black/75 px-4 py-2
								text-[1.1rem] font-bold text-red-300"
						>
							${this.lostNote}
						</div>`
					: ''
			}
			<div
				class="score-left absolute top-4 left-8 font-black leading-none tracking-tight pointer-events-none drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)]"
			></div>
			${
				this.watching
					? html`<div
							class="pointer-events-none absolute bottom-4 left-6 rounded bg-black/60 px-2 text-[1rem] font-bold text-amber-300"
						>
							${t('Watching')}
						</div>`
					: ''
			}
			<div
				class="score-time absolute top-6 left-1/2 -translate-x-1/2 text-[1.6rem] font-bold tabular-nums text-white/70 pointer-events-none"
			></div>
			<div
				class="score-right absolute top-4 right-8 text-right font-black leading-none tracking-tight pointer-events-none drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)]"
			></div>`;
	}
}
register(GameScreen);
