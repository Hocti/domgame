// Region removed from the form (it is not a player's choice — see the file header comment for
// why), the password checkbox and its field sharing one row, and backing out asking first: all
// three are pinned here rather than left to be re-broken by the next edit.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { disconnect, netSource, setNetSourceForTest } from '../src/net/transport';
import { FakeNetSource } from '../src/net/fakeSource';
import '../src/components';
import '../src/screens/CreateRoomPanel';

// Creating a room hands off to nav.toWaitingRoom(), which needs the app booted (UIMaster wired
// into src/app.ts's module-level `uim`) — irrelevant to what this file tests, so it is stubbed
// out rather than booting the whole app just to satisfy a call this panel makes on success.
vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return { ...actual, nav: { ...actual.nav, toWaitingRoom: () => {} } };
});

const settle = () => new Promise((r) => setTimeout(r, 600));

async function openPanel() {
	const panel = document.createElement('app-createroom-panel') as HTMLElement & {
		close(): Promise<void>;
		captureInput(ip: unknown): boolean;
	};
	await UIMaster.instance.showPanel(panel as never);
	await settle();
	return panel;
}

const press = (el: Element) => (el as unknown as { doPress(): boolean }).doPress();
const confirmDialog = () => document.querySelector('app-alert');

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

describe('CreateRoomPanel', () => {
	it('does not ask the player to pick a region', async () => {
		const panel = await openPanel();
		expect(panel.querySelector('app-select[name=region]')).toBeNull();
	});

	it('creates the room with a region nobody typed in', async () => {
		const panel = await openPanel();
		press(panel.querySelector('app-btn[name=create]')!);
		await settle();
		const room = netSource()!.currentRoom()!.room;
		expect(room.region).toBeTruthy(); // guessRegion() always returns one of the known codes
	});

	it('offers joining between games and stores that choice on the room', async () => {
		const panel = await openPanel();
		const opt = panel.querySelector('app-check[name=allowMidgameJoin]') as unknown as { value: boolean };
		expect(opt).toBeTruthy();
		opt.value = true;
		press(panel.querySelector('app-btn[name=create]')!);
		await settle();
		expect(netSource()!.currentRoom()!.room.data.allowMidgameJoin).toBe('true');
	});

	it('puts the password checkbox and its field in the same row', async () => {
		const panel = await openPanel();
		const row = panel.querySelector('app-hori[name=pw]')!;
		expect(row.querySelector('app-check[name=usePw]')).not.toBeNull();
		expect(row.querySelector('app-textfield[name=pw]')).toBeNull(); // not ticked yet

		(row.querySelector('app-check[name=usePw]') as unknown as { value: boolean }).value = true;
		await settle();
		// Still the *same* row — not a new row appended below it.
		const rowAgain = panel.querySelector('app-hori[name=pw]')!;
		expect(rowAgain.querySelector('app-textfield[name=pw]')).not.toBeNull();
	});

	it('asks for confirmation before discarding the form, and only discards on yes', async () => {
		const panel = await openPanel();
		const cancelBtn = [...panel.querySelectorAll('app-btn')].find((b) => b.textContent?.includes('Cancel'))!;

		press(cancelBtn);
		await settle();
		let dialog = confirmDialog();
		expect(dialog).not.toBeNull();

		// "No" leaves the form exactly where it was. (app-btn always renders a leading caret
		// glyph in its textContent even while visually hidden, so this matches on substring —
		// same reason mainMenu.test.ts uses `.toContain` rather than an exact comparison.)
		const noBtn = [...dialog!.querySelectorAll('app-btn')].find((b) => b.textContent?.includes('No'))!;
		press(noBtn);
		await settle();
		expect(document.querySelector('app-createroom-panel')).not.toBeNull();

		press(cancelBtn);
		await settle();
		dialog = confirmDialog();
		const yesBtn = [...dialog!.querySelectorAll('app-btn')].find((b) => b.textContent?.includes('Yes'))!;
		press(yesBtn);
		await settle();
		expect(document.querySelector('app-createroom-panel')).toBeNull();
	});
});
