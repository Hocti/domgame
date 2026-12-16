// The package holds no strings any more — each app passes its own catalog to initI18n() —
// so these tests bring their own fixture and assert the wrapper's behaviour, not any game's
// wording. Per-app catalogs are covered by <app>/test/i18nSwitch.test.ts.
import { describe, it, expect, beforeAll } from 'vitest';
import {
	initI18n,
	t,
	t2,
	setLanguage,
	getLanguage,
	isLang,
	detectDefaultLang,
	LOCALE_NAMES,
	type Resources,
} from '../src/index';

const resources: Resources = {
	en: {},
	tc: {
		'Start Game': '開始遊戲',
		'Logged in as {{name}}': '登入為 {{name}}',
	},
};

describe('i18n', () => {
	beforeAll(() => initI18n(resources, 'en'));

	it('returns the key when there is no translation', () => {
		expect(t('a string nobody ever translated')).toBe('a string nobody ever translated');
	});

	it('translates a known key and switches language', () => {
		expect(t('Start Game')).toBe('Start Game');
		setLanguage('tc');
		expect(getLanguage()).toBe('tc');
		expect(t('Start Game')).toBe('開始遊戲');
		setLanguage('en');
		expect(t('Start Game')).toBe('Start Game');
	});

	it('keeps <html lang> on the current language', () => {
		expect(document.documentElement.lang).toBe('en');
		setLanguage('tc');
		expect(document.documentElement.lang).toBe('zh-Hant');
		setLanguage('en');
		expect(document.documentElement.lang).toBe('en');
	});

	it('falls back to English for a key missing in the target language', () => {
		setLanguage('tc');
		expect(t('not in the catalog')).toBe('not in the catalog');
		setLanguage('en');
	});

	it('interpolates', () => {
		expect(t('Logged in as {{name}}', { name: 'Ada' })).toBe('Logged in as Ada');
		setLanguage('tc');
		expect(t('Logged in as {{name}}', { name: 'Ada' })).toBe('登入為 Ada');
		setLanguage('en');
	});

	it('t2 is the identity (extraction marker only)', () => {
		expect(t2('Move')).toBe('Move');
	});

	it('isLang guards the persisted setting', () => {
		expect(isLang('tc')).toBe(true);
		expect(isLang('fr')).toBe(false);
		expect(isLang(undefined)).toBe(false);
	});

	it('language names are never translated', () => {
		expect(LOCALE_NAMES.tc).toBe('繁體中文');
		setLanguage('tc');
		expect(LOCALE_NAMES.en).toBe('English');
		setLanguage('en');
	});

	it('defaults to tc for any Chinese system locale, en otherwise', () => {
		const nav = globalThis.navigator as { languages?: readonly string[] };
		const original = nav.languages;
		const set = (langs: string[]) => Object.defineProperty(nav, 'languages', { value: langs, configurable: true });

		for (const tag of ['zh-TW', 'zh-HK', 'zh-CN', 'zh-Hant', 'zh-Hans', 'zh']) {
			set([tag]);
			expect(detectDefaultLang(), tag).toBe('tc');
		}
		// A packaged Electron app carries only en-US.pak, so it puts en-US ahead of the system's own.
		set(['en-US', 'zh-TW', 'zh']);
		expect(detectDefaultLang()).toBe('tc');
		for (const tag of ['en-US', 'ja-JP', 'de']) {
			set([tag]);
			expect(detectDefaultLang(), tag).toBe('en');
		}

		Object.defineProperty(nav, 'languages', { value: original, configurable: true });
	});
});
