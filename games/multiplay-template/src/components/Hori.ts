// Owned component. Edit freely.
import { DguHoriContainer, register, html } from 'domgameui';
import { reactive } from './reactive';
export class Hori extends DguHoriContainer {
	static readonly tag = 'app-hori';

	/**
	 * A `grid-template-columns` value. Set it (`.template=${…}`) and the row lays out on those
	 * tracks instead of as a flex row — which is how a table's header lines up with its body:
	 * both are handed the same track list, so one constant keeps them in step instead of two
	 * lists of widths that drift apart. Unset (the usual case) it stays a plain flex row.
	 */
	declare template: string;

	/**
	 * Fill the host element and stretch the children to equal height, instead of hugging their
	 * content and centring them.
	 *
	 * The flex container is the wrapper `div` below, *not* this element — so layout classes put on
	 * `<app-hori class="w-full items-stretch">` land on a box that is not laying anything out and
	 * do nothing at all. That is not obvious from the usage site (it looks like ordinary Tailwind
	 * that simply does not work), so a row of equal-width columns asks for it by name here.
	 */
	declare stretch: boolean;
	static observedAttributes = [...DguHoriContainer.observedAttributes, 'stretch'];
	static attributeTypes = { ...DguHoriContainer.attributeTypes, stretch: 'boolean' as const };

	render() {
		if (this.template) {
			return html`<div class="grid w-full items-center gap-2" style=${`grid-template-columns:${this.template}`}>
				${this.content}
			</div>`;
		}
		const fill = this.stretch ? 'h-full w-full items-stretch justify-start' : 'items-center justify-between';
		return html`<div class="flex flex-row gap-3 ${fill}">${this.content}</div>`;
	}
}
reactive(Hori, { template: '', stretch: false });
register(Hori);
