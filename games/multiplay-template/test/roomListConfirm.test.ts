// RoomListScreen.back() disconnects the whole session — the most disruptive exit on this
// screen — so it asks first. Needs a real UIMaster (unlike onlineFlow.test.ts's bare-element
// mounts) because AlertPanel.confirm shows an actual modal panel.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { disconnect, netSource, setNetSourceForTest } from '../src/net/transport';
import { FakeNetSource } from '../src/net/fakeSource';
import '../src/components';
import '../src/screens/RoomListScreen';

// Confirming Back hands off to nav.toMenu(), which needs the app booted (the module-level `uim`
// in src/app.ts) — irrelevant to what this file tests, so it is stubbed rather than booting the
// whole app just to satisfy a call this screen makes on success.
vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return { ...actual, nav: { ...actual.nav, toMenu: () => {} } };
});

const settle = () => new Promise((r) => setTimeout(r, 600));
const press = (el: Element) => (el as unknown as { doPress(): boolean }).doPress();

beforeAll(() => {
	UIMaster._resetForTest();
	const div = document.createElement('div');
	document.body.appendChild(div);
	UIMaster.create(div as HTMLDivElement);
});

beforeEach(() => {
	setNetSourceForTest(new FakeNetSource('Hocti'));
});

afterEach(async () => {
	await UIMaster.instance.closeAllPanel();
	disconnect();
});

describe('RoomListScreen back', () => {
	it('asks before disconnecting, and only disconnects on yes', async () => {
		const screen = document.createElement('app-roomlist') as HTMLElement & {
			captureInput(ip: unknown): boolean;
		};
		await UIMaster.instance.showMain(screen as never);
		await settle();

		const backBtn = [...screen.querySelectorAll('app-btn')].find((b) => b.textContent?.includes('Back'))!;
		press(backBtn);
		await settle();
		const dialog = document.querySelector('app-alert')!;
		expect(dialog).not.toBeNull();
		expect(netSource()).not.toBeNull(); // still connected — the confirm hasn't resolved yet

		const noBtn = [...dialog.querySelectorAll('app-btn')].find((b) => b.textContent?.includes('No'))!;
		press(noBtn);
		await settle();
		expect(netSource()).not.toBeNull(); // "No" must not disconnect

		press(backBtn);
		await settle();
		const dialog2 = document.querySelector('app-alert')!;
		const yesBtn = [...dialog2.querySelectorAll('app-btn')].find((b) => b.textContent?.includes('Yes'))!;
		press(yesBtn);
		await settle();
		expect(netSource()).toBeNull();
	});

	it('the cancel key goes through the same confirm, not straight to disconnect', async () => {
		const screen = document.createElement('app-roomlist') as HTMLElement & {
			captureInput(ip: unknown): boolean;
		};
		await UIMaster.instance.showMain(screen as never);
		await settle();

		screen.captureInput({ ui_tap: ['cancel'], ui_pressing: [], ui_repeat: [] });
		await settle();
		expect(document.querySelector('app-alert')).not.toBeNull();
		expect(netSource()).not.toBeNull();
	});
});
