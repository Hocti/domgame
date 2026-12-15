// The picture of a whole keyboard under the seat columns, saying which key is taken and by
// whom — "P1 Up" on W, "P2 Speed up" on ;. With up to four players on one board, a free key
// is otherwise something you find by trial: bind, discover it was already P3's, bind again.
//
// Blue = spoken for once. Red = the same key answers to two players (or twice for one), which
// controlwrap allows and the game cannot: one press fires both actions.
//
// Deliberately plain. It is a reference chart, not a product shot.
//
// Every cap is a glyph from the `KeyboardKeys` webfont, not a printed name — the chart is meant
// to be read as a keyboard, and `ControlLeft` / `BracketRight` are ids that look nothing like
// what is on the key in front of you. The cells, not the glyphs, keep the proportions of a real
// row: a cap is only as wide as its label. See AGENTS.md, "Buttons are glyphs".
import { ControlWrap } from 'controlwrap';
import { t } from '../i18n';
import { html, renderKeyName, resolveKeyName, type TemplateResult } from 'domgameui';

/** One key on the chart: its `KeyboardEvent.code` and how wide it is in key units. */
type Cap = { code: string; w?: number };

const k = (code: string, w?: number): Cap => ({ code, w });

/**
 * The main block, row by row. Escape and F1–F12 are missing on purpose, along with the other
 * keys no mapping may use (controlwrap's `ignoreKeys`: the OS or the browser owns them, and a
 * rebind UI must never capture them) — a key that cannot be assigned has nothing to report.
 * The game does ship F1–F4 as the lobby's CPU keys, but those are fixed, not player-editable.
 */
const MAIN_ROWS: Cap[][] = [
	[
		k('Backquote'),
		k('Digit1'),
		k('Digit2'),
		k('Digit3'),
		k('Digit4'),
		k('Digit5'),
		k('Digit6'),
		k('Digit7'),
		k('Digit8'),
		k('Digit9'),
		k('Digit0'),
		k('Minus'),
		k('Equal'),
		k('Backspace', 2),
	],
	[
		k('Tab', 1.5),
		k('KeyQ'),
		k('KeyW'),
		k('KeyE'),
		k('KeyR'),
		k('KeyT'),
		k('KeyY'),
		k('KeyU'),
		k('KeyI'),
		k('KeyO'),
		k('KeyP'),
		k('BracketLeft'),
		k('BracketRight'),
		k('Backslash', 1.5),
	],
	[
		k('CapsLock', 1.75),
		k('KeyA'),
		k('KeyS'),
		k('KeyD'),
		k('KeyF'),
		k('KeyG'),
		k('KeyH'),
		k('KeyJ'),
		k('KeyK'),
		k('KeyL'),
		k('Semicolon'),
		k('Quote'),
		k('Enter', 2.25),
	],
	[
		k('ShiftLeft', 2.25),
		k('KeyZ'),
		k('KeyX'),
		k('KeyC'),
		k('KeyV'),
		k('KeyB'),
		k('KeyN'),
		k('KeyM'),
		k('Comma'),
		k('Period'),
		k('Slash'),
		k('ShiftRight', 2.75),
	],
	[k('ControlLeft', 1.5), k('AltLeft', 1.5), k('Space', 7), k('AltRight', 1.5), k('ContextMenu'), k('ControlRight')],
];

/** Editing cluster + arrows. A blank cell is a gap, not a key. */
const NAV_ROWS: Cap[][] = [
	[k('Insert'), k('Home'), k('PageUp')],
	[k('Delete'), k('End'), k('PageDown')],
	[k(''), k(''), k('')],
	[k(''), k('ArrowUp'), k('')],
	[k('ArrowLeft'), k('ArrowDown'), k('ArrowRight')],
];

/** Numeric keypad — player 4's whole cluster lives here. */
const NUMPAD_ROWS: Cap[][] = [
	[k('NumpadDivide'), k('NumpadMultiply'), k('NumpadSubtract'), k('NumpadAdd')],
	[k('Numpad7'), k('Numpad8'), k('Numpad9'), k('NumpadEnter')],
	[k('Numpad4'), k('Numpad5'), k('Numpad6'), k('')],
	[k('Numpad1'), k('Numpad2'), k('Numpad3'), k('')],
	[k('Numpad0', 2), k('NumpadDecimal'), k('')],
];

/**
 * Codes whose cap says something other than the tail of the code itself. Only a fallback now:
 * the caps are drawn from the keyboard font, and this is what a key the font does not cover
 * would print instead. Keeping it means an unknown code shows *something* readable rather than
 * a blank cell that looks like a bug in the chart.
 */
const CAP_TEXT: Record<string, string> = {
	Backquote: '`',
	Minus: '-',
	Equal: '=',
	Backspace: '⌫',
	BracketLeft: '[',
	BracketRight: ']',
	Backslash: '\\',
	CapsLock: 'Caps',
	Semicolon: ';',
	Quote: "'",
	Enter: '⏎',
	ShiftLeft: 'Shift',
	ShiftRight: 'Shift',
	Comma: ',',
	Period: '.',
	Slash: '/',
	ControlLeft: 'Ctrl',
	ControlRight: 'Ctrl',
	AltLeft: 'Alt',
	AltRight: 'Alt',
	ContextMenu: '☰',
	Space: 'Space',
	PageUp: 'PgUp',
	PageDown: 'PgDn',
	Delete: 'Del',
	Insert: 'Ins',
	ArrowUp: '↑',
	ArrowDown: '↓',
	ArrowLeft: '←',
	ArrowRight: '→',
	NumpadDivide: 'N /',
	NumpadMultiply: 'N *',
	NumpadSubtract: 'N -',
	NumpadAdd: 'N +',
	NumpadEnter: 'N ⏎',
	NumpadDecimal: 'N .',
};

/** What a key cap the font cannot draw prints instead. */
export function capText(code: string): string {
	if (CAP_TEXT[code]) return CAP_TEXT[code];
	if (code.startsWith('Key')) return code.slice(3);
	if (code.startsWith('Digit')) return code.slice(5);
	if (code.startsWith('Numpad')) return `N${code.slice(6)}`;
	return code;
}

/** Draw everything on this chart as key caps — nothing here is ever a pad button. */
const KB_GLYPHS = { keyboard: true } as const;

/** The cap itself: the font's glyph for `code`, or {@link capText} when the font has no such key. */
function capGlyph(code: string): unknown {
	return resolveKeyName(code, KB_GLYPHS) ? renderKeyName(code, KB_GLYPHS) : capText(code);
}

/** Who has taken each key: `KeyboardEvent.code` → one entry per binding ("P1 Up"). */
export type KeyUsage = Map<string, string[]>;

function cell(cap: Cap, usage: KeyUsage): TemplateResult {
	const flex = cap.w ?? 1;
	if (!cap.code) return html`<div style=${`flex:${flex} 1 0;min-width:0`}></div>`;
	const reserved = ControlWrap.getInstance().reservedKeys.includes(cap.code);
	const users = reserved ? [t('Reserved')] : (usage.get(cap.code) ?? []);
	// Two owners for one key is the warning the chart exists to raise: both actions fire on
	// the same press, so one of the two players silently loses a control.
	//
	// The wash is all this cell draws now — the key's own outline comes from the glyph, so a
	// free key is the cap alone and a taken one is that cap on colour.
	const tone = reserved
		? 'background:rgba(255,255,255,.14);opacity:.6'
		: users.length > 1
			? 'background:rgba(220,38,38,.55)'
			: users.length === 1
				? 'background:rgba(37,99,235,.5)'
				: '';
	// data-key: the cap is a glyph now, so the code is the only way left to name a cell — for a
	// test, and for anything that later wants to point at one.
	return html`<div
		data-key=${cap.code}
		style=${`flex:${flex} 1 0;min-width:0;${tone}`}
		class="min-h-[2.2rem] overflow-hidden rounded px-0.5 py-0.5 text-center"
	>
		${/* flex, so the glyph's baseline nudge (`.dgu-keyglyph`) cannot pad the line box out */ ''}
		<div class="flex justify-center" style="font-size:var(--kbcap);line-height:1">${capGlyph(cap.code)}</div>
		${users.map((u) => html`<div class="truncate text-[0.55rem] leading-tight opacity-95">${u}</div>`)}
	</div>`;
}

function block(rows: Cap[][], usage: KeyUsage, grow: number): TemplateResult {
	return html`<div style=${`flex:${grow} 1 0;min-width:0;display:flex;flex-direction:column;gap:.15rem`}>
		${rows.map(
			(row) =>
				html`<div style="display:flex;gap:.15rem;align-items:stretch">${row.map((c) => cell(c, usage))}</div>`
		)}
	</div>`;
}

/**
 * The whole board: main block, editing cluster, keypad. Not interactive — a chart.
 *
 * The caps size themselves off the chart's own width rather than the viewport (`cqw`, with the
 * chart as the container): this sits in a panel that is `min(94%, 74rem)`, so a viewport unit
 * would keep growing after the panel had stopped, and a fixed `rem` would spill out of the
 * cells on a narrow window. One key unit is about 4.5cqw wide, so a cap at 1.5 × 2.2cqw fills
 * roughly three quarters of its cell and leaves the "P1 Up" line underneath room to be read.
 */
export function renderKeyboardMap(usage: KeyUsage): TemplateResult {
	return html`<div
		style="display:flex;gap:.5rem;align-items:flex-start;container-type:inline-size;--kbcap:min(1rem,2.2cqw)"
	>
		${block(MAIN_ROWS, usage, 15)}${block(NAV_ROWS, usage, 3)}${block(NUMPAD_ROWS, usage, 4)}
	</div>`;
}
