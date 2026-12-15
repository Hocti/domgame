// Owned component. Edit freely.
// Per-seat isolation: `owner` gates who can act inside.
// Plain layout otherwise — a column in the character-select screen. Visually inert; the game
// screen using it decides whether to draw a "this is yours" border from the outside.
import { DguPartition, register, html } from 'domgameui';

export class Partition extends DguPartition {
	static readonly tag = 'app-partition';
	render() {
		return html`<div class="flex flex-col gap-2">${this.content}</div>`;
	}
}
register(Partition);
