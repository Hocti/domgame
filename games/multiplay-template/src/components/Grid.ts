// Owned component. Edit freely.
import { DguGridContainer, register, html } from 'domgameui';

/**
 * Grid of controls: left/right walks a row, up/down jumps a whole row. Children are laid out
 * row-major, so the caller emits them in reading order.
 *
 * Cells that are not controls (a column heading, say) are skipped by the cursor but still take
 * a grid cell — which is what lets the keyboard panel put a header row above its columns
 * without the up/down arithmetic (which counts *controls* only) going wrong.
 *
 * It does not scroll: the base is a scroll container, but a grid inside an `app-scroll` would
 * be a second viewport nested in the first, and the cursor-follow of the two would fight. The
 * wrapper stays (the base looks for it) with the overflow taken off.
 */
export class Grid extends DguGridContainer {
	static readonly tag = 'app-grid';

	// The base inherits `ignoreX` from the scroll container it is built on, which drops every
	// left/right press before the grid's own moveCursor (the one that walks a row) is ever
	// reached — so without this the columns cannot be crossed at all.
	static ignoreX = false;

	/**
	 * CSS columns, when a row carries more cells than it has controls — a row headed by a
	 * label the cursor never lands on. Defaults to `eachRow`, which is the control count and
	 * the only number the cursor arithmetic may use.
	 */
	cols = 0;

	// Both are live: the keyboard panel adds and removes seats while it is open, and the base
	// only reads `each-row` on connect. Same reason app-select observes `options`.
	static observedAttributes = [...DguGridContainer.observedAttributes, 'each-row', 'cols'];

	attributeChangedCallback(name: string, old: string | null, value: string | null): void {
		if (name === 'each-row' || name === 'cols') {
			const n = Math.max(name === 'cols' ? 0 : 1, Number(value) || 0);
			if (name === 'each-row') {
				if (n === this.eachRow) return;
				this.eachRow = n;
			} else {
				if (n === this.cols) return;
				this.cols = n;
			}
			this.requestUpdate();
			return;
		}
		super.attributeChangedCallback(name, old, value);
	}

	render() {
		const columns = this.cols || this.eachRow;
		return html`<div class="dgu-scroll-wrapper" style="overflow:visible">
			<div
				class="gap-2"
				style=${`display:grid;align-items:stretch;grid-template-columns:repeat(${columns},minmax(0,1fr))`}
			>
				${this.content}
			</div>
		</div>`;
	}
}
register(Grid);
