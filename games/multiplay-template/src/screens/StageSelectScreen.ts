// Venue select — reached by everyone once character select's countdown elapses. Every member can
// move a cursor across the visible swatches and their names travel in `vote:venue`; only the host
// can commit one. This is advisory cursor applied to a grid: unlike a selector/dropdown, every
// possible destination is visibly laid out, so each suggestion has somewhere truthful to draw.
//
// **One grid, no button row.** Confirming a swatch *is* confirming the venue — an [OK] button
// under a list where every entry is already a confirmable target only asks the player to press
// confirm twice. Random is not a button either: it is the last entry of the same list, drawn with
// a `?`, so it is somewhere the cursor already goes rather than a control that lives off to the
// side. And Back is cancel, the button that means back everywhere else in this game.
//
// The colours come from `game/venues.ts`, never from `PALETTE`: a venue is a *background*, and the
// character palette is what stands on it — see that file's header for why they may not be the
// same list.
//
// The host can also go back to character select — `phase` reverts to `'charselect'`, and every
// client (host included) reacts to that the same single way it reacted to `'stageselect'` in the
// first place; see OnlineCharSelectScreen's own header for why that is one reactive code path,
// not a host-special-cased direct call plus a separate guest one.
//
// Confirming the venue is what starts the match, online included. `phase: 'starting'` is the last
// thing the lobby ever says: from there the match has its own protocol (`MatchSession` —
// host publishes the match, everyone acks once their view is up, host says go) and every peer runs
// the same simulation off the host's seed. This screen's job is only to build the session and hand
// it to the game screen; it does not wait for the handshake, because the handshake is waiting for
// *it* — a peer acks once its game view exists.
import { register, html } from 'domgameui';
import { CANCEL, type Input, type InputGroup } from 'controlwrap';
import { VENUES } from '../game/venues';
import { t, t2 } from '../i18n';
import { nav, routeRoomPhase } from '../app';
import { disconnect, isLocalSource, netSource } from '../net/transport';
import { rosterPatch } from '../net/roster';
import { askToLeaveRoom } from '../net/roomPanel';
import { wireNetLifecycle, wireHostHandover } from './netLifecycle';
import { startMatchFromRoom } from './startMatch';
import { StartHold } from './startHold';
import { AnimScreen } from './transitions';
import '../components';

/** The index of the extra "surprise me" entry — one past the real venues. */
const RANDOM_IDX = VENUES.length;

export class StageSelectScreen extends AnimScreen {
	static readonly tag = 'app-stageselect';
	/** Destroyed on exit, for the same reason as `OnlineCharSelectScreen` — see its own note: a
	 *  screen kept mounted is never disconnected, so its `NetSource` listeners outlive it. */
	static suspendOnExit = false;

	private off: (() => void)[] = [];
	private confirming = false;
	/** Both one-shot: `'room'` keeps firing for every later write, and each repeat reports the same
	 *  phase as the write that actually changed it — see `checkPhase`. */
	private started = false;
	private leaving = false;
	/** Has `phase: 'stageselect'` been observed at least once — see {@link checkPhase}. */
	private sawPhase = false;
	/** start/escape opens the match rules — see {@link captureAllInput}. */
	private readonly startHold = new StartHold();

	connectedCallback(): void {
		super.connectedCallback();
		const src = netSource();
		if (src) {
			this.off.push(
				src.on('room', () => {
					this.checkPhase();
					this.requestUpdate();
				})
			);
			this.off.push(src.on('members', () => this.requestUpdate()));
			this.off.push(...wireNetLifecycle(src));
			this.off.push(...wireHostHandover(src));
		}
		// Seeded from the room, not only from a later event — see `OnlineCharSelectScreen`'s copy of
		// this line for the failure it prevents. This screen is reached *because* `phase` turned
		// `'stageselect'`, and that write was heard by the screen before it, not by this one.
		if (this.room?.room.data.phase === 'stageselect') this.sawPhase = true;
	}

	disconnectedCallback(): void {
		for (const f of this.off) f();
		this.off = [];
		super.disconnectedCallback();
	}

	private get room() {
		return netSource()?.currentRoom() ?? null;
	}

	private get isHost(): boolean {
		return this.room?.members.find((m) => m.isSelf)?.isHost === true;
	}

	/**
	 * Every client, including the host, only ever *reacts* to `phase` — see this file's header.
	 *
	 * Reacting is not the same as being told: `phase` stays `'starting'` after the write that set
	 * it, so every subsequent room-data change re-delivers it, and an unguarded branch here opens
	 * another alert (or builds another character-select screen) each time.
	 */
	private checkPhase(): void {
		const phase = this.room?.room.data.phase;
		if (phase === 'stageselect') this.sawPhase = true;
		if (phase === 'starting') {
			if (this.started) return;
			this.started = true;
			routeRoomPhase('stage', phase, () => this.startMatch(), nav);
		} else if (phase === 'charselect') {
			if (this.leaving) return;
			this.leaving = true;
			routeRoomPhase('stage', phase, undefined, nav);
		} else if (phase === undefined && this.sawPhase && !isLocalSource()) {
			// The room was rolled back to a lobby: its host left mid-selection, and the player who
			// inherited it reopened it (`netLifecycle.wireHostHandover`). Guarded on having seen
			// the phase first, for the same reason character select is: a room-data event can
			// arrive before the write that put us here, and reacting to that would throw everyone
			// out of a match that was starting perfectly normally.
			if (this.leaving) return;
			this.leaving = true;
			routeRoomPhase('stage', phase, undefined, nav);
		}
	}

	/** Everyone has agreed on a venue — run the match. Shared with `ResultScreen`'s Rematch, which
	 *  reacts to the very same `phase: 'starting'` write — see `startMatch.ts`. */
	private startMatch(): void {
		const r = this.room;
		if (!r) return;
		startMatchFromRoom(r);
	}

	/**
	 * Confirming a swatch is confirming the venue — see this file's header.
	 *
	 * `RANDOM_IDX` is the one entry that is not a colour: it rolls a real venue and commits that,
	 * so what everyone else receives is an ordinary `fieldColor` and no screen anywhere has to
	 * know the word "random".
	 */
	private pick(i: number): void {
		if (!this.isHost || this.confirming) return;
		const idx = i === RANDOM_IDX ? Math.floor(Math.random() * VENUES.length) : i;
		void this.commit(VENUES[idx]!.color);
	}

	private async commit(fieldColor: string): Promise<void> {
		const src = netSource();
		if (!src) return;
		this.confirming = true;
		this.requestUpdate();
		try {
			await src.setRoomData({ fieldColor, phase: 'starting', ...rosterPatch(this.room?.members ?? []) });
		} finally {
			this.confirming = false;
			this.requestUpdate();
		}
	}

	/** Record my current suggestion. `setSelfData` is the transport-enforced write boundary. */
	private reportVote(i: number): void {
		void netSource()
			?.setSelfData({ 'vote:venue': String(i) })
			.catch(() => undefined);
	}

	private venueVoters(i: number): string {
		return (this.room?.members ?? [])
			.filter((member) => member.data['vote:venue'] === String(i))
			.map((member) => member.name)
			.join(' · ');
	}

	private back = (): void => {
		void netSource()?.setRoomData({ phase: 'charselect', fieldColor: null, hoverIdx: null });
	};

	/** As in char select: a local match has no room list behind it. */
	private leave(): void {
		if (isLocalSource()) {
			disconnect();
			nav.toMenu();
			return;
		}
		askToLeaveRoom();
	}

	/**
	 * Cancel is Back — for the host, to character select; for a guest, out of the room.
	 *
	 * There is no [Back] button any more (see the header), so this is the whole of it. A guest has
	 * nothing to go back *to* on this screen — the phase is the host's to move — so for them cancel
	 * keeps meaning what it means on every other in-room screen.
	 */
	/**
	 * Back means two different things here depending on who you are, and `escape` opens the rules
	 * — neither is guessable, and both used to be a line of prose under the grid saying
	 * "Confirm a venue to start · Cancel goes back · Start opens the rules" in words rather than
	 * buttons. The bar draws them as this player's actual keys, and they can be clicked.
	 */
	getHints() {
		return [
			{ action: 'cancel' as const, label: this.isHost ? t2('Back') : t2('Leave the room') },
			{ action: 'escape' as const, label: t2('Match rules') },
		];
	}

	captureInput(ip: Input): boolean {
		// Cancel, and not escape: escape opens the match rules here, and read as a cancel too it
		// sent the host back to character select — and a guest out of the room — on the way.
		if (!CANCEL(ip)) return false;
		if (this.isHost && !this.confirming) this.back();
		else if (!this.isHost) this.leave();
		return true;
	}

	/**
	 * start / escape opens the match rules — the same panel character select opens, for the same
	 * reason: this is the last moment before the match, and it is where "actually, first to 7"
	 * occurs to people. Everyone may open it to make advisory suggestions; only the host commits.
	 *
	 * No hold-to-leave here, unlike character select: cancel already means "back" on this screen
	 * (to character select for the host, out of the room for a guest), so there is nothing for a
	 * hold to be the safer version of.
	 */
	captureAllInput(ips: InputGroup): boolean {
		if (this.startHold.update(ips) !== 'tap') return false;
		this.startHold.reset();
		if (!this.confirming) nav.toRulesModal();
		return true;
	}

	render() {
		const r = this.room;
		if (!r) return html`<div class="grid h-full place-items-center text-white/50">${t('Not in a room.')}</div>`;
		const host = this.isHost;
		// What the room is on right now, so the grid says where you already are rather than
		// starting blank. There is no separate "picked" state to hold: confirming *is* the choice.
		const current = r.room.data.fieldColor;

		return html`<div class="absolute inset-0 grid place-items-center">
			<div
				class="flex max-h-[calc(92*var(--rootH))] w-[36rem] flex-col items-center gap-4 rounded-2xl border border-white/10 bg-[#0d0f18]/95 p-8 shadow-2xl backdrop-blur"
			>
				<h1 class="text-[2rem] font-black tracking-wide">${t('Choose a venue')}</h1>

				<app-grid name="venue" each-row="5" .loopCursor=${false} class="block">
					${VENUES.map(
						(v, i) =>
							html`<app-colorswatch
								.color=${v.color}
								.caption=${t(v.name)}
								?lock=${this.confirming}
								.mine=${host && current === v.color}
								.hovers=${this.venueVoters(i)}
								.onHover=${() => this.reportVote(i)}
								@callback=${() => this.pick(i)}
							></app-colorswatch>`
					)}
					${
						/* Random is an entry, not a button — see the header. It borrows the first venue's
						  colour only so the box is not a hole in the row; the `?` is what it says. */ ''
					}
					<app-colorswatch
						.color=${'#141824'}
						.glyph=${'?'}
						.caption=${t('Random')}
						?lock=${this.confirming}
						.hovers=${this.venueVoters(RANDOM_IDX)}
						.onHover=${() => this.reportVote(RANDOM_IDX)}
						@callback=${() => this.pick(RANDOM_IDX)}
					></app-colorswatch>
				</app-grid>

				${
					/* The host's "Confirm a venue · Cancel goes back · Start opens the rules" line
					   lived here. It is the hint bar's now (see getHints) — same three facts, drawn
					   as buttons instead of their names, and clickable. What is left is the one
					   thing that is *not* a control: whether it is your turn to act at all. */ ''
				}
				<div class="text-[0.95rem] text-white/50">
					${host ? (this.confirming ? t('Starting…') : '') : t('The host decides what happens next.')}
				</div>
			</div>
		</div>`;
	}
}
register(StageSelectScreen);
