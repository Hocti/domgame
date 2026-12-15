// The room-setting vocabulary: what a mode, a level and a region can be.
//
// Keys are stored, labels are translated. Everything that travels — room data, sort keys, the
// fake generator's picks — uses the key; only the moment before it reaches the screen does it
// go through `t()`. That is what stops a language switch from re-sorting the room list, and
// what keeps a Traditional Chinese client and an English one agreeing on what row 3 is.
import { t, t2 } from '../i18n';

export const MODES = ['classic', 'blitz', 'survival'] as const;
export const LEVELS = ['neon', 'grid', 'void'] as const;
/** Coarse, and deliberately so — it is a hint about latency, not a location. */
export const REGIONS = ['hk', 'jp', 'sg', 'eu', 'us'] as const;

export type Mode = (typeof MODES)[number];
export type Level = (typeof LEVELS)[number];
export type Region = (typeof REGIONS)[number];

const MODE_LABEL: Record<string, string> = {
	classic: t2('Classic'),
	blitz: t2('Blitz'),
	survival: t2('Survival'),
};
const LEVEL_LABEL: Record<string, string> = {
	neon: t2('Neon'),
	grid: t2('Grid'),
	void: t2('Void'),
};
const REGION_LABEL: Record<string, string> = {
	hk: t2('Hong Kong'),
	jp: t2('Japan'),
	sg: t2('Singapore'),
	eu: t2('Europe'),
	us: t2('Americas'),
};

export const modeLabel = (k: string): string => (MODE_LABEL[k] ? t(MODE_LABEL[k]) : k);
export const levelLabel = (k: string): string => (LEVEL_LABEL[k] ? t(LEVEL_LABEL[k]) : k);
export const regionLabel = (k: string): string => (REGION_LABEL[k] ? t(REGION_LABEL[k]) : k);

/**
 * The region to open a room in when nobody has said otherwise. Derived from the machine's own
 * time zone, which is a bad proxy for network distance but a free one — and the player can
 * change it on the create panel, which is the point of guessing rather than asking.
 */
export function guessRegion(): Region {
	let tz = '';
	try {
		tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
	} catch {
		return 'hk';
	}
	if (tz.startsWith('Asia/Tokyo') || tz.startsWith('Asia/Seoul')) return 'jp';
	if (tz.startsWith('Asia/Singapore') || tz.startsWith('Asia/Kuala')) return 'sg';
	if (tz.startsWith('Asia/')) return 'hk';
	if (tz.startsWith('Europe/') || tz.startsWith('Africa/')) return 'eu';
	if (tz.startsWith('America/') || tz.startsWith('US/')) return 'us';
	return 'hk';
}
