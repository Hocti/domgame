import { register, html } from 'domgameui';
import type { Input } from 'controlwrap';
import { NO } from 'controlwrap';
import { settings } from '../store/settings';
import { t, t2 } from '../i18n';
import { nav, type RulesSetup } from '../app';
import { DEFAULT_VENUE, VENUES, venueByColor } from '../game/venues';
import { AnimScreen } from './transitions';
import '../components';

// Option lists are plain comma-joined attribute strings, so the *displayed* text is also
// what `.value` reads back. The canonical English name stays the key here (marked with t2
// so the extractor sees it) and the screen translates on the way out / maps back on the way
// in. That is safe because a RuleScreen is built fresh on every visit — the language can't
// change while it is on screen. Translations must not contain a comma (the separator).
//
// The field colours are `game/venues.ts` — the same list the venue screen offers, so this row and
// that screen can never drift into two different ideas of what a playfield may look like.
const VENUE_NAMES = VENUES.map((v) => v.name);
const venueByName = (name: string) => VENUES.find((v) => v.name === name) ?? DEFAULT_VENUE;
const TIME_OPTS: Record<string, number> = { [t2('off')]: 0, '1min': 60, '2min': 120, '3min': 180 };
const timeName = (sec: number) => Object.keys(TIME_OPTS).find((k) => TIME_OPTS[k] === sec) ?? 'off';

/** translated option list for an attribute, plus the reverse lookup for reading it back. */
const asOptions = (keys: string[]) => keys.map((k) => t(k)).join(',');
const fromOption = (keys: string[], shown: string) => keys.find((k) => t(k) === shown) ?? keys[0];

// This is a game-specific screen — part of the replaceable Pong flow, not template infra.
export class RuleScreen extends AnimScreen {
	static readonly tag = 'app-rules';

	/** Numeric value of an `app-radio` by name (every tuning row is a plain 0–5 level). */
	private level(name: string): number {
		const el = this.querySelector(`app-radio[name=${name}]`) as unknown as { value: string } | null;
		return el ? parseInt(el.value, 10) : 0;
	}

	private toCharSelect = () => {
		const r = this.querySelector('app-radio[name=score]') as unknown as { value: string };
		const tm = this.querySelector('app-radio[name=time]') as unknown as { value: string };
		const c = this.querySelector('app-select[name=color]') as unknown as { value: string };
		const rules: RulesSetup = {
			targetScore: parseInt(r.value, 10),
			timeLimitSec: TIME_OPTS[fromOption(Object.keys(TIME_OPTS), tm.value)] ?? 0,
			fieldColor: venueByName(fromOption(VENUE_NAMES, c.value)!).color,
			ballSpeed: this.level('ballSpeed'),
			paddleSpeed: this.level('paddleSpeed'),
			paddleLen: this.level('paddleLen'),
			ballAccel: this.level('ballAccel'),
			lineBias: this.level('lineBias'),
		};
		settings.set({ lastRules: rules as never });
		nav.toLocalMatch(rules);
	};

	captureInput(ip: Input): boolean {
		if (NO(ip)) {
			nav.toMenu();
			return true;
		}
		return false;
	}

	render() {
		const last = settings.get().lastRules;
		// The card is a flex column with a bounded height so the rule list scrolls inside it
		// (app-scroll needs a definite height from its parent, hence min-h-0 + flex-1) —
		// there are more rules than fit a short window, and the card itself must never scroll.
		// The bound is 92% of the *UI area* (var(--rootH), see domgameui util/size.ts), never
		// 92vh: the UI is a letterboxed box inside the window, so vh would let the card grow
		// taller than the area it lives in and the overflow would be unreachable.
		return html`<div class="absolute inset-0 grid place-items-center">
			<div
				class="flex max-h-[calc(92*var(--rootH))] w-[42rem] flex-col rounded-2xl border border-white/10 bg-[#0d0f18]/95 p-8 shadow-2xl backdrop-blur"
			>
				<h1 class="mb-6 shrink-0 text-center text-[2.6rem] font-black tracking-wide">${t('Match Rules')}</h1>
				<app-scroll class="min-h-0 flex-1 text-[1.3rem]">
					<app-radio
						name="score"
						label=${t('Target score')}
						help=${t2('First team to this many points wins the match.')}
						options="3,5,7,11"
						value=${String(last.targetScore)}
					></app-radio>
					<app-radio
						name="time"
						label=${t('Time limit')}
						help=${t2('End the match when the clock runs out — the team ahead wins.')}
						options=${asOptions(Object.keys(TIME_OPTS))}
						value=${t(timeName(last.timeLimitSec))}
					></app-radio>
					<app-radio
						name="ballSpeed"
						label=${t('Ball speed')}
						help=${t2('How fast the ball is served. 1 is gentle, 5 is frantic.')}
						options="1,2,3,4,5"
						value=${String(last.ballSpeed)}
					></app-radio>
					<app-radio
						name="paddleSpeed"
						label=${t('Paddle speed')}
						help=${t2('How fast a paddle slides along its edge.')}
						options="1,2,3,4,5"
						value=${String(last.paddleSpeed)}
					></app-radio>
					<app-radio
						name="paddleLen"
						label=${t('Paddle length')}
						help=${t2('How much of the edge a paddle covers. Longer is easier to defend.')}
						options="1,2,3,4,5"
						value=${String(last.paddleLen)}
					></app-radio>
					<app-radio
						name="ballAccel"
						label=${t('Ball acceleration')}
						help=${t2('Speed the ball gains on every paddle hit. 0 keeps it constant.')}
						options="0,1,2,3,4,5"
						value=${String(last.ballAccel)}
					></app-radio>
					<app-radio
						name="lineBias"
						label=${t('Centre strip bias')}
						help=${t2('How far the score pushes the neutral strip off centre. Higher means the team in front has less room to defend; 0 keeps it centred.')}
						options="0,1,2,3,4,5"
						value=${String(last.lineBias)}
					></app-radio>
					<app-select
						name="color"
						label=${t('Field colour')}
						help=${t2('Background colour of the playfield.')}
						options=${asOptions(VENUE_NAMES)}
						value=${t(venueByColor(last.fieldColor).name)}
					></app-select>
					<div class="mt-3 flex flex-col gap-3">
						<app-btn
							help=${t2('Keep these rules and go to character select.')}
							@callback=${this.toCharSelect}
							>${t('To Character Select')} ▶</app-btn
						>
						<app-btn help=${t2('Back to the main menu.')} @callback=${() => nav.toMenu()}
							>${t('Cancel')}</app-btn
						>
					</div>
				</app-scroll>
			</div>
		</div>`;
	}
}
register(RuleScreen);
