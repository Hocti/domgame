import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

// Minimal KEY=VALUE `.env` reader for the electron main process. Vite's import.meta.env
// only exists in the renderer, and the main process is compiled by plain tsc — so shell
// config (currently just the Steam appid) is read here instead.
//
// Precedence: real process env > .env file > caller default.

const candidates = (): string[] => {
	// dev: cwd is apps/shell-steam; built: __dirname is dist-electron/, so ../ is the app root.
	const dirs = [process.cwd(), path.join(__dirname, '..')];
	if (app.isPackaged) dirs.push(process.resourcesPath);
	return dirs.map((d) => path.join(d, '.env'));
};

let cache: Record<string, string> | undefined;

function fileEnv(): Record<string, string> {
	if (cache) return cache;
	const out: Record<string, string> = {};
	for (const file of candidates()) {
		let text: string;
		try {
			text = fs.readFileSync(file, 'utf8');
		} catch {
			continue;
		}
		for (const line of text.split(/\r?\n/)) {
			if (/^\s*(#|$)/.test(line)) continue;
			const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
			if (m) out[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
		}
		break; // first .env found wins
	}
	cache = out;
	return out;
}

export function env(key: string): string | undefined {
	return process.env[key] ?? fileEnv()[key];
}

/** Positive-integer env value, or `fallback` when unset/unparsable. */
export function envInt(key: string, fallback: number): number {
	const n = Number(env(key));
	return Number.isInteger(n) && n > 0 ? n : fallback;
}
