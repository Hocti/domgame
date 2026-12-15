// The on-screen touch pad — the element itself comes from `domvirtualpad`; this file is only
// the game's layout for it (today Pong's: a fork rewrites `defaultPadLayout`). NOT a DguControl:
// it lives outside the cursor system, it's pure touch input injected into controlwrap's
// VirtualGamepadMaster, so the game keeps reading cw.update() and never learns a touch pad exists.
//
// Only mounted (and shown) during gameplay by GameScreen — see updateVirtualPad() there for
// the strict show/hide rules.
import { VirtualPad, type PadLayout } from 'domvirtualpad';
import { settings } from '../store/settings';
import { GAME_ID } from '../identity';

export { VirtualPad };

/**
 * Pong's pad. A paddle only moves along its edge, so the wheel is `'ud'` — a sideways drag
 * stays neutral instead of flickering. The two buttons are the post-hit boost/brake window:
 * they inject `a`/`b`, which the pad's default mapping (shared with a real gamepad, see
 * input.ts) turns into the `boost` / `brake` game buttons — and which pair to confirm/cancel,
 * so the same two thumbs drive the menus.
 *
 * ☰ raises `start` → escape → pause. It is the only way off a touch-only device, which is why
 * it's here despite not being one of the two play buttons.
 */
export function defaultPadLayout(): PadLayout {
	return {
		name: GAME_ID,
		padIndex: 0, // → VirtualGamepadMaster local index 0 (ControllerId.VIRTUAL_1)
		scale: 1,
		opacity: 0.7,
		combos: [], // boost and brake are opposites; holding both means nothing
		comboGrow: 1.15,
		comboReach: 0.5,
		shortcutRadius: 30,
		shortcutGap: 24,
		touchDragCommand: false,
		widgets: [
			{
				kind: 'stick',
				id: 'stick',
				label: '方向盤',
				anchor: 'bottom-left',
				offset: { x: 170, y: -180 },
				visible: true,
				enabled: true,
				radius: 105,
				deadZone: 0.22,
				dragRange: 1.6,
				angleMode: 'ud',
				floating: false,
			},
			{
				kind: 'button',
				id: 'boost',
				label: 'speed up',
				anchor: 'bottom-right',
				offset: { x: -130, y: -250 },
				visible: true,
				enabled: true,
				button: 'a',
				radius: 62,
			},
			{
				kind: 'button',
				id: 'brake',
				label: 'speed down',
				anchor: 'bottom-right',
				offset: { x: -130, y: -110 },
				visible: true,
				enabled: true,
				button: 'b',
				radius: 62,
			},
			{
				kind: 'button',
				id: 'menu',
				label: '☰',
				anchor: 'top-right',
				offset: { x: -44, y: 44 },
				visible: true,
				enabled: true,
				button: 'start',
				radius: 26,
			},
		],
	};
}

/** Per-widget scale the editor may write; the pad has no such field, so it lands on `radius`. */
export const MIN_WIDGET_SCALE = 0.5;
export const MAX_WIDGET_SCALE = 1.5;

/**
 * How much of the smaller of two buttons may be buried under the other. Thumbs are imprecise
 * and a pad packed edge-to-edge plays worse than one whose targets touch, so a little crowding
 * is allowed — but a button you cannot see is a button you cannot press, and stacking two
 * exactly (fraction 1) is always refused.
 */
export const MAX_OVERLAP = 0.25;

export type PadCircle = { c: { x: number; y: number }; r: number };

/** Fraction of the smaller circle's area that the two circles share (0 = clear, 1 = buried). */
export function overlapFraction(a: PadCircle, b: PadCircle): number {
	const d = Math.hypot(a.c.x - b.c.x, a.c.y - b.c.y);
	const rMin = Math.min(a.r, b.r);
	if (rMin <= 0) return 0;
	if (d >= a.r + b.r) return 0;
	if (d <= Math.abs(a.r - b.r)) return 1; // one sits entirely inside the other
	const t1 = Math.acos((d * d + a.r * a.r - b.r * b.r) / (2 * d * a.r));
	const t2 = Math.acos((d * d + b.r * b.r - a.r * a.r) / (2 * d * b.r));
	const lens = a.r * a.r * (t1 - Math.sin(2 * t1) / 2) + b.r * b.r * (t2 - Math.sin(2 * t2) / 2);
	return lens / (Math.PI * rMin * rMin);
}

/**
 * The layout the player actually gets: {@link defaultPadLayout}, with the pad editor's per-widget moves and
 * resizes applied on top. Ids the layout no longer has are ignored, so an edited pad survives
 * a change to the shipped layout instead of breaking on it.
 */
export function editedPadLayout(): PadLayout {
	const layout = defaultPadLayout();
	const edits = settings.get().virtualPad.layout;
	for (const w of layout.widgets) {
		const e = edits.find((x) => x.id === w.id);
		if (!e || !('offset' in w)) continue; // shortcut buttons follow the wheel, never edited
		w.offset = { x: e.x, y: e.y };
		w.radius = w.radius * clampWidgetScale(e.scale);
	}
	return layout;
}

export function clampWidgetScale(s: number): number {
	if (!Number.isFinite(s) || s <= 0) return 1;
	return Math.min(MAX_WIDGET_SCALE, Math.max(MIN_WIDGET_SCALE, s));
}

/** Player-facing opacity/scale live in settings; the layout owns them, so push them in. */
function applySettings(pad: VirtualPad): void {
	const vp = settings.get().virtualPad;
	const layout = pad.getLayout();
	layout.opacity = vp.opacity / 100;
	layout.scale = vp.scale / 100;
	pad.refresh();
}

/**
 * A pad wired to the game's layout and kept in sync with the settings store. `dispose()` drops the
 * settings subscription — the caller owns that, since the element can outlive nothing else.
 */
export function createVirtualPad(): { pad: VirtualPad; dispose: () => void } {
	const pad = new VirtualPad();
	pad.setLayout(editedPadLayout());
	applySettings(pad);
	const off = settings.watch(
		(s) => s.virtualPad,
		() => applySettings(pad)
	);
	return { pad, dispose: off };
}
