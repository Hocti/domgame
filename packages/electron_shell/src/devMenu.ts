// The development menu bar. A packaged game has no menu at all — the player must never see
// this — so everything here is behind `app.isPackaged`, exactly like the auto-opened DevTools
// in each shell's main.ts.
//
// Two halves make up the menu:
//   - shell commands (below): reload, DevTools, window size, fullscreen, v-sync, the userData
//     folder. Only the main process can do these, so only it can offer them.
//   - game commands: the game declares them (platform_env.setDevMenu) and they arrive over
//     `dev:set-menu`; picking one sends `dev:command` back with its id. The shell never knows
//     what they *do*, which is what keeps it game-agnostic — the same menu serves any game.
//
// The web shell has no menu bar; there the game draws the same game commands in its own F9 dev
// panel. That is why the list lives in the game rather than here.
//
// Shared by every Electron-based shell.
import { app, BrowserWindow, Menu, ipcMain, shell, type MenuItemConstructorOptions } from 'electron';
import { windowActions } from './display';
import { ASPECTS, clampToShape } from './windowShape';

/** Shape must match platform_env's DevMenuItem — the game's half of the contract. */
type DevMenuItem = { id: string; label: string; group?: string; checked?: boolean };

/**
 * Window sizes offered as one click: one per allowed shape, all the same width so the menu reads
 * as "pick a shape". Built through clampToShape rather than typed out, so they cannot drift out
 * of the rule the drag enforces — a preset the window would snap away from is a bug in a menu.
 */
const SHAPE_LABELS = ['4:3', '16:10', '16:9', '21:9'];
const WINDOW_PRESETS: [number, number][] = ASPECTS.map((a) => clampToShape(1920, 1920 / a));

let target: BrowserWindow | null = null;
let gameItems: DevMenuItem[] = [];
let wired = false;

function send(id: string): void {
	if (target && !target.isDestroyed()) target.webContents.send('dev:command', id);
}

//shell commands================================================================

function viewMenu(): MenuItemConstructorOptions {
	return {
		label: '&View',
		submenu: [
			{ label: 'Reload page', accelerator: 'CmdOrCtrl+R', click: () => target?.webContents.reload() },
			{
				label: 'Reload, ignoring cache',
				accelerator: 'CmdOrCtrl+Shift+R',
				click: () => target?.webContents.reloadIgnoringCache(),
			},
			{ role: 'toggleDevTools', accelerator: 'F12' },
			{ type: 'separator' },
			{ role: 'resetZoom' },
			{ role: 'zoomIn' },
			{ role: 'zoomOut' },
		],
	};
}

function windowMenu(): MenuItemConstructorOptions {
	const state = windowActions.state();
	const [w, h] = state?.windowSize ?? [0, 0];
	const fullscreen = state?.fullscreen ?? false;

	const sizes: MenuItemConstructorOptions[] = WINDOW_PRESETS.map(([pw, ph], i) => ({
		label: `${pw} × ${ph}  (${SHAPE_LABELS[i]})`,
		type: 'radio',
		// Radio rather than a plain item so the current size is visible; while fullscreen none
		// matches, which is the honest answer — the screen owns the size then.
		checked: !fullscreen && pw === w && ph === h,
		enabled: !fullscreen,
		click: () => windowActions.setSize(pw, ph),
	}));

	// Which screen the window sits on. Rebuilt every time the menu is (re)built, so a monitor
	// plugged in mid-session shows up as soon as the game re-declares its commands.
	const screens: MenuItemConstructorOptions[] = (state?.displays ?? []).map((d, i) => ({
		label: `${d.label || `Display ${i + 1}`} — ${d.width}×${d.height}${d.refreshRate ? ` @${d.refreshRate}Hz` : ''}`,
		type: 'radio',
		checked: d.id === state?.currentDisplayId,
		click: () => windowActions.moveTo(d.id),
	}));

	return {
		label: '&Window',
		submenu: [
			...sizes,
			{ type: 'separator' },
			{
				label: 'Fullscreen',
				accelerator: 'Alt+Enter', // also handled in display.ts, so it works with the menu hidden
				type: 'checkbox',
				checked: fullscreen,
				click: () => windowActions.toggleFullscreen(),
			},
			{ label: 'Center on screen', enabled: !fullscreen, click: () => windowActions.center() },
			{ type: 'separator' },
			{ label: 'Move to screen', enabled: screens.length > 1, submenu: screens },
			{ type: 'separator' },
			{
				// A GPU switch chromium reads at startup, so this cannot take effect now — the label
				// says so rather than leaving the developer wondering why nothing changed.
				label: `V-sync next launch${state && state.vsync !== state.vsyncPending ? '  (restart to apply)' : ''}`,
				type: 'checkbox',
				checked: state?.vsyncPending ?? true,
				click: (item) => windowActions.setVsync(item.checked),
			},
			{ type: 'separator' },
			{ role: 'minimize' },
			{ role: 'quit' },
		],
	};
}

/**
 * The game's own commands. Anything with a `group` goes into a submenu of that name, in the
 * order the groups first appear; ungrouped items sit directly under the top-level menu.
 */
function gameMenu(): MenuItemConstructorOptions | undefined {
	if (!gameItems.length) return undefined;

	const toItem = (it: DevMenuItem): MenuItemConstructorOptions => ({
		label: it.label,
		// A `checked` flag makes it a checkbox. The game owns the truth, so the click only
		// reports it — the game re-declares the list and the next rebuild shows the new state.
		...(it.checked === undefined ? {} : { type: 'checkbox' as const, checked: it.checked }),
		click: () => send(it.id),
	});

	const groups = new Map<string, MenuItemConstructorOptions[]>();
	const loose: MenuItemConstructorOptions[] = [];
	for (const it of gameItems) {
		if (!it.group) {
			loose.push(toItem(it));
			continue;
		}
		const bucket = groups.get(it.group) ?? [];
		bucket.push(toItem(it));
		groups.set(it.group, bucket);
	}

	const submenu: MenuItemConstructorOptions[] = [...loose];
	for (const [name, items] of groups) {
		if (submenu.length) submenu.push({ type: 'separator' });
		submenu.push({ label: name, submenu: items });
	}
	return { label: '&Game', submenu };
}

function appMenu(): MenuItemConstructorOptions {
	return {
		label: '&Dev',
		submenu: [
			{
				label: 'Open user data folder',
				// Where display.json (v-sync) and anything else the shell persists lives — the first
				// thing you want when a setting "won't stick".
				click: () => void shell.openPath(app.getPath('userData')),
			},
			{ type: 'separator' },
			{ label: `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}`, enabled: false },
			{ label: `Node ${process.versions.node}`, enabled: false },
		],
	};
}

//wiring========================================================================

/** Rebuild and install the menu from the current window/game state. */
function rebuild(): void {
	const template: MenuItemConstructorOptions[] = [appMenu(), viewMenu(), windowMenu()];
	const game = gameMenu();
	if (game) template.push(game);
	Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/**
 * Install the dev menu bar for `win`, or remove any menu entirely in a packaged build. Call it
 * once per window, right after creating it.
 *
 * The menu bar is *visible* here (main.ts only auto-hides it when packaged) because that is the
 * point: in dev the developer should see that these commands exist without knowing a shortcut.
 */
export function initDevMenu(win: BrowserWindow, developerMode = !app.isPackaged): void {
	if (!developerMode) {
		// A shipped game has no menu bar on any platform, and no ipc to drive one. Removing it
		// also drops electron's default accelerators (Ctrl+R, F12) that come with the default menu.
		Menu.setApplicationMenu(null);
		return;
	}

	target = win;
	rebuild();

	if (!wired) {
		wired = true;
		// The game hands over its whole list each time — including when only a checkbox changed —
		// so the menu is always rebuilt from what it was last told rather than patched.
		ipcMain.on('dev:set-menu', (_e, items: unknown) => {
			gameItems = Array.isArray(items)
				? items.filter((i): i is DevMenuItem => !!i && typeof i.id === 'string' && typeof i.label === 'string')
				: [];
			rebuild();
		});
	}

	// Window state is shown in the menu (current size, screen, fullscreen), so it has to be
	// rebuilt when that changes or the radio marks go stale. Coalesced — a drag is a burst.
	let t: NodeJS.Timeout | null = null;
	const refresh = (): void => {
		if (t) clearTimeout(t);
		t = setTimeout(() => {
			t = null;
			if (target && !target.isDestroyed()) rebuild();
		}, 250);
	};
	win.on('resize', refresh);
	win.on('move', refresh);
	win.on('enter-full-screen', refresh);
	win.on('leave-full-screen', refresh);
}
