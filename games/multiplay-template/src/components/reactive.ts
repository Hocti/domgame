// Owned helper. Edit freely.
//
// `DguElement` re-renders on three things: connection, an observed *attribute* changing, and
// whatever the component asks for itself. A `.prop=${}` binding is none of those — lit sets it
// with a plain assignment, which runs no code and schedules no render. So a component whose
// output depends on a property handed down by its parent silently keeps painting the values it
// had at its last render, and only *looks* right because something unrelated (the cursor landing
// on it) happened to re-render it at the right moment.
//
// That is exactly how the character-select grid showed one player's name under two colours at
// once: the swatch the cursor had just left was never told to render again, so it kept the
// caption from when it *was* that player's colour, while the newly pressed one rendered the same
// caption correctly. The same bug hides in every property-fed component — a room row whose
// player count changes under a cursor that is elsewhere, for one.
//
// Attributes are not an answer here: these values are booleans, objects and translated strings,
// and round-tripping them through the DOM as text would be both lossy and slower.
import type { DguElement } from 'domgameui';

/**
 * Give `cls` property accessors that re-render on change.
 *
 * Call it once, after the class body, with every property a parent sets via `.prop=${}` and its
 * default. The properties must **not** also be declared as class fields — a class field is an
 * own property and would shadow the prototype accessor defined here, putting the bug straight
 * back. Declare them with `declare` (type only, no initialiser) instead:
 *
 * ```ts
 * class Swatch extends DguButton {
 *   declare taken: boolean;
 * }
 * reactive(Swatch, { taken: false });
 * ```
 *
 * Identical values are dropped rather than re-rendered: a parent re-render assigns every binding
 * whether or not it changed, and `requestUpdate` is microtask-batched but not free.
 */
export function reactive<T extends DguElement>(cls: new (...args: never[]) => T, props: Record<string, unknown>): void {
	for (const [name, initial] of Object.entries(props)) {
		const store = Symbol(name);
		Object.defineProperty(cls.prototype, name, {
			configurable: true,
			enumerable: true,
			get(this: Record<symbol, unknown>): unknown {
				return store in this ? this[store] : initial;
			},
			set(this: Record<symbol, unknown> & DguElement, v: unknown): void {
				if (store in this && this[store] === v) return;
				this[store] = v;
				this.requestUpdate();
			},
		});
	}
}
