// Derived from the character roster — see `characters.ts`, which is the single source of truth.
//
// These two arrays predate characters and have five callers between them (both selection
// screens, the lobby, the stage picker, the edge-colour list). Keeping them as derived exports
// means every one of those callers went on offering "a colour" and started offering a character
// without a line of their own changing.
import { CHARACTERS } from './characters';

/** The eight paddle colours every seat picks from, index-matched to {@link CHARACTERS}. */
export const PALETTE = CHARACTERS.map((c) => c.color);

/** Colour names, index-matched to {@link PALETTE} — for the edge-colour picker's option list. */
export const PALETTE_NAMES = CHARACTERS.map((c) => c.colorName);
