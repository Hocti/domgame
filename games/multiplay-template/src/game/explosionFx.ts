// Paddle-hit explosion, render layer. Pure presentation: reads `ExplosionSlot` + the current
// tick and draws whatever that produces, from scratch, every call — no animation state of its
// own, no memory between frames. That is what makes a rollback correction free: `drawExplosion`
// re-entering cold at `relFrame = 7` looks identical to having played frames 0..7 continuously,
// because there was never anything to have played — see `PongGame.ts`'s `ExplosionSlot` doc.
//
// `Math.atan2`/`Math.cos`/`Math.sin` here are fine, unlike everywhere in `game/`'s simulation
// files: this only ever runs after the frame is already simulated and never feeds back into
// `PongState`, so two machines drawing the same slot differently would be invisible to the hash.
import { Container, Graphics } from 'pixi.js';
import { reconcile, type LiveView, type PooledView, type StateObject } from '@domgame-netkit/state-presenter';
import type { ExplosionSlot } from './types';
import { explosionFramesFor } from './constants';

const PARTICLE_COUNT = 16;
const FAN_HALF = Math.PI * 0.62; // fire fans out from the hit direction, not a full circle
const FIRE_RADIUS = 95; // field units a size-1 hit's fastest particle reaches
const FIRE_WIDTH = 3;
const FIRE_TRAIL = 26; // field units — scaled per particle for "long and short" trails
const WHITE = 0xffffff;
const ORANGE = 0xff7518;

const SMOKE_PUFFS = 5;
const SMOKE_LIFE_MULT = 3; // smoke lingers ~3x longer than fire
const SMOKE_RADIUS = 60;
const SMOKE_COLOR = 0x4a4a55;

/** Deterministic-enough (not required to match across machines) per-slot particle seed. */
function hashSeed(startFrame: number, x: number, y: number): number {
	let h = 0x811c9dc5;
	for (const v of [startFrame, Math.round(x * 10), Math.round(y * 10)]) {
		h ^= v | 0;
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/** mulberry32 — small, fast, good enough for visual jitter. */
function rngFor(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function lerpColor(a: number, b: number, t: number): number {
	const ar = (a >> 16) & 0xff;
	const ag = (a >> 8) & 0xff;
	const ab = a & 0xff;
	const br = (b >> 16) & 0xff;
	const bg = (b >> 8) & 0xff;
	const bb = b & 0xff;
	return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}

const easeOutCubic = (p: number): number => 1 - (1 - p) ** 3;

/**
 * One slot's fire (above paddles/ball) onto `fire`, its smoke (below them) onto `smoke`. Neither
 * Graphics is cleared here — the caller clears both once per frame before looping every slot.
 */
export function drawExplosion(fire: Graphics, smoke: Graphics, slot: ExplosionSlot, tick: number): void {
	if (!slot.active || slot.size <= 0) return;
	const totalFire = explosionFramesFor(slot.size);
	const totalSmoke = totalFire * SMOKE_LIFE_MULT;
	const rel = tick - slot.startFrame;
	if (rel < 0 || rel >= totalSmoke) return;

	const rng = rngFor(hashSeed(slot.startFrame, slot.x, slot.y));
	const baseAngle = Math.atan2(slot.dy, slot.dx);
	const sizeScale = Math.sqrt(slot.size);

	if (rel < totalFire) drawFire(fire, slot, rel / totalFire, baseAngle, sizeScale, rng);
	drawSmoke(smoke, slot, rel / totalSmoke, baseAngle, sizeScale, rng);
}

type ExplosionState = StateObject & { slot: ExplosionSlot };
type ExplosionView = { displayId: string; fire: Graphics; smoke: Graphics };

/** Pixi adapter demonstrating `state-presenter` identity preservation and pooled reuse. */
export class ExplosionPresenter {
	private previous: ExplosionState[] = [];
	private readonly live = new Map<string, ExplosionView>();
	private readonly pool = new Map<string, ExplosionView & { hiddenAt: number }>();
	private nextDisplayId = 1;

	constructor(
		private readonly fireLayer: Container,
		private readonly smokeLayer: Container
	) {}

	sync(slots: readonly ExplosionSlot[], tick: number): void {
		const next = slots.flatMap((slot, seat): ExplosionState[] => {
			const age = tick - slot.startFrame;
			return slot.active && slot.size > 0 && age >= 0 && age < explosionFramesFor(slot.size) * SMOKE_LIFE_MULT
				? [{ id: `${seat}:${slot.startFrame}`, type: 'pong-explosion', slot }]
				: [];
		});
		const liveViews: LiveView[] = [...this.live].map(([stateId, view]) => ({ stateId, displayId: view.displayId, type: 'pong-explosion' }));
		const pooledViews: PooledView[] = [...this.pool.values()].map((view) => ({ displayId: view.displayId, type: 'pong-explosion', hiddenAt: view.hiddenAt }));
		const plan = reconcile(this.previous, next, liveViews, pooledViews, {
			now: tick,
			poolTtl: 180,
			maxPoolSize: Math.max(2, slots.length),
		});

		for (const operation of plan) {
			if (operation.kind === 'create') {
				const view = this.createView();
				this.live.set(operation.state.id, view);
				this.drawView(view, operation.state, tick);
			} else if (operation.kind === 'keep') {
				const view = this.findView(operation.displayId);
				if (view) this.drawView(view, operation.state, tick);
			} else if (operation.kind === 'retarget') {
				const view = this.findView(operation.displayId);
				if (!view) continue;
				if (operation.previousStateId) this.live.delete(operation.previousStateId);
				this.pool.delete(operation.displayId);
				this.live.set(operation.state.id, view);
				this.drawView(view, operation.state, tick);
			} else if (operation.kind === 'hide') {
				const view = this.live.get(operation.previousStateId);
				if (!view) continue;
				this.live.delete(operation.previousStateId);
				view.fire.clear();
				view.smoke.clear();
				view.fire.visible = false;
				view.smoke.visible = false;
				this.pool.set(view.displayId, { ...view, hiddenAt: operation.hiddenAt });
			} else {
				const view = this.pool.get(operation.displayId);
				if (!view) continue;
				this.pool.delete(operation.displayId);
				view.fire.destroy();
				view.smoke.destroy();
			}
		}
		this.previous = next;
	}

	private createView(): ExplosionView {
		const view = { displayId: `explosion-${this.nextDisplayId++}`, fire: new Graphics(), smoke: new Graphics() };
		this.fireLayer.addChild(view.fire);
		this.smokeLayer.addChild(view.smoke);
		return view;
	}

	private findView(displayId: string): ExplosionView | undefined {
		return [...this.live.values()].find((view) => view.displayId === displayId) ?? this.pool.get(displayId);
	}

	private drawView(view: ExplosionView, state: ExplosionState, tick: number): void {
		view.fire.visible = true;
		view.smoke.visible = true;
		view.fire.clear();
		view.smoke.clear();
		drawExplosion(view.fire, view.smoke, state.slot, tick);
	}
}

/**
 * Particles bursting along the direction the ball left in. Near `p = 0` every particle's tip is
 * still close to the origin — jittered speeds are the only thing separating them, which is what
 * reads as one jagged blob rather than sixteen distinct sparks. As `p` grows each particle's own
 * speed pulls it further out than its neighbours, and the blob resolves into separate streaks.
 */
function drawFire(
	fire: Graphics,
	slot: ExplosionSlot,
	p: number,
	baseAngle: number,
	sizeScale: number,
	rng: () => number
): void {
	const spread = easeOutCubic(p);
	const fade = 1 - p * p;
	for (let i = 0; i < PARTICLE_COUNT; i++) {
		const lane = (i / Math.max(1, PARTICLE_COUNT - 1)) * 2 - 1; // -1..1 across the fan
		const angle = baseAngle + lane * FAN_HALF + (rng() - 0.5) * 0.35;
		const speedFactor = 0.5 + rng() * 0.9;
		const lenFactor = 0.35 + rng() * 1.25; // "長短不一" — trail length varies per particle
		const cos = Math.cos(angle);
		const sin = Math.sin(angle);

		const tipDist = FIRE_RADIUS * sizeScale * spread * speedFactor;
		const trailLen = Math.min(tipDist, FIRE_TRAIL * sizeScale * lenFactor);
		const innerDist = tipDist - trailLen;

		const ix = slot.x + cos * innerDist;
		const iy = slot.y + sin * innerDist;
		const ox = slot.x + cos * tipDist;
		const oy = slot.y + sin * tipDist;

		// Gradient trail: white at the end nearer the origin, orange at the outer tip — three
		// short strokes rather than one, since pixi's Graphics has no per-vertex vertex colour.
		const width = FIRE_WIDTH * sizeScale;
		const segs = 3;
		for (let seg = 0; seg < segs; seg++) {
			const t0 = seg / segs;
			const t1 = (seg + 1) / segs;
			fire
				.moveTo(ix + (ox - ix) * t0, iy + (oy - iy) * t0)
				.lineTo(ix + (ox - ix) * t1, iy + (oy - iy) * t1)
				.stroke({ width, color: lerpColor(WHITE, ORANGE, (t0 + t1) / 2), alpha: fade, cap: 'round' });
		}
	}
}

/** Slower, wider, longer-lived puffs drifting out from the same origin — free rein on the look. */
function drawSmoke(
	smoke: Graphics,
	slot: ExplosionSlot,
	p: number,
	baseAngle: number,
	sizeScale: number,
	rng: () => number
): void {
	const spread = easeOutCubic(p);
	const fade = (1 - p) * 0.5;
	if (fade <= 0) return;
	for (let i = 0; i < SMOKE_PUFFS; i++) {
		const angle = baseAngle + (rng() - 0.5) * Math.PI * 1.8;
		const dist = SMOKE_RADIUS * sizeScale * spread * (0.4 + rng() * 0.7);
		const radius = (10 + 26 * spread) * sizeScale * (0.6 + rng() * 0.6);
		const cx = slot.x + Math.cos(angle) * dist;
		const cy = slot.y + Math.sin(angle) * dist - spread * 14; // a light upward drift
		smoke.circle(cx, cy, radius).fill({ color: SMOKE_COLOR, alpha: fade });
	}
}
