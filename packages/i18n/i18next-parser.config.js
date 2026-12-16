// Config for i18next-parser. Never run directly — `pnpm i18n:extract` (scripts/extract.mjs)
// invokes it once per app with I18N_TARGET set, then merges the result into that app's
// locales/all.csv.
//
// One app at a time: the scanned set is that app's own sources plus the shared packages, so
// each catalog contains exactly the strings its bundle can render.
// Keys are the English source strings, so:
//   - the default locale (en) gets `key` as its value — it is already the translation;
//   - every other locale gets '' — an empty cell is the signal "needs translating",
//     which is exactly what scripts/translate.mjs looks for.
import { glob } from 'glob';
import path from 'node:path';
import { repoRoot, findTargets, locales, defaultLang } from './scripts/shared.mjs';

const name = process.env.I18N_TARGET;
if (!name) throw new Error('[i18n] I18N_TARGET is not set — run `pnpm i18n:extract`, not i18next directly');
const [target] = findTargets(name);

const files = glob
	.sync(target.sources, {
		cwd: repoRoot,
		nodir: true,
		ignore: [
			'**/node_modules/**',
			'**/dist/**',
			'**/dist-electron/**',
			'**/size-report/**',
			'**/.turbo/**',
			'**/demo/**', // library demos ship their own toy `t` — not this app's strings
			'**/test/**',
			'**/generated/**', // the catalog we are about to rewrite
			'**/*.d.ts',
			'**/*.test.{ts,tsx}',
			'**/*.config.{ts,tsx}',
			'packages/i18n/**', // don't scan ourselves (the t/t2 definitions)
		],
	})
	.map((f) => path.resolve(repoRoot, f));

export default {
	indentation: 2,
	locales,
	input: files,
	output: path.join(target.localesDir, '$LOCALE/all.json'),
	keepRemoved: false,
	sort: true,
	// Keys are whole English sentences: '.' and ':' are ordinary characters, not structure.
	keySeparator: false,
	namespaceSeparator: false,
	pluralSeparator: false,
	contextSeparator: false,
	verbose: false,
	createOldCatalogs: false,
	defaultValue: (locale, _ns, key) => (locale === defaultLang ? key : ''),
	lexers: {
		ts: [{ lexer: 'JavascriptLexer', functions: ['t', 't2'] }],
		tsx: [{ lexer: 'JsxLexer', functions: ['t', 't2'] }],
	},
};
