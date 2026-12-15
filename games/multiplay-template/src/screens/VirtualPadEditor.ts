// The on-screen pad's layout editor: a full-screen view of the real pad, which the player
// rearranges with the same fingers they will play with.
//
// Why full-screen and not a settings row: the thing being configured *is* the screen. A
// thumb's reach depends on where the phone is held, so the only honest editor is the pad drawn
// at its real size, in its real place, on the real device — sliders in a modal cannot answer
// "can I reach this while holding the phone".
//
// Two modes, one toggle:
//   • edit (default) — a transparent overlay eats every touch, so nothing is pressed by
//     accident: tap a widget to select it, drag it, or pinch it to resize (50%–150%).
//   • try — the overlay steps aside and the pad is live, so the layout can be tested with real
//     presses. UI input is swallowed while it lasts (see captureInput), otherwise the pad's own
//     buttons would drive the editor's controls behind it.
//
// Every change is written to the settings store as it happens, so "back" is just leaving —
// there is no unsaved state to lose, and no Save button to forget.
import { register, html, UIMaster } from 'domgameui';
import { NO, type Input } from 'controlwrap';
import { anchorPoint, VirtualPad, type PadLayout, type PadWidget, type Vec2 } from 'domvirtualpad';
import { AnimPanel } from './transitions';
import { settings } from '../store/settings';
import {
	defaultPadLayout,
	editedPadLayout,
	clampWidgetScale,
	overlapFraction,
	MAX_OVERLAP,
	MIN_WIDGET_SCALE,
	MAX_WIDGET_SCALE,
} from '../components/VirtualPad';
import { t, t2 } from '../i18n';
import '../components';

/** A widget the editor can move: everything except the shortcut buttons, which follow the wheel. */
type Placed = PadWidget & { offset: Vec2; radius: number; anchor: Parameters<typeof anchorPoint>[0] };

const isPlaced = (w: PadWidget): w is Placed => 'offset' in w && 'anchor' in w;

export class VirtualPadEditor extends AnimPanel {
	static readonly tag = 'app-vpad-editor';
	static suspendOnExit = false;

	private pad = new VirtualPad();
	private layout: PadLayout = editedPadLayout();
	private selectedId = '';
	private tryMode = false;

	/** live gesture state: which pointers are down, and what the pinch started from */
	private points = new Map<number, Vec2>();
	private grab: Vec2 | undefined; // finger → widget-centre offset, in screen px
	private pinch: { dist: number; scale: number } | undefined;

	static open(): Promise<void> {
		return UIMaster.instance.showPanel(document.createElement(VirtualPadEditor.tag) as never);
	}

	//lifecycle================================================================

	connectedCallback() {
		this.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;background:#05070d;overflow:hidden';
		super.connectedCallback();
	}

	protected firstUpdated(): void {
		const stage = this.querySelector('.vpe-stage') as HTMLElement | null;
		if (!stage || this.pad.isConnected) return;
		this.applyPadSettings();
		this.pad.setLayout(this.layout);
		stage.appendChild(this.pad);
	}

	disconnectedCallback() {
		this.pad.remove();
		super.disconnectedCallback();
	}

	captureInput(ip: Input): boolean {
		// In try mode every UI action belongs to the pad being tested, not to this panel — the
		// only way back is the pad's own cancel/menu button (or a finger on the toggle).
		if (this.tryMode) {
			if (NO(ip)) this.setTryMode(false);
			return true;
		}
		if (NO(ip)) {
			void this.close();
			return true;
		}
		return super.captureInput(ip);
	}

	//geometry=================================================================

	private viewport(): { w: number; h: number } {
		const r = this.getBoundingClientRect();
		return { w: Math.max(1, r.width), h: Math.max(1, r.height) };
	}

	/** Screen-space circle of a widget, exactly as the pad draws it. */
	private circleOf(w: Placed): { c: Vec2; r: number } {
		const { w: vw, h: vh } = this.viewport();
		const a = anchorPoint(w.anchor, vw, vh);
		const s = this.layout.scale;
		return { c: { x: a.x + w.offset.x * s, y: a.y + w.offset.y * s }, r: w.radius * s };
	}

	private placed(): Placed[] {
		return this.layout.widgets.filter(isPlaced).filter((w) => w.visible);
	}

	private selected(): Placed | undefined {
		return this.placed().find((w) => w.id === this.selectedId);
	}

	/**
	 * May this widget sit at this circle? Widgets may crowd each other a little — thumbs are
	 * imprecise and a pad packed edge-to-edge is worse than one that touches — but no more than
	 * a quarter of the smaller one may be buried, and stacking two exactly is always refused.
	 */
	private fits(id: string, circle: { c: Vec2; r: number }): boolean {
		const { w: vw, h: vh } = this.viewport();
		if (circle.c.x < 0 || circle.c.y < 0 || circle.c.x > vw || circle.c.y > vh) return false;
		for (const other of this.placed()) {
			if (other.id === id) continue;
			if (overlapFraction(circle, this.circleOf(other)) > MAX_OVERLAP) return false;
		}
		return true;
	}

	//editing==================================================================

	private saveWidget(w: Placed): void {
		const base = defaultPadLayout().widgets.find((b) => b.id === w.id);
		const baseRadius = base && 'radius' in base ? base.radius : w.radius;
		const kept = settings.get().virtualPad.layout.filter((e) => e.id !== w.id);
		settings.set({
			virtualPad: {
				layout: [...kept, { id: w.id, x: w.offset.x, y: w.offset.y, scale: w.radius / baseRadius }],
			},
		});
	}

	private applyPadSettings(): void {
		const vp = settings.get().virtualPad;
		this.layout.opacity = vp.opacity / 100;
		this.layout.scale = vp.scale / 100;
	}

	private hitTest(p: Vec2): Placed | undefined {
		// nearest first, so a small button on top of a big wheel still wins its own area
		return this.placed()
			.map((w) => ({
				w,
				d: Math.hypot(p.x - this.circleOf(w).c.x, p.y - this.circleOf(w).c.y) - this.circleOf(w).r,
			}))
			.filter((h) => h.d <= 0)
			.sort((a, b) => a.d - b.d)[0]?.w;
	}

	private localPoint(e: PointerEvent): Vec2 {
		const r = this.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}

	private onPointerDown = (e: PointerEvent) => {
		const p = this.localPoint(e);
		this.points.set(e.pointerId, p);
		(e.target as HTMLElement).setPointerCapture?.(e.pointerId);

		if (this.points.size === 2) {
			// second finger → pinch the selected widget, from whatever it is now
			const w = this.selected();
			const [a, b] = [...this.points.values()];
			if (w) this.pinch = { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), scale: w.radius };
			return;
		}

		const hit = this.hitTest(p);
		this.selectedId = hit?.id ?? '';
		this.grab = hit ? { x: p.x - this.circleOf(hit).c.x, y: p.y - this.circleOf(hit).c.y } : undefined;
		this.requestUpdate();
	};

	private onPointerMove = (e: PointerEvent) => {
		if (!this.points.has(e.pointerId)) return;
		this.points.set(e.pointerId, this.localPoint(e));
		const w = this.selected();
		if (!w) return;

		if (this.pinch && this.points.size >= 2) {
			const [a, b] = [...this.points.values()];
			const ratio = Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.dist;
			const base = defaultPadLayout().widgets.find((x) => x.id === w.id);
			const baseRadius = base && 'radius' in base ? base.radius : w.radius;
			const wanted = clampWidgetScale((this.pinch.scale * ratio) / baseRadius) * baseRadius;
			const before = w.radius;
			w.radius = wanted;
			if (!this.fits(w.id, this.circleOf(w))) w.radius = before; // would bury a neighbour
			this.pad.refresh();
			this.requestUpdate();
			return;
		}

		if (!this.grab) return;
		const p = this.points.get(e.pointerId)!;
		const { w: vw, h: vh } = this.viewport();
		const a = anchorPoint(w.anchor, vw, vh);
		const s = this.layout.scale;
		const before = { ...w.offset };
		w.offset = { x: (p.x - this.grab.x - a.x) / s, y: (p.y - this.grab.y - a.y) / s };
		if (!this.fits(w.id, this.circleOf(w))) w.offset = before; // last legal spot wins
		this.pad.refresh();
		this.requestUpdate();
	};

	private onPointerUp = (e: PointerEvent) => {
		this.points.delete(e.pointerId);
		if (this.points.size < 2) this.pinch = undefined;
		if (this.points.size === 0) {
			this.grab = undefined;
			const w = this.selected();
			if (w) this.saveWidget(w); // one write per gesture, not per frame
		}
	};

	//system bar===============================================================

	private back = () => void this.close();

	private resetLayout = () => {
		settings.set({ virtualPad: { layout: [] } }); // an array is replaced, so this really clears
		this.layout = editedPadLayout();
		this.applyPadSettings();
		this.pad.setLayout(this.layout);
		this.selectedId = '';
		this.requestUpdate();
	};

	private setTryMode(on: boolean): void {
		if (this.tryMode === on) return;
		this.tryMode = on;
		if (on) this.selectedId = '';
		this.pad.releaseAll(); // never leave a button stuck when the mode changes
		this.requestUpdate();
	}

	private onTry = () => {
		this.setTryMode((this.querySelector('app-check[name=vpeTry]') as unknown as { value: boolean }).value);
	};

	//render===================================================================

	render() {
		const sel = this.selected();
		const ring = sel ? this.circleOf(sel) : undefined;
		const base = sel ? defaultPadLayout().widgets.find((b) => b.id === sel.id) : undefined;
		const pct = sel && base && 'radius' in base ? Math.round((sel.radius / base.radius) * 100) : 100;

		return html`<div class="vpe-stage" style="position:absolute;inset:0"></div>

			${/* Edit mode owns every touch on the stage, so nothing is pressed by accident. */ ''}
			${
				this.tryMode
					? ''
					: html`<div
							style="position:absolute;inset:0;touch-action:none;z-index:2"
							@pointerdown=${this.onPointerDown}
							@pointermove=${this.onPointerMove}
							@pointerup=${this.onPointerUp}
							@pointercancel=${this.onPointerUp}
						></div>`
			}
			${
				ring
					? html`<div
							style="position:absolute;z-index:3;pointer-events:none;border:2px dashed var(--color-accent,#4ade80);border-radius:9999px;
							left:${ring.c.x - ring.r - 4}px;top:${ring.c.y - ring.r - 4}px;width:${ring.r * 2 + 8}px;height:${ring.r * 2 + 8}px"
						></div>`
					: ''
			}

			<div
				style="position:absolute;left:1rem;top:1rem;z-index:4;display:flex;flex-direction:column;gap:.5rem;width:14rem;
					padding:.75rem;border-radius:.75rem;background:rgba(10,12,20,.86);border:1px solid rgba(255,255,255,.16)"
			>
				<div class="text-sm opacity-80">${t('On-screen pad')}</div>
				${/* Hold, don't tap: a mis-tap here would throw away the arrangement. */ ''}
				<app-holdbtn name="vpeBack" help=${t2('Hold to leave the editor.')} @callback=${this.back}
					>${t('Hold to go back')}</app-holdbtn
				>
				<app-holdbtn
					name="vpeReset"
					help=${t2('Hold to put every button back where it started.')}
					@callback=${this.resetLayout}
					>${t('Hold to reset layout')}</app-holdbtn
				>
				<app-check
					name="vpeTry"
					label=${t('Try it')}
					help=${t2('Press the pad for real instead of editing it.')}
					.value=${this.tryMode}
					@callback=${this.onTry}
				></app-check>
				<div class="text-xs leading-snug opacity-70">
					${
						this.tryMode
							? t('The pad is live. Turn this off to keep editing.')
							: sel
								? t('{{name}} — drag to move, pinch to resize ({{pct}}%).', { name: sel.label, pct })
								: t('Tap a button to pick it up.')
					}
				</div>
			</div>`;
	}
}
register(VirtualPadEditor);

export { MIN_WIDGET_SCALE, MAX_WIDGET_SCALE };
