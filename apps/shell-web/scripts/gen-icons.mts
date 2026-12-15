// pnpm --filter shell-web gen-icons
// Generates the shell's neutral fallback PWA icons (dark bg + a d-pad cross) with a hand-rolled
// PNG encoder — no deps. They are what a game that declares no `"game".icons` gets; a game's own
// icons live in its own public/ and are named in its package.json (@mono/configs/gameResolve).
import { deflateSync } from 'node:zlib';
import { writeFile, mkdir } from 'node:fs/promises';

const OUT = new URL('../public/', import.meta.url);

const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();
function crc32(buf: Buffer): number {
	let c = 0xffffffff;
	for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length, 0);
	const typeBuf = Buffer.from(type, 'ascii');
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
	return Buffer.concat([len, typeBuf, data, crc]);
}
function png(w: number, h: number, rgba: Buffer): Buffer {
	const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // RGBA
	const raw = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) {
		raw[y * (w * 4 + 1)] = 0; // filter: none
		rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
	}
	return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function drawIcon(size: number): Buffer {
	const rgba = Buffer.alloc(size * size * 4);
	const set = (x: number, y: number, r: number, g: number, b: number) => {
		const i = (y * size + x) * 4;
		rgba[i] = r;
		rgba[i + 1] = g;
		rgba[i + 2] = b;
		rgba[i + 3] = 255;
	};
	// A d-pad cross inside the maskable safe zone (the central 80%), so no platform crops it.
	const arm = size * 0.3; // half the cross's length
	const half = size * 0.09; // half an arm's width
	const cx = size / 2;
	const cy = size / 2;
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const dx = Math.abs(x + 0.5 - cx);
			const dy = Math.abs(y + 0.5 - cy);
			const white = (dx < half && dy < arm) || (dy < half && dx < arm);
			if (white) set(x, y, 255, 255, 255);
			else set(x, y, 10, 10, 20);
		}
	}
	return png(size, size, rgba);
}

await mkdir(OUT, { recursive: true });
for (const size of [192, 512]) {
	await writeFile(new URL(`icon-${size}.png`, OUT), drawIcon(size));
	console.log(`icon-${size}.png`);
}
