// The host panel's four decisions, and the two couplings between them that are easy to break.
//
// Most of this panel is the create-room form again and is covered there. What is pinned here is
// what only hosting has: the directory field appearing with its checkbox, listing implying that
// other machines can reach you, and a half-started host being torn down rather than left bound.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { UIMaster } from 'domgameui';
import { settings } from '../src/store/settings';
import type { HostGameOpts, HostServerOpts } from '../src/net/transport';
import '../src/components';

const hostGame = vi.fn<(opts: HostGameOpts) => Promise<unknown>>(async () => ({}));
const hostServer = vi.fn<(opts: HostServerOpts) => Promise<string | null>>(async () => 'ws://192.168.1.5:54123');
const stopHosting = vi.fn(async () => {});

vi.mock('../src/net/transport', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/net/transport')>();
	return {
		...actual,
		hostGame: (opts: HostGameOpts) => hostGame(opts),
		hostServer: (opts: HostServerOpts) => hostServer(opts),
		stopHosting: () => stopHosting(),
	};
});

// Starting a host hands off to nav.toWaitingRoom(), which needs the app booted — irrelevant to
// what this file tests, so it is stubbed rather than booting the whole app for one call.
vi.mock('../src/app', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/app')>();
	return { ...actual, nav: { ...actual.nav, toWaitingRoom: () => {} } };
});

await import('../src/screens/HostDetailPanel');

const settle = () => new Promise((r) => setTimeout(r, 600));

async function openPanel() {
	const panel = document.createElement('app-hostdetail-panel') as HTMLElement;
	await UIMaster.instance.showPanel(panel as never);
	await settle();
	return panel;
}

const press = (el: Element) => (el as unknown as { doPress(): boolean }).doPress();

/** Tick an `app-check`. Writing `.value` is what `DguCheckBox` turns a press into, and it fires
 *  the same `callback` — which is what makes the field beside it appear. */
async function tick(panel: HTMLElement, name: string) {
	(panel.querySelector(`app-check[name=${name}]`) as unknown as { value: boolean }).value = true;
	await settle();
}

function type(panel: HTMLElement, selector: string, value: string) {
	(panel.querySelector(selector) as unknown as { value: string }).value = value;
}

beforeAll(() => {
	UIMaster._resetForTest();
	const div = document.createElement('div');
	document.body.appendChild(div);
	UIMaster.create(div as HTMLDivElement);
});

beforeEach(() => {
	// The panel remembers the last directory it announced to, and a successful start writes it —
	// so without this, one test's saved address pre-fills the next test's field.
	settings.set({ online: { directoryUrl: '', userName: '' } });
	hostGame.mockClear();
	hostGame.mockImplementation(async () => ({}));
	hostServer.mockClear();
	stopHosting.mockClear();
});

afterEach(async () => {
	await UIMaster.instance.closeAllPanel();
});

describe('HostDetailPanel', () => {
	it('hides the password and directory fields until their checkbox is ticked', async () => {
		const panel = await openPanel();
		expect(panel.querySelector('app-textfield[name=pw]')).toBeNull();
		expect(panel.querySelector('app-textfield[name=dir]')).toBeNull();

		await tick(panel, 'usePw');
		expect(panel.querySelector('app-textfield[name=pw]')).not.toBeNull();

		await tick(panel, 'useDir');
		expect(panel.querySelector('app-textfield[name=dir]')).not.toBeNull();
	});

	it('hosts privately by default: no directory, and other machines kept out', async () => {
		const panel = await openPanel();
		press(panel.querySelector('app-btn[name=start]')!);
		await settle();

		expect(hostGame).toHaveBeenCalledTimes(1);
		const opts = hostGame.mock.calls[0]![0];
		expect(opts.directory).toBeUndefined();
		expect(opts.lan).toBe(false);
		expect(opts.room.password).toBe('');
	});

	it('listing on a directory forces the bind wide, and locks that choice while it is on', async () => {
		// The two are not independent: a room listed at an address nobody outside this machine can
		// reach advertises a connection that fails for everyone who tries it.
		const panel = await openPanel();
		await tick(panel, 'useDir');
		type(panel, 'app-textfield[name=dir]', 'rooms.example.com:9000');

		expect(panel.querySelector('app-check[name=lan]')?.hasAttribute('lock')).toBe(true);

		press(panel.querySelector('app-btn[name=start]')!);
		await settle();

		const opts = hostGame.mock.calls[0]![0];
		expect(opts.lan).toBe(true);
		expect(opts.directory).toBe('rooms.example.com:9000');
	});

	it('refuses to start with the directory ticked and no address typed', async () => {
		const panel = await openPanel();
		await tick(panel, 'useDir');
		type(panel, 'app-textfield[name=dir]', '');
		press(panel.querySelector('app-btn[name=start]')!);
		await settle();

		expect(hostGame).not.toHaveBeenCalled();
		expect(document.querySelector('app-alert')).not.toBeNull();
	});

	it('refuses to start with the password ticked and nothing typed', async () => {
		const panel = await openPanel();
		await tick(panel, 'usePw');
		press(panel.querySelector('app-btn[name=start]')!);
		await settle();

		expect(hostGame).not.toHaveBeenCalled();
		expect(document.querySelector('app-alert')).not.toBeNull();
	});

	it('passes the password through to the room, so the host’s own server can check it', async () => {
		const panel = await openPanel();
		await tick(panel, 'usePw');
		type(panel, 'app-textfield[name=pw]', 'hunter2');
		press(panel.querySelector('app-btn[name=start]')!);
		await settle();

		expect(hostGame.mock.calls[0]![0].room.password).toBe('hunter2');
	});

	it('tears the whole host down when starting fails part way', async () => {
		// The state to be afraid of: the server bound and the room open, but the *directory*
		// refused. Left alone, the panel would be saying nothing is hosted while a socket listens.
		hostGame.mockImplementation(async () => {
			throw new Error('the directory said no');
		});
		const panel = await openPanel();
		press(panel.querySelector('app-btn[name=start]')!);
		await settle();

		expect(stopHosting).toHaveBeenCalledTimes(1);
		expect(document.querySelector('app-alert')).not.toBeNull();
	});

	it('asks whether the host will play, and hosts to play by default', async () => {
		const panel = await openPanel();
		expect(panel.querySelector('app-select[name=role]')).not.toBeNull();
		press(panel.querySelector('app-btn[name=start]')!);
		await settle();
		expect(hostGame).toHaveBeenCalledTimes(1);
		expect(hostServer).not.toHaveBeenCalled();
	});

	it('server only: drops the room-only rows and starts a server without opening a room', async () => {
		const panel = await openPanel();
		(panel.querySelector('app-select[name=role]') as unknown as { value: string }).value = 'Server only';
		(panel as unknown as { requestUpdate(): void }).requestUpdate();
		await settle();
		// Whoever opens a room on the server decides these, so the host is not asked them.
		expect(panel.querySelector('app-check[name=usePw]')).toBeNull();
		expect(panel.querySelector('app-select[name=mode]')).toBeNull();
		expect(panel.querySelector('app-textfield[name=userName]')).toBeNull();

		press(panel.querySelector('app-btn[name=start]')!);
		await settle();
		expect(hostGame).not.toHaveBeenCalled();
		expect(hostServer).toHaveBeenCalledTimes(1);
		expect(hostServer.mock.calls[0]![0].lan).toBe(false);
		expect(document.querySelector('app-alert')).not.toBeNull(); // the address to give out
	});
});
