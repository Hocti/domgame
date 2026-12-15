// Owned component. Edit freely.
//
// An app-btn list built from data (see DguMenuList): give it `items` and it generates the
// buttons. The only game-specific parts are the looks and the highlight's motion — the bar
// slides to whichever row the cursor is on, which reads as one object moving rather than five
// buttons blinking.
import { DguMenuList, register, html, type MenuHighlightCtx, type MenuListRenderCtx } from 'domgameui';
import ani from 'ani-lib';

const SLIDE_MS = 180;

export class MenuList extends DguMenuList {
	static readonly tag = 'app-menulist';
	itemTag = 'app-btn';

	constructor() {
		super();
		const hl = document.createElement('div');
		hl.className = 'rounded-xl bg-accent/15 ring-1 ring-accent/50 shadow-[0_0_28px_rgba(251,191,36,0.25)]';
		this.highlight = hl;
	}

	protected renderContainer({ items, highlight }: MenuListRenderCtx) {
		// `relative` gives the highlight its coordinate space; `isolate` keeps its z-index:-1
		// inside this box, so it sits under the rows instead of under the screen's background.
		return html`<div class="relative isolate flex flex-col gap-3">${highlight}${items}</div>`;
	}

	// ani-lib maps x/y onto the `translate` property (not the transform shorthand), so this
	// never fights the buttons' own scale, and interrupting it mid-slide just re-targets.
	moveHighlight = ({ highlight, pos, first }: MenuHighlightCtx): void => {
		const box = { x: pos.x, y: pos.y, width: pos.width, height: pos.height };
		ani.stop(highlight);
		// nothing to slide from on the first placement — jump there
		if (first) ani.css(highlight, box);
		else ani(highlight, box, { duration: SLIDE_MS, easing: ani.time.easeOutCubic });
	};
}
register(MenuList);
