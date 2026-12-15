// pnpm i18n:translate   [--game game2]
//
// Fills every empty cell in each app's locales/all.csv by shelling out to the Claude Code CLI
// once per app × target language — cheapest model, no tools, no thinking, one batch each.
// Already-filled cells are never touched, so re-running is idempotent and costs nothing
// when everything is translated.
//
// Flags:  --force        re-translate every row, not just the empty ones
//         --dry          print what would be sent, call nothing
//         --game <app>   only that app's catalog
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { parse } from 'csv-parse/sync';
import { json2csv } from 'json-2-csv';
import { locales, defaultLang, config, findTargets, targetFilter, rel } from './shared.mjs';

const FORCE = process.argv.includes('--force');
const DRY = process.argv.includes('--dry');
const MODEL = process.env.I18N_MODEL ?? 'haiku'; // weakest model — these are UI strings

function askClaude(prompt) {
	try {
		return runClaude(prompt);
	} catch (e) {
		if (e.code === 'ENOENT') {
			throw new Error('the `claude` CLI is not on PATH — install Claude Code, or fill the CSV by hand');
		}
		throw e;
	}
}

function runClaude(prompt) {
	return execFileSync('claude', ['-p', '--model', MODEL, '--output-format', 'text', '--allowedTools', ''], {
		input: prompt,
		encoding: 'utf8',
		maxBuffer: 32 * 1024 * 1024,
		env: { ...process.env, MAX_THINKING_TOKENS: '0' },
	});
}

/** Pull the first JSON object out of the reply (the model may wrap it in a ```json fence). */
function parseReply(text) {
	const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
	const body = fenced ? fenced[1] : text;
	const start = body.indexOf('{');
	const end = body.lastIndexOf('}');
	if (start === -1 || end === -1) throw new Error(`no JSON object in reply:\n${text.slice(0, 500)}`);
	return JSON.parse(body.slice(start, end + 1));
}

for (const target of findTargets(targetFilter())) {
	if (!fs.existsSync(target.csvPath)) {
		console.error(`[i18n] ${rel(target.csvPath)} not found — run \`pnpm i18n:extract\` first.`);
		process.exitCode = 1;
		continue;
	}

	const rows = parse(fs.readFileSync(target.csvPath, 'utf8'), { columns: true, skip_empty_lines: true });
	let changed = 0;

	for (const locale of locales) {
		if (locale === defaultLang) continue;

		const todo = rows.filter((r) => FORCE || !r[locale]?.trim());
		if (todo.length === 0) {
			console.log(`[i18n] ${target.name} ${locale}: nothing to translate`);
			continue;
		}

		const language = config.languageNamesForPrompt?.[locale] ?? config.localeNames?.[locale] ?? locale;
		const payload = Object.fromEntries(todo.map((r) => [r.key, r[defaultLang] || r.key]));

		const prompt = [
			`Translate these video-game UI strings from English to ${language}.`,
			'',
			'Rules:',
			'- Reply with ONLY a JSON object mapping each input key to its translation. No prose, no code fence.',
			'- Use exactly the same keys as the input, unchanged.',
			'- Keep {{placeholders}}, punctuation-only strings, glyphs (✕ ◀ ▶ ↑ ↓) and numbers as they are.',
			'- These are short UI labels (buttons, menu items, settings). Keep them short and idiomatic.',
			'- Leave proper nouns and the game title untranslated.',
			'',
			'Input:',
			JSON.stringify(payload, null, 2),
		].join('\n');

		console.log(`[i18n] ${target.name} ${locale}: translating ${todo.length} strings via claude --model ${MODEL}…`);
		if (DRY) {
			console.log(prompt);
			continue;
		}

		let out;
		try {
			out = parseReply(askClaude(prompt));
		} catch (e) {
			console.error(`[i18n] ${target.name} ${locale}: translation failed — ${e.message}`);
			process.exitCode = 1;
			continue;
		}

		let filled = 0;
		for (const row of todo) {
			const v = out[row.key];
			if (typeof v === 'string' && v.trim()) {
				row[locale] = v.trim();
				filled++;
			}
		}
		changed += filled;
		const skipped = todo.length - filled;
		console.log(
			`[i18n] ${target.name} ${locale}: filled ${filled}` +
				(skipped ? `, ${skipped} left empty (not in reply)` : '')
		);
	}

	if (DRY) continue;

	if (changed > 0) {
		fs.writeFileSync(target.csvPath, json2csv(rows, { keys: ['key', ...locales] }) + '\n', 'utf8');
		console.log(`[i18n] wrote ${rel(target.csvPath)} — review the diff, then run \`pnpm i18n:import\``);
	} else {
		console.log(`[i18n] ${target.name}: nothing changed`);
	}
}
