// The dev commands are declared once and offered twice — by the electron menu bar and by the
// F9 panel. What matters is that both really are the same list: a command added for one surface
// must appear in the other, and picking it must do the same thing either way.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { DevMenuItem } from 'platform_env';

/** Stand-in for what an electron preload exposes as __SHELL_API__.dev. */
function fakeDevShell() {
	const published: DevMenuItem[][] = [];
	let listener: ((id: string) => void) | undefined;
	(window as { __SHELL__?: string }).__SHELL__ = 'electron';
	(window as { __SHELL_API__?: unknown }).__SHELL_API__ = {
		quit: () => {},
		dev: {
			isDev: true,
			setMenu: (items: DevMenuItem[]) => published.push(items),
			onCommand: (cb: (id: string) => void) => {
				listener = cb;
				return () => (listener = undefined);
			},
		},
	};
	return { published, pick: (id: string) => listener?.(id) };
}

let devMenu: typeof import('../src/devMenu');
let panel: typeof import('../src/debugOverlay');

beforeEach(async () => {
	vi.resetModules();
	document.body.innerHTML = '';
	devMenu = await import('../src/devMenu');
	panel = await import('../src/debugOverlay');
});

afterEach(() => {
	delete (window as { __SHELL_API__?: unknown }).__SHELL_API__;
	delete (window as { __SHELL__?: string }).__SHELL__;
});

const rows = () => [...document.querySelectorAll('#app-debug-overlay .cmd')] as HTMLElement[];
const row = (id: string) => rows().find((r) => r.dataset.id === id);

describe('dev commands', () => {
	it('every command has a unique id and a label', () => {
		const ids = devMenu.devCommands().map((c) => c.id);
		expect(ids.length).toBeGreaterThan(0);
		expect(new Set(ids).size).toBe(ids.length);
		expect(devMenu.devCommands().every((c) => !!c.label)).toBe(true);
	});

	it('an unknown id is a warning, not a crash — the shell may be a version ahead', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(() => devMenu.runDevCommand('nope.not.a.command')).not.toThrow();
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});
});

describe('the electron menu bar', () => {
	it('is handed the whole list, checkboxes resolved', () => {
		const shell = fakeDevShell();
		devMenu.initDevMenu();
		expect(shell.published).toHaveLength(1);
		const items = shell.published[0];
		expect(items.map((i) => i.id)).toEqual(devMenu.devCommands().map((c) => c.id));
		// A command with a `checked` predicate arrives as a boolean; one without has no flag.
		expect(items.find((i) => i.id === 'panel.toggle')?.checked).toBe(false);
		expect(items.find((i) => i.id === 'log.env')).not.toHaveProperty('checked');
	});

	it('a pick runs the command, and republishes so the checkbox catches up', () => {
		const shell = fakeDevShell();
		devMenu.initDevMenu();
		shell.pick('panel.toggle');
		expect(panel.isDebugPanelOpen()).toBe(true);
		expect(shell.published.at(-1)?.find((i) => i.id === 'panel.toggle')?.checked).toBe(true);
	});

	it('nothing is published where the shell has no menu (web)', () => {
		expect(() => devMenu.initDevMenu()).not.toThrow();
	});
});

describe('the F9 panel', () => {
	it('draws the same commands the menu bar gets, grouped', () => {
		devMenu.initDevMenu();
		panel.toggleDebugPanel(true);
		expect(rows().map((r) => r.dataset.id)).toEqual(devMenu.devCommands().map((c) => c.id));
		const heads = [...document.querySelectorAll('#app-debug-overlay .menu .hd')].map((h) => h.textContent);
		expect(heads).toContain('Report to console');
	});

	it('runs a command when its row is clicked', () => {
		const log = vi.spyOn(console, 'group').mockImplementation(() => {});
		vi.spyOn(console, 'log').mockImplementation(() => {});
		vi.spyOn(console, 'groupEnd').mockImplementation(() => {});
		devMenu.initDevMenu();
		panel.toggleDebugPanel(true);
		row('log.env')!.click();
		expect(log).toHaveBeenCalledWith('[dev] environment');
		vi.restoreAllMocks();
	});

	it('shows a checkbox that follows the real state', () => {
		devMenu.initDevMenu();
		panel.toggleDebugPanel(true);
		const box = () => row('panel.inspector')!.querySelector('.box')!.textContent;
		expect(panel.isInspectorOn()).toBe(true);
		expect(box()).toBe('[x]');
		row('panel.inspector')!.click();
		expect(panel.isInspectorOn()).toBe(false);
		expect(box()).toBe('[ ]');
	});

	it('is see-through to the mouse except for the command menu — the game stays playable', () => {
		devMenu.initDevMenu();
		const host = panel.toggleDebugPanel(true) && document.getElementById('app-debug-overlay')!;
		expect((host as HTMLElement).style.pointerEvents).toBe('none');
		expect(document.querySelector('#app-debug-overlay .menu')).toBeTruthy();
	});

	it('F9 opens and closes it', () => {
		devMenu.initDevMenu();
		panel.initDebugOverlay();
		const press = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F9' }));
		press();
		expect(panel.isDebugPanelOpen()).toBe(true);
		press();
		expect(panel.isDebugPanelOpen()).toBe(false);
	});
});
