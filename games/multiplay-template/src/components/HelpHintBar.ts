// Help hints — one line above the control hints saying what the *selected* control does
// ("Play a quick match against the CPU"). It follows the cursor, reading `help=` (or
// `lockhelp=` on a locked control) off whatever is selected, and it is pure text: nothing in
// here is clickable, and it never takes the cursor.
//
// The text may name a button inline — write it as a `%token%` (`help="hold %a% to preview"`)
// and it is drawn as a real glyph in the family the hint bar is currently using, so it
// re-dresses itself with the controller. Store it untranslated (t2) — DguHelpHintBar runs it
// through the shared hint translator at render time, so a language switch is one re-render.
import { DguHelpHintBar, register, html, setHintTranslator, renderKeyText } from 'domgameui';
import { installPadFonts } from 'gamepad_fonts';
import { t } from '../i18n';

installPadFonts();
setHintTranslator(t); // both hint bars translate their text through the app's t()

export class HelpHintBar extends DguHelpHintBar {
	static readonly tag = 'app-helphints';

	render() {
		return html`<div class="pointer-events-none absolute inset-x-0 bottom-14 flex justify-center">
			<p class="max-w-[46rem] px-6 text-center text-[0.95rem] leading-snug text-white/55">
				${renderKeyText(this.text, this.glyphCtx())}
			</p>
		</div>`;
	}
}
register(HelpHintBar);
