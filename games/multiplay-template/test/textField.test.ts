// The text field's whole point is the boundary between "the keyboard drives the menus" and
// "the keyboard drives the text", so that boundary is what is tested — not the markup.
import { describe, it, expect } from 'vitest';
import type { Input } from 'controlwrap';
import '../src/components/TextField';
import type { TextField } from '../src/components/TextField';

const tick = () => new Promise((r) => setTimeout(r, 0));

const tap = (...buttons: string[]): Input => ({ ui_tap: buttons, ui_pressing: [], ui_repeat: [] });

async function mount(value = 'hello'): Promise<TextField> {
	const el = document.createElement('app-textfield') as TextField;
	el.setAttribute('value', value);
	document.body.appendChild(el);
	await tick();
	await tick();
	return el;
}

describe('DguTextField', () => {
	it('does not enter editing just because the cursor landed on it', async () => {
		const el = await mount();
		el.active = true;
		expect(el.editing).toBe(false);
	});

	it('enters editing on confirm and leaves on cancel, restoring the old value', async () => {
		const el = await mount('before');
		el.captureInput(tap('confirm'));
		expect(el.editing).toBe(true);
		await tick();

		const input = el.querySelector('input')!;
		input.value = 'after';
		input.dispatchEvent(new Event('input'));
		expect(el.value).toBe('after');

		el.captureInput(tap('cancel'));
		expect(el.editing).toBe(false);
		expect(el.value).toBe('before');
	});

	it('keeps the typed value when confirm commits', async () => {
		const el = await mount('before');
		el.captureInput(tap('confirm'));
		await tick();
		const input = el.querySelector('input')!;
		input.value = 'after';
		input.dispatchEvent(new Event('input'));

		el.captureInput(tap('confirm'));
		expect(el.editing).toBe(false);
		expect(el.value).toBe('after');
	});

	it('swallows direction input while editing so the menu cannot walk out from under it', async () => {
		const el = await mount();
		el.captureInput(tap('confirm'));
		// Not "returns false so the parent moves the cursor" — true means consumed, which is
		// what keeps the arrows on the caret while a field is open.
		expect(el.captureInput(tap('down'))).toBe(true);
		expect(el.captureInput(tap('left'))).toBe(true);
		expect(el.editing).toBe(true);
	});

	it('passes direction input to the parent when it is NOT editing', async () => {
		const el = await mount();
		expect(el.captureInput(tap('down'))).toBe(false);
	});

	it('leaves editing when focus quietly leaves the field (native blur)', async () => {
		// Regression: clicking away — a different field, a button, blank space — moves focus
		// without ever going through Enter/Esc/Tab, so nothing cleared `editing` and the
		// "typing" label stuck around forever.
		const el = await mount('before');
		el.captureInput(tap('confirm'));
		await tick();
		const input = el.querySelector('input')!;
		input.value = 'after';
		input.dispatchEvent(new Event('input'));

		input.dispatchEvent(new Event('blur'));
		expect(el.editing).toBe(false);
		expect(el.value).toBe('after'); // blur commits, like confirm — it does not discard
	});

	it('stops driving the keyboard once it leaves the DOM mid-edit', async () => {
		const el = await mount();
		el.captureInput(tap('confirm'));
		expect(el.editing).toBe(true);
		el.remove();
		// A field torn down while editing would otherwise leave its capture-phase window
		// listener behind, swallowing every keystroke in the app from then on.
		expect(el.editing).toBe(false);
	});
});
