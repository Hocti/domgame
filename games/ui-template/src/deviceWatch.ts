// Tracks the *latest* input device so the UI (hint bar) can dress itself to match.
//
// game2's menu is "system UI": every device drives it, not one claimed player. But the
// hints should still show the right glyphs for whatever the user just touched — a keyboard
// key → keyboard caps; an Xbox pad → Xbox buttons; a PS5 pad → ✕/○. With two pads plugged
// in (say Xbox + PS5) the most-recently-pressed one wins, so the hints flip live.
//
// Keyboard edges come free from a keydown listener. Gamepad edges are found by polling
// navigator.getGamepads() each frame and diffing against the previous snapshot (a NEW button
// press or a stick crossing the deadzone counts as activity — a held button does not keep
// stealing focus from the keyboard).
import { padFontId, type GamepadInfo } from 'gamepad_standardizer';
import type { FontId } from 'gamepad_fonts';

export type Device = { kind: 'keyboard' } | { kind: 'gamepad'; fontId: FontId };

let current: Device = { kind: 'keyboard' };
const listeners = new Set<(d: Device) => void>();

export function getDevice(): Device {
	return current;
}

export function onDeviceChange(cb: (d: Device) => void): () => void {
	listeners.add(cb);
	return () => listeners.delete(cb);
}

function set(next: Device): void {
	const same =
		next.kind === current.kind &&
		(next.kind !== 'gamepad' || next.fontId === (current as { fontId?: FontId }).fontId);
	if (same) return;
	current = next;
	for (const cb of listeners) cb(current);
}

/** Extract the 4-hex vendor id from a Gamepad.id string (Chromium format). */
function vendorOf(id: string): string | undefined {
	return /vendor:?\s*([0-9a-f]{4})/i.exec(id)?.[1].toLowerCase();
}

const AXIS_DEADZONE = 0.5;
const prev = new Map<number, { buttons: boolean[]; axes: number[] }>();

function pollGamepads(): void {
	const pads = navigator.getGamepads?.() ?? [];
	for (const gp of pads) {
		if (!gp) continue;
		const before = prev.get(gp.index);
		let active = false;
		if (before) {
			for (let i = 0; i < gp.buttons.length && !active; i++) {
				if (gp.buttons[i].pressed && !before.buttons[i]) active = true;
			}
			for (let i = 0; i < gp.axes.length && !active; i++) {
				if (Math.abs(gp.axes[i]) >= AXIS_DEADZONE && Math.abs(before.axes[i] ?? 0) < AXIS_DEADZONE)
					active = true;
			}
		}
		prev.set(gp.index, { buttons: gp.buttons.map((b) => b.pressed), axes: Array.from(gp.axes) });
		if (active) {
			const fontId = padFontId({ vendor: vendorOf(gp.id) } as GamepadInfo);
			set({ kind: 'gamepad', fontId });
		}
	}
}

let started = false;

/** Attach the keyboard listener (call once, at boot). */
export function startDeviceWatch(): void {
	if (started) return;
	started = true;
	// capture phase so we still see keys that a control might consume
	window.addEventListener('keydown', () => set({ kind: 'keyboard' }), true);
}

/** Call once per frame to catch gamepad button/stick edges. */
export function pollDevices(): void {
	pollGamepads();
}
