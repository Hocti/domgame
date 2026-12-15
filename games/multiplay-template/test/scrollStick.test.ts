// The right stick scrolling a real panel, end to end: controlwrap's shared UI channel carries
// `ui_scroll`, UIMaster hands it to the scroll container the cursor is standing in, and
// `app-scroll` puts a "there is more below" cue over the fold while there is.
//
// This is the pad's answer to a long settings tab. The d-pad moves the cursor and the view
// follows it, which is fine for a list of eight rows and useless for a key map of forty — and
// no help at all on a page with nothing selectable on it, where there is no cursor to follow.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { UIMaster } from 'domgameui';
import type { Input, InputGroup } from 'controlwrap';
import { initGameI18n } from '../src/i18n';
import { initInput } from '../src/input';
import { SettingsPanel } from '../src/screens/SettingsPanel';
import '../src/components';

const settle = () => new Promise((r) => setTimeout(r, 600));
const empty = (): Input => ({ ui_tap: [], ui_pressing: [], ui_repeat: [] });

/** One frame with the right stick pushed `y` (1 = down), as controlwrap delivers it in a menu. */
const stick = (y: number): InputGroup =>
	({
		ui: { ...empty(), ui_scroll: { x: 0, y } },
		system: empty(),
		player: {},
	}) as unknown as InputGroup;

/**
 * The visible tab's scroll viewport, given the geometry happy-dom cannot work out itself.
 * `configurable`, because the settings panel is kept mounted (suspendOnExit) and every test
 * re-stubs the same wrapper with a different shape.
 */
function stubViewport(view = 200, content = 900) {
	const scroll = document.querySelector('app-settings app-scroll') as HTMLElement;
	const wrapper = scroll.querySelector('.dgu-scroll-wrapper') as HTMLElement;
	let scrollTop = 0;
	Object.defineProperties(wrapper, {
		clientHeight: { configurable: true, get: () => view },
		scrollHeight: { configurable: true, get: () => content },
		scrollTop: { configurable: true, get: () => scrollTop, set: (v: number) => (scrollTop = v) },
	});
	return { scroll, wrapper, at: () => scrollTop, set: (v: number) => (scrollTop = v) };
}

const cue = (scroll: HTMLElement) => scroll.querySelector('.app-scroll-more');

describe('right-stick scrolling in the settings panel', () => {
	beforeAll(() => {
		localStorage.clear();
		(globalThis as { Document?: unknown }).Document = document.constructor;
		initGameI18n();
		initInput();
		UIMaster._resetForTest();
		const div = document.createElement('div');
		document.body.appendChild(div);
		UIMaster.create(div as HTMLDivElement);
		UIMaster.instance.analogScrollSpeed = 20;
	});

	// One panel for the whole file: it is `suspendOnExit`, so closing and reopening hands back
	// the same element (and the same wrapper) anyway.
	beforeEach(async () => {
		if (!document.querySelector('app-settings')) {
			void UIMaster.instance.showPanel(document.createElement(SettingsPanel.tag) as never);
			await settle();
		}
	});

	it('scrolls the open tab without moving the cursor', async () => {
		const v = stubViewport();
		const before = UIMaster.instance.activeComponent;

		UIMaster.instance.frameUpdate(stick(1));
		expect(v.at()).toBe(20);
		expect(UIMaster.instance.activeComponent).toBe(before);
	});

	it('stops at the bottom rather than running past it', async () => {
		const v = stubViewport();
		v.set(695);
		UIMaster.instance.frameUpdate(stick(1));
		expect(v.at()).toBe(700); // content 900 − viewport 200
	});

	it('shows the "more below" cue only while there is more below', async () => {
		const v = stubViewport();
		(v.scroll as HTMLElement & { requestUpdate(): void }).requestUpdate();
		await settle();
		expect(cue(v.scroll)).toBeTruthy();

		v.set(700); // read to the end
		v.wrapper.dispatchEvent(new Event('scroll'));
		await settle();
		expect(cue(v.scroll)).toBeNull();
	});

	it('shows no cue at all when everything already fits', async () => {
		const v = stubViewport(900, 900);
		(v.scroll as HTMLElement & { requestUpdate(): void }).requestUpdate();
		await settle();
		expect(cue(v.scroll)).toBeNull();
	});
});
