// Tiny i18next wrapper. Runtime only: the strings live with the app that renders them.
//
// The English source string *is* the key: `t('Start Game')` looks up 'Start Game' in the
// current language and falls back to the literal itself when there is no translation, so
// the UI never shows a raw key. Nothing here is async — the caller hands `initI18n()` an
// already-compiled catalog (`<app>/src/generated/resources.ts`), so init is a synchronous
// call and a shell can mount the game in one tick.
//
// One catalog per app, never a shared one: each game owns `<app>/locales/all.csv` and only
// its own strings reach its bundle. The *locale list* is shared (i18n.config.json →
// src/generated/locales.ts) because adding a language is a project-wide decision.
//
// Workflow (see README): edit source → `pnpm i18n:sync` → commit <app>/locales/all.csv.
import i18next from 'i18next';
import { LOCALES, DEFAULT_LANG, LOCALE_NAMES } from './generated/locales';

export type Lang = (typeof LOCALES)[number];

/** An app's compiled catalog: language → (English key → translation). */
export type Resources = Partial<Record<Lang, Record<string, string>>>;

export { LOCALES, DEFAULT_LANG, LOCALE_NAMES };

/** `<html lang>` per language: it decides which regional shape the browser gives a Han character. */
const HTML_LANG: Record<Lang, string> = { en: 'en', tc: 'zh-Hant', sc: 'zh-Hans', ja: 'ja', ko: 'ko' };

function applyDocumentLang(lang: Lang): void {
	if (typeof document !== 'undefined') document.documentElement.lang = HTML_LANG[lang];
}

const listeners = new Set<(lang: Lang) => void>();

export function isLang(v: unknown): v is Lang {
	return typeof v === 'string' && (LOCALES as readonly string[]).includes(v);
}

/** Resolve the primary system language for a player who has never selected one. */
export function detectDefaultLang(tag = typeof navigator === 'undefined' ? '' : navigator.languages?.[0] || navigator.language): Lang {
	const [language, ...subtags] = tag.toLowerCase().replaceAll('_', '-').split('-');
	if (language === 'ja' || language === 'ko') return language;
	if (language !== 'zh') return DEFAULT_LANG;
	if (subtags.includes('hant')) return 'tc';
	if (subtags.includes('hans')) return 'sc';
	return subtags.includes('cn') || subtags.includes('sg') ? 'sc' : 'tc';
}

/**
 * Synchronous init with the calling app's own catalog. Safe to call twice (the second call
 * just switches language — the catalog is fixed by the first, one app per process).
 */
export function initI18n(resources: Resources, lang?: Lang): void {
	const lng = lang && isLang(lang) ? lang : detectDefaultLang();
	if (i18next.isInitialized) {
		setLanguage(lng);
		return;
	}
	void i18next.init({
		resources: Object.fromEntries(LOCALES.map((l) => [l, { translation: resources[l] ?? {} }])),
		lng,
		fallbackLng: DEFAULT_LANG,
		supportedLngs: LOCALES as unknown as string[],
		// Keys are whole English sentences — they contain '.' and ':' as ordinary text.
		keySeparator: false,
		nsSeparator: false,
		interpolation: { escapeValue: false },
		// A missing/blank entry must fall through to the English key, never render empty.
		returnEmptyString: false,
		initImmediate: false,
	});
	applyDocumentLang(lng);
}

/**
 * Translate. The key is the English source string, which doubles as the default value.
 * `t('Hello {{name}}', { name })` interpolates.
 */
export function t(key: string, options?: Record<string, unknown>): string {
	if (!i18next.isInitialized) return key;
	return String(i18next.t(key, { defaultValue: key, ...options }));
}

/**
 * Deferred-translation marker. Returns the string untouched, but makes the extractor pick
 * it up — use it where a string is *defined* far from where it is *rendered* (const tables,
 * enum labels, config objects), then run the value through `t()` at render time:
 *
 *   const MENU = [t2('Single Play'), t2('Settings')];   // extracted, still English here
 *   html`<b>${t(MENU[0])}</b>`                          // translated here
 */
export function t2<T extends string>(str: T): T {
	return str;
}

export function getLanguage(): Lang {
	const l = i18next.language;
	return isLang(l) ? l : DEFAULT_LANG;
}

export function setLanguage(lang: Lang): void {
	if (!isLang(lang) || getLanguage() === lang) return;
	void i18next.changeLanguage(lang);
	applyDocumentLang(lang);
	for (const cb of listeners) cb(lang);
}

/** Subscribe to language changes. Returns an unsubscribe function. */
export function onLanguageChange(cb: (lang: Lang) => void): () => void {
	listeners.add(cb);
	return () => listeners.delete(cb);
}
