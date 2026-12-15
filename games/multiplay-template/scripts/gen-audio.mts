// pnpm --filter multiplay-template gen-audio
// Synthesises tiny royalty-free WAVs (no external assets). Committed under this game's own
// `assets/audio/` — runtime assets are served as files, not compiled into the bundle, so they
// live beside `src/` rather than inside it. See docs/agent/assets.md.
import { writeFile, mkdir } from 'node:fs/promises';

const SR = 22050; // plenty for these simple low-freq tones; keeps the committed WAVs small
const OUT = new URL('../assets/audio/', import.meta.url);

function writeWav(samples: Float32Array): Buffer {
	const n = samples.length;
	const buf = Buffer.alloc(44 + n * 2);
	buf.write('RIFF', 0);
	buf.writeUInt32LE(36 + n * 2, 4);
	buf.write('WAVE', 8);
	buf.write('fmt ', 12);
	buf.writeUInt32LE(16, 16);
	buf.writeUInt16LE(1, 20); // PCM
	buf.writeUInt16LE(1, 22); // mono
	buf.writeUInt32LE(SR, 24);
	buf.writeUInt32LE(SR * 2, 28);
	buf.writeUInt16LE(2, 32);
	buf.writeUInt16LE(16, 34);
	buf.write('data', 36);
	buf.writeUInt32LE(n * 2, 40);
	for (let i = 0; i < n; i++) {
		const s = Math.max(-1, Math.min(1, samples[i]));
		buf.writeInt16LE((s * 32767) | 0, 44 + i * 2);
	}
	return buf;
}

const tri = (t: number, f: number) => 2 * Math.abs(2 * ((t * f) % 1) - 1) - 1;
const sine = (t: number, f: number) => Math.sin(2 * Math.PI * f * t);
const square = (t: number, f: number) => ((t * f) % 1 < 0.5 ? 1 : -1);
// smooth attack/release envelope over a note of length `len` at local time `lt`
const env = (lt: number, len: number) => Math.min(1, lt / 0.02) * Math.min(1, (len - lt) / 0.03);

function bgmMenu(): Float32Array {
	const dur = 3;
	const out = new Float32Array(SR * dur);
	const notes = [220, 277, 330, 277];
	const noteLen = 0.5;
	for (let i = 0; i < out.length; i++) {
		const t = i / SR;
		const idx = Math.floor((t / noteLen) % notes.length);
		const lt = t % noteLen;
		out[i] = tri(t, notes[idx]) * env(lt, noteLen) * 0.25;
	}
	return out;
}

function bgmSettings(): Float32Array {
	const dur = 3;
	const out = new Float32Array(SR * dur);
	const notes = [174, 220];
	const noteLen = 2;
	for (let i = 0; i < out.length; i++) {
		const t = i / SR;
		const idx = Math.floor((t / noteLen) % notes.length);
		const lt = t % noteLen;
		out[i] = (sine(t, notes[idx]) + sine(t, notes[idx] * 2) * 0.3) * env(lt, noteLen) * 0.22;
	}
	return out;
}

function bgmGame(): Float32Array {
	const dur = 2;
	const out = new Float32Array(SR * dur);
	const notes = [110, 110, 165, 110];
	const noteLen = 0.5;
	for (let i = 0; i < out.length; i++) {
		const t = i / SR;
		const idx = Math.floor((t / noteLen) % notes.length);
		const lt = t % noteLen;
		out[i] = square(t, notes[idx]) * env(lt, noteLen) * 0.18;
	}
	return out;
}

function tone(freqAt: (t: number) => number, len: number, wave: 'sine' | 'square' = 'sine', vol = 0.4): Float32Array {
	const out = new Float32Array(Math.floor(SR * len));
	let phase = 0;
	for (let i = 0; i < out.length; i++) {
		const t = i / SR;
		const f = freqAt(t);
		phase += (2 * Math.PI * f) / SR;
		const s = wave === 'square' ? (Math.sin(phase) >= 0 ? 1 : -1) : Math.sin(phase);
		out[i] = s * Math.min(1, (len - t) / 0.02) * Math.min(1, t / 0.005) * vol;
	}
	return out;
}

function seScore(): Float32Array {
	const parts = [tone(() => 660, 0.07), tone(() => 880, 0.07), tone(() => 1320, 0.09)];
	const total = parts.reduce((a, p) => a + p.length, 0);
	const out = new Float32Array(total);
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

const files: Record<string, Float32Array> = {
	'bgm-menu': bgmMenu(),
	'bgm-settings': bgmSettings(),
	'bgm-game': bgmGame(),
	'se-move': tone(() => 660, 0.03),
	'se-select': tone(() => 880, 0.05),
	'se-click': tone((t) => 440 + (880 - 440) * (t / 0.08), 0.08),
	'se-back': tone((t) => 440 + (220 - 440) * (t / 0.08), 0.08),
	'se-hit': tone(() => 1200, 0.04, 'square'),
	'se-wall': tone(() => 300, 0.04),
	'se-score': seScore(),
};

await mkdir(OUT, { recursive: true });
let total = 0;
for (const [name, samples] of Object.entries(files)) {
	const buf = writeWav(samples);
	await writeFile(new URL(`${name}.wav`, OUT), buf);
	total += buf.length;
	console.log(`${name}.wav: ${(buf.length / 1024).toFixed(1)} KB`);
}
console.log(`total ${(total / 1024).toFixed(1)} KB`);
