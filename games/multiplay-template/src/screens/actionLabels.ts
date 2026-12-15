// Player-facing names of the mappable actions, shared by the two remap panels and the
// keyboard map that draws which key is taken by whom.
//
// The raw button name is an internal id — a row reading "boost" tells nobody what the key
// does, and "up" told them twice (it was printed as both the row's name and its label). Kept
// untranslated (t2) and run through t() at render.
import { t, t2 } from '../i18n';

const ACTION_LABELS: Record<string, string> = {
	up: t2('Up'),
	down: t2('Down'),
	left: t2('Left'),
	right: t2('Right'),
	boost: t2('Speed up (Confirm)'),
	brake: t2('Speed down (Cancel)'),
	nextTab: t2('Next seat'),
	prevTab: t2('Previous seat'),
};

/** Translated name of `button`, falling back to the id for anything not in the table. */
export function actionLabel(button: string): string {
	return t(ACTION_LABELS[button] ?? button);
}

/**
 * The same name, shortened for the key-cap footnotes on the keyboard map — "Speed up
 * (Confirm)" is a row label, not something that fits on a key. The bracketed half is what
 * makes it long, so that is what goes.
 */
export function shortActionLabel(button: string): string {
	return actionLabel(button).replace(/\s*\(.*\)\s*$/, '');
}
