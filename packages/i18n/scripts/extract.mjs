// pnpm i18n:extract   [--game game2]
//
// For every app that owns a catalog (see scripts/shared.mjs):
// 1. runs i18next-parser over that app + the shared packages → <app>/locales/<lng>/all.json
// 2. merges that key set into <app>/locales/all.csv, the human-editable source of truth
//
// The CSV wins on conflicts: a translation you (or scripts/translate.mjs) put in the CSV is
// never clobbered by the parser's placeholder. Keys that no longer exist in the source are
// dropped, so the CSV can't rot.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { parse } from 'csv-parse/sync';
import { json2csv } from 'json-2-csv';
import { pkgDir, locales, defaultLang, readLocaleJSON, findTargets, targetFilter, rel } from './shared.mjs';

for (const target of findTargets(targetFilter())) {
	//1. run the parser=======================================================

	// via `pnpm exec` — i18next-parser's package `exports` hides bin/cli.js from require.resolve.
	// Through a shell (execSync), not execFileSync: on Windows the launcher is `pnpm.cmd`, and
	// since Node 20 spawning a .cmd without a shell fails outright (EINVAL). The command line is
	// a fixed literal — the app name travels in the environment, not on it.
	console.log(`[i18n] ${target.name}: scanning sources…`);
	execSync('pnpm exec i18next -c i18next-parser.config.js', {
		cwd: pkgDir,
		stdio: 'inherit',
		env: { ...process.env, I18N_TARGET: target.name },
	});

	//2. merge into the CSV===================================================

	const parsed = Object.fromEntries(locales.map((l) => [l, readLocaleJSON(target, l)]));

	const existing = {};
	if (fs.existsSync(target.csvPath)) {
		for (const rec of parse(fs.readFileSync(target.csvPath, 'utf8'), { columns: true, skip_empty_lines: true })) {
			existing[rec.key] = rec;
		}
	}

	// The parser's default-locale catalog is the authoritative key set.
	const keys = Object.keys(parsed[defaultLang]).sort((a, b) => a.localeCompare(b));

	const rows = keys.map((key) => {
		const row = { key };
		for (const locale of locales) {
			if (locale === defaultLang) {
				row[locale] = key; // the key *is* the English text
			} else {
				row[locale] = existing[key]?.[locale]?.trim() || parsed[locale][key]?.trim() || '';
			}
		}
		return row;
	});

	fs.writeFileSync(target.csvPath, json2csv(rows, { keys: ['key', ...locales] }) + '\n', 'utf8');

	const missing = rows.filter((r) => locales.some((l) => l !== defaultLang && !r[l])).length;
	console.log(
		`[i18n] ${target.name}: ${rows.length} keys → ${rel(target.csvPath)}` +
			(missing ? ` (${missing} untranslated)` : '')
	);
}
