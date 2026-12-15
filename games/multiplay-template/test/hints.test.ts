// Both HUD hint bars, as this app wires them:
//   • control hints are a mouse control panel — clicking "Enter" must press whatever the
//     cursor is on, exactly as pressing Enter does;
//   • help hints describe the *selected* control and follow the cursor, with no click targets.
// Both must follow a language change without being re-pushed. (The routing itself is
// domgameui's; this guards this app's tables + wiring.)
import { describe, it, expect, beforeAll } from 'vitest';
import { UIMaster, DguScreen, DguListContainer, DguButton, DguCheckBox, DguRangeSlider, register, html } from 'domgameui';
import { initGameI18n, changeLanguage } from '../src/i18n';
import { createHud } from '../src/components/Hud';
import { controlHints } from '../src/components/ControlHintBar';
import { commonGlyphChar, glyphChar, kbGlyphChar } from 'gamepad_fonts';

class Screen extends DguScreen {
	static readonly tag = 'hint-test-screen';
}
class List extends DguListContainer {
	static readonly tag = 'hint-test-list';
}
class Check extends DguCheckBox {
	static readonly tag = 'hint-test-check';
	render() {
		return html`${this.content}`;
	}
}
class Range extends DguRangeSlider {
	static readonly tag = 'hint-test-range';
	render() {
		return html`${this.content}`;
	}
}
class Btn extends DguButton {
	static readonly tag = 'hint-test-btn';
	pressed = 0;
	onPress() {
		this.pressed++;
		return true;
	}
	render() {
		return html`${this.content}`;
	}
}
register(Screen as never);
register(List as never);
register(Btn as never);
register(Check as never);
register(Range as never);

const tick = () => new Promise((r) => queueMicrotask(() => r(null)));
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

async function mount() {
	UIMaster._resetForTest();
	document.body.innerHTML = '';
	const div = document.createElement('div');
	document.body.appendChild(div);
	const uim = UIMaster.create(div as HTMLDivElement);

	const screen = document.createElement(Screen.tag) as Screen;
	const list = document.createElement(List.tag) as List;
	const play = document.createElement(Btn.tag) as Btn;
	play.setAttribute('help', 'Close the game.'); // a string this app really translates
	play.textContent = 'play';
	const plain = document.createElement(Btn.tag) as Btn; // no help text of its own
	plain.textContent = 'plain';
	const check = document.createElement(Check.tag) as Check;
	const range = document.createElement(Range.tag) as Range;
	list.append(play, plain, check, range);
	screen.appendChild(list);
	await uim.showMain(screen as never);
	await tick();
	await frame();

	const hud = createHud();
	await uim.showFG(hud as never);
	controlHints.show();
	await tick();
	await tick();
	const control = hud.querySelector('app-controlhints') as HTMLElement;
	const help = hud.querySelector('app-helphints') as HTMLElement;
	return { hud, control, help, play, plain, check, range };
}

/** The clickable tokens, in bar order (decoration like "/" and the stick glyph is skipped). */
const caps = (bar: HTMLElement) => [...bar.querySelectorAll<HTMLElement>('.dgu-hint-key')];

/** The clickable token showing `char`, or undefined when that glyph names no button. */
const capWith = (bar: HTMLElement, char: string) => caps(bar).find((c) => c.textContent?.includes(char));

describe('control hints', () => {
	beforeAll(() => {
		localStorage.clear();
		initGameI18n();
		changeLanguage('en');
	});

	it('clicking the Enter key cap presses the selected button', async () => {
		const { control, play } = await mount();
		//tokens render as glyphs now, so find the cap by the character, not the word
		const enter = capWith(control, kbGlyphChar('Enter')!)!;
		expect(enter).toBeTruthy();
		enter.click();
		expect(play.pressed).toBe(1);
	});

	it('names one device, not every device that could do it', async () => {
		const { control } = await mount();
		//The bar used to draw `Enter / A` together, which is half wrong for whoever is reading it.
		//No controller has been claimed here, so it speaks keyboard — and only keyboard.
		expect(capWith(control, kbGlyphChar('Enter')!)).toBeTruthy();
		expect(capWith(control, glyphChar('a'))).toBeUndefined();
		//and moving the cursor is not listed at all: it is a hint nobody needs on a pad, and on a
		//keyboard the selected row is what says which keys it takes
		expect(capWith(control, commonGlyphChar('lstick'))).toBeUndefined();
		expect(capWith(control, commonGlyphChar('dpad'))).toBeUndefined();
	});

	it('a toggle says Toggle where a button says Confirm — the row is asked, not the screen', async () => {
		const { control, check } = await mount();
		expect(control.textContent).toContain('Confirm');
		check.active = true; // cursor moves onto the checkbox
		await tick();
		expect(control.textContent).toContain('Toggle');
		expect(control.textContent).not.toContain('Confirm');
	});

	it('a slider hides the Confirm that would do nothing on it', async () => {
		const { control, range } = await mount();
		range.active = true;
		await tick();
		//left/right is the gesture; a press does nothing, so neither the row's word for confirm
		//nor the screen's generic one may appear
		expect(control.textContent).toContain('Adjust');
		expect(control.textContent).not.toContain('Confirm');
		expect(capWith(control, kbGlyphChar('ArrowLeft')!)).toBeTruthy();
	});

	it('labels follow the language without re-pushing the hints', async () => {
		const { control } = await mount();
		expect(control.textContent).toContain('Confirm');
		changeLanguage('tc');
		await tick();
		expect(control.textContent).not.toContain('Confirm');
		changeLanguage('en');
		await tick();
		expect(control.textContent).toContain('Confirm');
	});
});

describe('help hints', () => {
	beforeAll(() => {
		localStorage.clear();
		initGameI18n();
		changeLanguage('en');
	});

	it('describes the selected control and follows the cursor', async () => {
		const { help, plain } = await mount();
		expect(help.textContent?.trim()).toBe('Close the game.');
		plain.active = true; // cursor moves to a control with nothing to say
		await tick();
		expect(help.textContent?.trim()).toBe('');
		expect(help.style.display).toBe('none');
	});

	it('is pure text — nothing in it is clickable', async () => {
		const { help } = await mount();
		expect(help.querySelectorAll('.dgu-interactive').length).toBe(0);
		expect(help.querySelectorAll('.dgu-hint-key').length).toBe(0);
	});

	it('is translated at render time, so it follows a language change', async () => {
		const { help } = await mount();
		expect(help.textContent?.trim()).toBe('Close the game.');
		changeLanguage('tc');
		await tick();
		expect(help.textContent?.trim()).not.toBe('Close the game.');
		expect(help.textContent?.trim()).toBeTruthy();
		changeLanguage('en');
		await tick();
		expect(help.textContent?.trim()).toBe('Close the game.');
	});
});
