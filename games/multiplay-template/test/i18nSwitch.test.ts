// Guards the contract that makes live language switching work: components read their
// strings through t() at render time, and changeLanguage() asks everything mounted to
// render again. If either half breaks, the UI silently keeps the old language.
import { describe, it, expect, beforeAll } from 'vitest';
import { DguElement, register, html } from 'domgameui';
import { initGameI18n, changeLanguage, t } from '../src/i18n';
import { settings } from '../src/store/settings';

class Probe extends DguElement {
	static readonly tag = 'i18n-probe';
	render() {
		return html`<span class="out">${t('About')}</span>`;
	}
}
register(Probe);

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('live language switching', () => {
	beforeAll(() => {
		localStorage.clear();
		initGameI18n();
		changeLanguage('en');
	});

	it('renders through t() and re-renders on switch', async () => {
		const el = document.createElement(Probe.tag);
		document.body.appendChild(el);
		await flush();
		expect(el.querySelector('.out')?.textContent).toBe('About');

		changeLanguage('tc');
		await flush();
		expect(el.querySelector('.out')?.textContent).toBe('關於');

		changeLanguage('en');
		await flush();
		expect(el.querySelector('.out')?.textContent).toBe('About');

		el.remove();
	});

	it('persists the choice so the next launch starts in it', () => {
		changeLanguage('tc');
		expect(settings.get().language).toBe('tc');
		changeLanguage('en');
		expect(settings.get().language).toBe('en');
	});
});
