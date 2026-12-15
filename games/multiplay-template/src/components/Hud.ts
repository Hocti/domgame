// The foreground HUD: both hint bars in one element, because the fg layer holds a single UI.
//   • app-helphints    — what the selected control does (pure text, follows the cursor)
//   • app-controlhints — which button does what (clickable, set per screen via controlHints)
import { DguElement, register, html } from 'domgameui';
import './HelpHintBar';
import './ControlHintBar';

export class Hud extends DguElement {
	static readonly tag = 'app-hud';

	render() {
		return html`<app-helphints></app-helphints> <app-controlhints></app-controlhints>`;
	}
}
register(Hud);

/** Create the HUD element (mount it via UIMaster.showFG). */
export function createHud(): Hud {
	return document.createElement(Hud.tag) as Hud;
}
