// App-side i18n glue. Screens/components import `t` (and `t2`) from here, not from the
// package, so the language plumbing has exactly one place to live.
//
// The catalog is this app's own: `games/multiplay-template/locales/all.csv` → `./generated/resources` (via
// `pnpm i18n:sync`). Nothing is shared with the other games — a string only reaches this
// bundle if some file under games/multiplay-template/ or a shared package asks for it.
//
// Re-render on switch: every DguElement renders through lit-html and reads its strings via
// t() at render time, so a language change is just "ask everything on screen to render
// again". Walking the DOM is deliberate — there is no reactive store to subscribe to, and
// panels with suspendOnExit stay mounted while hidden.
import { initI18n, setLanguage, getLanguage, onLanguageChange, isLang, detectDefaultLang, type Lang } from 'i18n';
import { systemLanguage } from 'platform_env';
import { resources } from './generated/resources';
import { settings } from './store/settings';

export { t, t2, LOCALES, LOCALE_NAMES, type Lang } from 'i18n';
export { getLanguage };

function refreshAllUI(): void {
	for (const el of document.querySelectorAll('*')) {
		const maybe = el as { requestUpdate?: () => void };
		if (typeof maybe.requestUpdate === 'function') maybe.requestUpdate();
	}
}

/** Called once from mountGame, before any screen exists. */
export function initGameI18n(): void {
	const saved = settings.get().language;
	initI18n(resources, isLang(saved) ? saved : detectDefaultLang(systemLanguage()));
	onLanguageChange(refreshAllUI);
}

/**
 * Switch language and persist the choice. The write happens even when the language is
 * already active: until the player picks one, `settings.language` is '' and the language
 * is re-detected from the system every launch — choosing the one you were already given
 * has to pin it, or a change of system locale would silently move them off it.
 */
export function changeLanguage(lang: Lang): void {
	settings.set({ language: lang });
	setLanguage(lang); // no-op (and fires no listeners) when it is already current
}
