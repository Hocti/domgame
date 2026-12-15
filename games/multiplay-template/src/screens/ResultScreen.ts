// The match just ended. Every machine reaches this screen the same way — `GameScreen.finish()`
// calls it off the identical, deterministic frame the lockstep simulation ended on — so *arriving*
// here needs no protocol of its own.
//
// What happens **next** does, and that used to be the bug: Rematch called `nav.toGame` straight
// away, with no session and no regard for who else was in the room. A guest who pressed it started
// a lone, unsynchronised simulation while the host was still looking at this very screen; if the
// host then pressed it too, two machines were each running a match the other had never heard of.
//
// Online, this screen is a lobby screen like every other one downstream of the waiting room: only
// the host may decide what happens next, that decision is one reliable `phase` write, and every
// client — the host included — only ever *reacts* to it (see `StageSelectScreen`'s own header for
// why that is one code path, not a host-special-cased call plus a separate guest one). Rematch
// reuses the exact `phase: 'starting'` write and the exact `startMatchFromRoom` that begins every
// match, so a guest that reads the room slightly differently than the host cannot happen — there is
// only the one path. Back to character select reuses `phase: 'charselect'`, the same undo
// `StageSelectScreen`'s own Back already performs.
//
// There is deliberately no way *out of the room* from here. A match ending is not a reason to
// disband the room, and a [Back to menu] sitting under the cursor of four players made leaving the
// easiest thing on the screen — one stray confirm and the room is gone for everyone. Leaving is
// still one screen away — character select's hold-to-leave — or in the room panel.
import { register, html } from 'domgameui';
import type { MatchResult } from '../game/types';
import { audio } from '../audio/AudioBus';
import { t } from '../i18n';
import { nav, routeRoomPhase } from '../app';
import { netSource } from '../net/transport';
import { rosterPatch } from '../net/roster';
import { wireNetLifecycle, wireHostHandover } from './netLifecycle';
import { startMatchFromRoom } from './startMatch';
import { AnimScreen } from './transitions';
import '../components';

// Game-specific screen (part of the replaceable Pong flow).
export class ResultScreen extends AnimScreen {
	static readonly tag = 'app-result';
	/** Destroyed on exit, for the same reason as `StageSelectScreen` — see its own note: a screen
	 *  kept mounted is never disconnected, so its `NetSource` listeners outlive it. */
	static suspendOnExit = false;
	result!: MatchResult;

	private off: (() => void)[] = [];
	private confirming = false;
	/** Has this machine's own `phase: 'result'` write (or someone else's) been observed — see
	 *  {@link checkPhase}. Without this, the *stale* `'starting'` the match itself began with —
	 *  still sitting in room data, because nothing has written `phase` since — would be read as a
	 *  brand new Rematch the instant this screen subscribes. */
	private sawPhase = false;
	/** Both one-shot, for the same reason `StageSelectScreen`'s are. */
	private started = false;
	private leaving = false;

	async enterAni() {
		audio.se('score');
		await super.enterAni();
	}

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
			// Stamp the room with "we are on the result screen" so a *later* `'starting'` or
			// `'charselect'` write (the host's Rematch / Change rules) can be told apart from the one
			// still sitting there from before the match — see {@link sawPhase}. Only the host writes,
			// matching every other `phase` write in this game (`setRoomData` refuses anyone else's).
			// `hoverIdx` goes with it: a stale one left over from the venue screen means nothing here.
			if (this.isHost) void src.setRoomData({ phase: 'result', hoverIdx: null });
			// Seeded from the room as well as from the stamp above — a guest that arrived here on a
			// room already reading `'result'` (a rematch it did not play, a rejoin) would otherwise
			// wait for a write that has already happened. Same line, same reason, in
			// `OnlineCharSelectScreen` and `StageSelectScreen`.
			if (this.room?.room.data.phase === 'result') this.sawPhase = true;
			this.checkPhase();
		}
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

	/** Every client, including the host, only ever *reacts* to `phase` — see this file's header. */
	private checkPhase(): void {
		const phase = this.room?.room.data.phase;
		if (phase === 'result') this.sawPhase = true;
		if (!this.sawPhase) return;
		if (phase === 'starting') {
			if (this.started) return;
			this.started = true;
			const r = this.room;
			if (r) routeRoomPhase('result', phase, () => startMatchFromRoom(r), nav);
		} else if (phase === 'charselect') {
			if (this.leaving) return;
			this.leaving = true;
			routeRoomPhase('result', phase, undefined, nav);
		} else if (phase === undefined) {
			// The host left this very screen and whoever inherited the room reopened it — the same
			// rollback every other in-room screen reacts to; see `netLifecycle.wireHostHandover`.
			if (this.leaving) return;
			this.leaving = true;
			routeRoomPhase('result', phase, undefined, nav);
		}
	}

	/**
	 * Host only online; unguarded when there is no room at all.
	 *
	 * Not gated on `isLocalSource()`: by the time a local (couch/single-player) match reaches this
	 * screen the room is already gone — `StageSelectScreen.startMatch` disconnects it before
	 * building the game, the same way it always dropped the room once a match had everything it
	 * needed from it. `this.room` is the one question that tells local and online apart here.
	 */
	private rematch(): void {
		if (!this.room) {
			nav.toGame(this.result.config);
			return;
		}
		if (!this.isHost || this.confirming) return;
		void this.commit({ phase: 'starting', ...rosterPatch(this.room.members) });
	}

	/**
	 * Host only online, same undo `StageSelectScreen`'s own Back performs: `phase: 'charselect'`
	 * puts the whole room back on the seat picker — where the rules are also reachable, via the
	 * rules modal, which is why this is not a rules button.
	 *
	 * Local has no room left to roll back (see {@link rematch}), so it opens a fresh one on the
	 * last rules used — exactly what [Local game] does — and lands on the same screen.
	 */
	private backToCharSelect(): void {
		if (!this.room) {
			nav.singlePlay();
			return;
		}
		if (!this.isHost || this.confirming) return;
		void this.commit({ phase: 'charselect', fieldColor: null, hoverIdx: null });
	}

	private async commit(patch: Record<string, string | null>): Promise<void> {
		const src = netSource();
		if (!src) return;
		this.confirming = true;
		this.requestUpdate();
		try {
			await src.setRoomData(patch);
		} finally {
			this.confirming = false;
			this.requestUpdate();
		}
	}

	/** Every member may suggest an action; only `rematch` / `backToCharSelect` may commit it. */
	private reportVote(i: number): void {
		void netSource()?.setSelfData({ 'vote:result': String(i) }).catch(() => undefined);
	}

	private voters(i: number): string {
		return (this.room?.members ?? [])
			.filter((member) => member.data['vote:result'] === String(i))
			.map((member) => member.name)
			.join(' · ');
	}

	render() {
		const { scores, winner, config } = this.result;
		const r = this.room;
		const host = this.isHost;
		// Online, only the host decides what happens next; guests may still place advisory cursors.
		const guestWaits = !!r && !host;
		const swatches = (team: 'left' | 'right') =>
			config.players
				.filter((p) => p.team === team)
				.map(
					(p) =>
						html`<span
							class="h-5 w-5 rounded border border-white/20"
							style=${`background:${p.color}`}
						></span>`
				);
		const teamBox = (team: 'left' | 'right') => {
			const win = winner === team;
			return html`<div
				class="flex-1 rounded-2xl border-2 p-5 ${
					win ? 'dgu-selected border-accent bg-accent/10' : 'border-white/15 bg-white/[0.03]'
				}"
			>
				<div class="text-sm font-black uppercase tracking-widest ${win ? 'text-accent' : 'text-white/50'}">
					${team === 'left' ? t('LEFT') : t('RIGHT')}
				</div>
				<div class="my-2 text-[4rem] font-black leading-none ${win ? 'text-accent' : 'text-white'}">
					${scores[team]}
				</div>
				<div class="flex justify-center gap-1.5">${swatches(team)}</div>
			</div>`;
		};
		const title = winner === 'draw' ? t('Draw!') : winner === 'left' ? t('Left team wins!') : t('Right team wins!');
		return html`<div class="absolute inset-0 grid place-items-center">
			<div
				class="w-[40rem] rounded-2xl border border-white/10 bg-[#0d0f18]/95 p-8 text-center shadow-2xl backdrop-blur"
			>
				<h1 class="mb-6 text-[2.4rem] font-black tracking-wide ${winner === 'draw' ? '' : 'text-accent'}">
					${title}
				</h1>
				<div class="mb-7 flex items-stretch gap-4">
					${teamBox('left')}
					<div class="grid place-items-center text-[1.5rem] font-black text-white/40">VS</div>
					${teamBox('right')}
				</div>
				<app-list class="flex flex-col gap-3 text-[1.3rem]">
					<app-btn
						?lock=${this.confirming}
						.hovers=${this.voters(0)}
						.onHover=${() => this.reportVote(0)}
						@callback=${() => this.rematch()}
						>${t('Rematch')}</app-btn
					>
					<app-btn
						?lock=${this.confirming}
						.hovers=${this.voters(1)}
						.onHover=${() => this.reportVote(1)}
						@callback=${() => this.backToCharSelect()}
						>${t('Back to character select')}</app-btn
					>
				</app-list>
				${
					guestWaits
						? html`<div class="mt-4 text-[0.95rem] text-white/50">${t('The host decides what happens next.')}</div>`
						: ''
				}
			</div>
		</div>`;
	}
}
register(ResultScreen);
