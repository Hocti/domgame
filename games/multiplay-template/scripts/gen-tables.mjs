// Emits the literal lookup tables in src/game/tables.ts:
//
//   node scripts/gen-tables.mjs
//
// The simulation contains no trigonometry, because `Math.cos`/`sin`/`atan2` are not specified to
// a particular result by ECMAScript and a rollback netcode needs both machines to agree on a
// frame exactly. The angles are therefore literal constants, already rounded to the 3 decimals
// `quantizeDeep` keeps. Run this only when one of the constants below changes, and paste the
// output into tables.ts — the values are checked in on purpose, so nothing computes them at load.
const q = (v) => {
	const r = Math.round(v * 1000) / 1000;
	return (r === 0 ? 0 : r).toFixed(3);
};

const MAX_OFFSET_DEG = 42;
const BOUNCE_STEPS = 64; // 65 entries, index 0..64

let out = '';

out += 'export const BOUNCE: readonly (readonly [number, number])[] = [\n';
for (let i = 0; i <= BOUNCE_STEPS; i++) {
	const offset = (i / BOUNCE_STEPS) * 2 - 1;
	const a = (offset * MAX_OFFSET_DEG * Math.PI) / 180;
	out += `\t[${q(Math.cos(a))}, ${q(Math.sin(a))}],`;
	out += i % 4 === 3 ? '\n' : '';
}
out += '\n];\n\n';

const SERVE_DEG = 30;
out += 'export const SERVE_TRIG: readonly (readonly [number, number])[] = [\n';
for (let i = 0; i <= SERVE_DEG * 2; i++) {
	const a = ((i - SERVE_DEG) * Math.PI) / 180;
	out += `\t[${q(Math.cos(a))}, ${q(Math.sin(a))}],`;
	out += i % 4 === 3 ? '\n' : '';
}
out += '\n];\n\n';

// input (ax, ay) with ax, ay in -4..4 → unit-ish vector, magnitude capped at 1
out += 'export const AXIS_NORM: readonly (readonly [number, number])[] = [\n';
for (let ay = -4; ay <= 4; ay++) {
	for (let ax = -4; ax <= 4; ax++) {
		const mag = Math.sqrt(ax * ax + ay * ay);
		const scale = mag > 4 ? 4 / mag : 1;
		out += `\t[${q((ax * scale) / 4)}, ${q((ay * scale) / 4)}],`;
	}
	out += '\n';
}
out += '];\n';

console.log(out);
