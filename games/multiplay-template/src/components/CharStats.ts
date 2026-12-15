// Owned component. Edit freely.
import { DguElement, register, html } from 'domgameui';
import { CHARACTERS, DEFAULT_CHARACTER, STAT_MAX, type CharacterStats } from '../game/characters';
import { t } from '../i18n';
import { reactive } from './reactive';

/**
 * The card beside the colour grid: what the character your cursor is on actually does.
 *
 * A plain element, deliberately **not** a `DguControl`. Selecting it would mean nothing, and a
 * selectable card sitting next to the grid gives every swatch on that edge an unwanted left/right
 * neighbour — the cursor would walk out of the grid into a thing it cannot use.
 *
 * Two decisions make the numbers readable rather than merely present:
 *
 *  * **Recovery is inverted.** Fewer frozen frames is better, so drawing the raw value would put
 *    the longest bar on the worst stat and read backwards. The bar shows how *little* recovery
 *    the character needs; the printed number stays honest.
 *  * **Every bar carries a faint tick at the baseline character's value.** "Faster than standard"
 *    is a thing a player can act on; "1150 units per second" is not.
 */
export class CharStats extends DguElement {
	static readonly tag = 'app-charstats';

	/** Roster index to show, or −1 for the empty (but full-height) placeholder. */
	declare charId: number;

	render() {
		const c = this.charId >= 0 ? CHARACTERS[this.charId % CHARACTERS.length] : undefined;
		const base = CHARACTERS[DEFAULT_CHARACTER]!;
		// The frame never collapses: an empty card that shrank would move the whole colour grid
		// beside it every time a cursor left the last swatch.
		// Width comes from the host element (`class="w-56"` online, `w-full` in a local seat
		// column) — the card is used at two very different sizes and must not pick one.
		return html`<div
			class="app-charstats flex w-full min-w-0 flex-col gap-2 rounded-2xl border border-white/15 bg-white/[0.03] p-3"
		>
			<div class="flex items-center gap-2">
				<div
					class="h-5 w-5 shrink-0 rounded-md border border-white/25"
					style=${`background:${c ? c.color : 'transparent'}`}
				></div>
				<div class="app-charstats-name truncate text-[1.05rem] font-black">
					${c ? t(c.name) : t('Pick a character')}
				</div>
			</div>
			${
				c
					? html`
							${this.bar(t('Side speed'), c.speedX, STAT_MAX.speedX, base.speedX)}
							${this.bar(t('Up/down speed'), c.speedY, STAT_MAX.speedY, base.speedY)}
							${this.bar(t('Dash speed'), c.dashSpeed, STAT_MAX.dashSpeed, base.dashSpeed)}
							${this.bar(t('Dash distance'), c.dashDist, STAT_MAX.dashDist, base.dashDist)}
							${this.bar(t('Recovery'), c.recoverFrames, STAT_MAX.recoverFrames, base.recoverFrames, true)}
						`
					: html`<div class="flex-1 text-[0.8rem] leading-relaxed text-white/40">
							${t('Move the cursor over a colour to see how that character plays.')}
						</div>`
			}
		</div>`;
	}

	/**
	 * One labelled bar. `lowerIsBetter` flips the fill (and the baseline tick) without touching
	 * the printed value — see the class comment.
	 */
	private bar(label: string, value: number, max: number, baseline: number, lowerIsBetter = false) {
		const frac = (v: number) => (lowerIsBetter ? 1 - v / max : v / max);
		const pct = Math.max(0, Math.min(1, frac(value))) * 100;
		const basePct = Math.max(0, Math.min(1, frac(baseline))) * 100;
		const better = lowerIsBetter ? value < baseline : value > baseline;
		const same = value === baseline;
		return html`<div class="flex flex-col gap-0.5">
			<div class="flex items-baseline justify-between text-[0.7rem] leading-none text-white/50">
				<span class="truncate">${label}</span>
				<span
					class="app-charstats-value tabular-nums ${same ? 'text-white/50' : better ? 'text-accent' : 'text-white/70'}"
					>${value}</span
				>
			</div>
			<div class="relative h-2 overflow-hidden rounded-full bg-white/10">
				<div
					class="absolute inset-y-0 left-0 rounded-full ${better ? 'bg-accent' : 'bg-white/50'}"
					style=${`width:${pct}%`}
				></div>
				${/* the baseline tick — "how much faster than standard", which is the useful reading */ ''}
				<div class="absolute inset-y-0 w-px bg-white/60" style=${`left:${basePct}%`}></div>
			</div>
		</div>`;
	}
}
reactive(CharStats, { charId: -1 });
register(CharStats);

/**
 * Which character a seat's card should show: whatever they have committed to, and while they are
 * still choosing, whatever their cursor is over.
 *
 * Both values already exist and are already replicated — `colorIdx` is the pick, `hoverIdx` is
 * the shared-cursor breadcrumb the colour grid writes so other players can see you deliberating.
 * The card needs no key of its own, and online and offline read the same two.
 */
export function shownCharacter(colorIdx: number | undefined, hoverIdx: number | undefined): number {
	if (colorIdx !== undefined && Number.isFinite(colorIdx)) return colorIdx;
	if (hoverIdx !== undefined && Number.isFinite(hoverIdx)) return hoverIdx;
	return -1;
}

export type { CharacterStats };
