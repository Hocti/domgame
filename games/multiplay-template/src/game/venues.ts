// The venues — the playfield backgrounds the stage-select screen offers.
//
// A list of its own, and deliberately **not** `PALETTE`. The venue picker used to hand out the
// eight *character* colours as field colours, which is how the field ended up the same brightness
// as the paddles standing on it and the ball crossing it: a `#ffcc33` pitch under a `#ffcc33`
// paddle is one shape, not two. Every entry here is therefore dark by construction — the paddles
// (see `characters.ts`) and the white ball are the bright things on screen, and nothing else may
// compete with them.
//
// Distinct *hue* rather than distinct brightness is what makes them tell apart: they all sit in
// the same narrow luminance band on purpose, so picking a venue changes the mood of a match and
// never its readability.
import { t2 } from '../i18n';
import { DEFAULT_FIELD_COLOR } from './constants';

export type Venue = {
	/** Playfield fill, written to room data as `fieldColor` — see `net/matchSetup.ts`. */
	color: string;
	/** i18n key for the swatch caption. */
	name: string;
};

/** **tuning** — the venue list. Dark by construction; see this file's header. */
export const VENUES: readonly Venue[] = [
	{ color: DEFAULT_FIELD_COLOR, name: t2('Midnight') },
	{ color: '#052730', name: t2('Abyss') },
	{ color: '#0c2716', name: t2('Pine') },
	{ color: '#2c0a1a', name: t2('Wine') },
	{ color: '#2e1707', name: t2('Ember') },
	{ color: '#1e0b31', name: t2('Amethyst') },
	{ color: '#1b1e25', name: t2('Slate') },
	{ color: '#262c09', name: t2('Olive') },
];

/**
 * What a fresh install plays on, and the fallback for any colour that is not in the list.
 *
 * Its *colour* lives in `constants.ts` rather than here, and `settings.ts` reads it from there:
 * this file names venues, and naming needs `t2`, which drags in `i18n` — which reads `settings`.
 * One hex string in the constants file is what keeps that circle from closing.
 */
export const DEFAULT_VENUE = VENUES[0]!;

/** The venue wearing `color`, for callers that only kept the hex string (the rules screen). */
export const venueByColor = (color: string): Venue =>
	VENUES.find((v) => v.color.toLowerCase() === color.toLowerCase()) ?? DEFAULT_VENUE;
