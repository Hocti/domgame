// The match rules — a host-only panel, opened with **start / escape from character or venue
// select** (`screens/startHold.ts`), and not a step anybody has to walk through.
//
// It used to be the gate on [Start game]: a form between the waiting room and character select
// that every match had to pass. That was the wrong place for it twice over — it asked the least
// interesting question first, before anyone had picked a character or even seen the roster, and it
// asked it every single time although the answer changes about once an evening. Now [Start game]
// goes straight to character select with the last rules used, and this is where they are changed:
// on the screen where you can see who they are for, at the moment you decide they are wrong.
//
// **Host only**, as before, and now enforced where it is opened rather than by the button that
// opens it. Everyone else finds out what was picked the way they find out everything else — the
// keys land in room data and every screen reads them back (`net/matchSetup.ts`).
//
// No field colour here — the venue is its own decision, on its own screen (`StageSelectScreen`).
import { register, html, AlertPanel } from 'domgameui';
import { NO, type Input } from 'controlwrap';
import { settings } from '../store/settings';
import { t, t2 } from '../i18n';
import { isLocalSource, netSource } from '../net/transport';
import { WAITS, roomWait } from '../net/roomTuning';
import { rulesFromRoom, rulesToRoom } from '../net/matchSetup';
import { AnimPanel } from './transitions';
import '../components';

const TIME_OPTS: Record<string, number> = { [t2('off')]: 0, '1min': 60, '2min': 120, '3min': 180 };
const timeName = (sec: number) => Object.keys(TIME_OPTS).find((k) => TIME_OPTS[k] === sec) ?? 'off';

const asOptions = (keys: string[]) => keys.map((k) => t(k)).join(',');
const fromOption = (keys: string[], shown: string) => keys.find((k) => t(k) === shown) ?? keys[0];

export class RulesModal extends AnimPanel {
	static readonly tag = 'app-rulesmodal';
	static suspendOnExit = false;

	onContext = 'cancel' as const;
	contextByInfo = true;

	private busy = false;
	private off: (() => void)[] = [];

	captureInput(ip: Input): boolean {
		if (this.handleContextInput(ip)) return true;
		if (NO(ip)) {
			void this.close();
			return true;
		}
		return super.captureInput(ip);
	}

	connectedCallback() {
		this.style.cssText =
			'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(92%,42rem);' +
			'max-height:calc(92*var(--rootH));display:flex;flex-direction:column;' +
			'padding:2rem;border-radius:1rem;background:rgba(10,12,20,.98);color:#fff;border:1px solid rgba(255,255,255,.16);' +
			'box-shadow:0 24px 80px rgba(0,0,0,.75);backdrop-filter:blur(8px)';
		super.connectedCallback();
		const src = netSource();
		if (src) {
			// Votes live in member data, so either a member or room update can change the picture.
			this.off.push(
				src.on('members', () => this.requestUpdate()),
				src.on('room', () => this.requestUpdate())
			);
		}
	}

	disconnectedCallback(): void {
		for (const f of this.off) f();
		this.off = [];
		super.disconnectedCallback();
	}

	private level(name: string): number {
		const el = this.querySelector(`app-radio[name=${name}]`) as unknown as { value: string } | null;
		return el ? parseInt(el.value, 10) : 0;
	}

	/**
	 * Write the rules and go — no phase change, nothing started, nothing locked.
	 *
	 * Confirming is only "these are the rules now". Whoever is on character or venue select carries
	 * on where they were; the keys arrive in room data and every screen that cares reads them back
	 * on its next render, exactly as it does for anything else replicated.
	 */
	private confirm = async (): Promise<void> => {
		const src = netSource();
		if (!src || this.busy || !this.isHost) return;
		const score = this.querySelector('app-radio[name=score]') as unknown as { value: string };
		const tm = this.querySelector('app-radio[name=time]') as unknown as { value: string };
		const rules = {
			...this.rules,
			targetScore: Number(score.value),
			timeLimitSec: TIME_OPTS[fromOption(Object.keys(TIME_OPTS), tm.value)] ?? 0,
			ballSpeed: this.level('ballSpeed'),
			paddleSpeed: this.level('paddleSpeed'),
			paddleLen: this.level('paddleLen'),
			ballAccel: this.level('ballAccel'),
			lineBias: this.level('lineBias'),
		};

		this.busy = true;
		this.requestUpdate();
		try {
			const wait = (this.querySelector('app-radio[name=wait]') as unknown as { value: string } | null)?.value;
			await src.setRoomData({ ...rulesToRoom(rules), ...(wait ? { wait } : {}) });
		} catch (err) {
			this.busy = false;
			this.requestUpdate();
			void AlertPanel.alert(html`${t((err as Error).message)}`);
			return;
		}
		// Remembered, so the next room opens on them — this is where `lastRules` comes from, and
		// [Start game] sends exactly these without asking again.
		settings.set({ lastRules: rules });
		this.busy = false;
		await this.close();
	};

	/** What the room says right now, not what this machine last used — everyone edits one set. */
	private get rules() {
		const room = netSource()?.currentRoom()?.room;
		return room ? rulesFromRoom(room) : settings.get().lastRules;
	}

	private get isHost(): boolean {
		return (
			netSource()
				?.currentRoom()
				?.members.some((m) => m.isSelf && m.isHost) === true
		);
	}

	/** The visible names pointing at one expanded option on this radio row. */
	private votes(control: string): Record<string, string> {
		const members = netSource()?.currentRoom()?.members ?? [];
		return Object.fromEntries(
			members.flatMap((member) => {
				const option = member.data[`vote:${control}`];
				return option === undefined ? [] : [[member.name, option] as const];
			})
		);
	}

	/** A guest's radio movement is a suggestion only; the transport permits this self-data write. */
	private reportVote(control: string, event: CustomEvent<{ value: string }>): void {
		if (this.isHost || this.busy) return;
		void netSource()
			?.setSelfData({ [`vote:${control}`]: event.detail.value })
			.catch(() => undefined);
	}

	render() {
		const last = this.rules;
		const busy = this.busy;
		const host = this.isHost;
		return html`<h2 class="mb-1 shrink-0 text-[1.4rem] font-black uppercase tracking-[0.12em]">
				${t('Match Rules')}
			</h2>
			<div class="mb-4 shrink-0 text-white/60">${t('Only the host sets these.')}</div>
			<app-scroll class="min-h-0 flex-1 text-[1.1rem]">
				<app-radio
					name="score"
					label=${t('Target score')}
					help=${t2('First team to this many points wins the match.')}
					options="3,5,7,11"
					value=${String(last.targetScore)}
					mode="advisory"
					.canCommit=${host}
					.votes=${this.votes('score')}
					?lock=${busy}
					@advisorycursor=${(e: CustomEvent<{ value: string }>) => this.reportVote('score', e)}
				></app-radio>
				<app-radio
					name="time"
					label=${t('Time limit')}
					help=${t2('End the match when the clock runs out — the team ahead wins.')}
					options=${asOptions(Object.keys(TIME_OPTS))}
					value=${t(timeName(last.timeLimitSec))}
					mode="advisory"
					.canCommit=${host}
					.votes=${this.votes('time')}
					?lock=${busy}
					@advisorycursor=${(e: CustomEvent<{ value: string }>) => this.reportVote('time', e)}
				></app-radio>
				<app-radio
					name="ballSpeed"
					label=${t('Ball speed')}
					help=${t2('How fast the ball is served. 1 is gentle, 5 is frantic.')}
					options="1,2,3,4,5"
					value=${String(last.ballSpeed)}
					mode="advisory"
					.canCommit=${host}
					.votes=${this.votes('ballSpeed')}
					?lock=${busy}
					@advisorycursor=${(e: CustomEvent<{ value: string }>) => this.reportVote('ballSpeed', e)}
				></app-radio>
				<app-radio
					name="paddleSpeed"
					label=${t('Paddle speed')}
					help=${t2('How fast a paddle slides along its edge.')}
					options="1,2,3,4,5"
					value=${String(last.paddleSpeed)}
					mode="advisory"
					.canCommit=${host}
					.votes=${this.votes('paddleSpeed')}
					?lock=${busy}
					@advisorycursor=${(e: CustomEvent<{ value: string }>) => this.reportVote('paddleSpeed', e)}
				></app-radio>
				<app-radio
					name="paddleLen"
					label=${t('Paddle length')}
					help=${t2('How much of the edge a paddle covers. Longer is easier to defend.')}
					options="1,2,3,4,5"
					value=${String(last.paddleLen)}
					mode="advisory"
					.canCommit=${host}
					.votes=${this.votes('paddleLen')}
					?lock=${busy}
					@advisorycursor=${(e: CustomEvent<{ value: string }>) => this.reportVote('paddleLen', e)}
				></app-radio>
				<app-radio
					name="ballAccel"
					label=${t('Ball acceleration')}
					help=${t2('Speed the ball gains on every paddle hit. 0 keeps it constant.')}
					options="0,1,2,3,4,5"
					value=${String(last.ballAccel)}
					mode="advisory"
					.canCommit=${host}
					.votes=${this.votes('ballAccel')}
					?lock=${busy}
					@advisorycursor=${(e: CustomEvent<{ value: string }>) => this.reportVote('ballAccel', e)}
				></app-radio>
				<app-radio
					name="lineBias"
					label=${t('Centre strip bias')}
					help=${t2('How far the score pushes the neutral strip off centre. Higher means the team in front has less room to defend; 0 keeps it centred.')}
					options="0,1,2,3,4,5"
					value=${String(last.lineBias)}
					mode="advisory"
					.canCommit=${host}
					.votes=${this.votes('lineBias')}
					?lock=${busy}
					@advisorycursor=${(e: CustomEvent<{ value: string }>) => this.reportVote('lineBias', e)}
				></app-radio>
				${
					isLocalSource()
						? ''
						: html`<app-radio
								name="wait"
								label=${t('Seconds to wait for a lost player')}
								help=${t2('When a player drops off the network, the match stops this long for them to get back. After that it goes on without them.')}
								options=${WAITS.join(',')}
								value=${String(roomWait(netSource()?.currentRoom()?.room))}
								mode="advisory"
								.canCommit=${host}
								.votes=${this.votes('wait')}
								?lock=${busy}
								@advisorycursor=${(e: CustomEvent<{ value: string }>) => this.reportVote('wait', e)}
							></app-radio>`
				}
				<div class="mt-3 flex flex-col gap-3">
					<app-btn
						?lock=${busy || !host}
						help=${t2('Apply these rules to the match everyone is setting up.')}
						lockhelp=${busy ? t2('Saving…') : t2('Only the host sets these.')}
						@callback=${this.confirm}
						>${busy ? t('Saving…') : t('Confirm')}</app-btn
					>
					<app-btn ?lock=${busy} help=${t2('Close, changing nothing.')} @callback=${() => void this.close()}
						>${t('Cancel')}</app-btn
					>
				</div>
			</app-scroll>`;
	}
}
register(RulesModal);
