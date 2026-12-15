// Window / screen control for the renderer. The game asks for this through platform_env
// (hasDisplayControl / displayState / setWindowSize / moveToDisplay / setFullscreen /
// setVsync); the preload hands those calls down here. Shape must match platform_env's
// DisplayState — that type is the contract between the two halves.
//
// Shared by every Electron-based shell: they may differ in what they add around the window,
// never in how the window itself behaves.
import { app, BrowserWindow, ipcMain, screen, type Display } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { WINDOW_SHAPE, centredOn, clampToShape, keepInside } from './windowShape';

type Prefs = { vsync: boolean };
const DEFAULT_PREFS: Prefs = { vsync: true };

// V-sync is a chromium *command-line switch*, read once while the process starts — it cannot
// live in the renderer's localStorage (the main process can't read that, and by the time the
// renderer exists it is far too late to matter). So this one setting is owned by the main
// process and kept in userData, and a change applies on the next launch.
function prefsPath(): string {
	return path.join(app.getPath('userData'), 'display.json');
}

function readPrefs(): Prefs {
	try {
		return { ...DEFAULT_PREFS, ...(JSON.parse(fs.readFileSync(prefsPath(), 'utf8')) as Partial<Prefs>) };
	} catch {
		return { ...DEFAULT_PREFS };
	}
}

/** v-sync in force this session (what the switches were set to at startup) */
let sessionVsync = DEFAULT_PREFS.vsync;
/** v-sync the next launch will use — equals sessionVsync until the player toggles it */
let pendingVsync = DEFAULT_PREFS.vsync;

/**
 * Apply the GPU switches. **Must be called before `app.whenReady()`** — chromium reads them
 * while starting up, so calling it later silently does nothing.
 */
export function applyGpuPrefs(): void {
	sessionVsync = pendingVsync = readPrefs().vsync;
	if (!sessionVsync) {
		app.commandLine.appendSwitch('disable-gpu-vsync');
		// Without this chromium still paces frames to the monitor; the pair is what actually
		// lets the game run above the refresh rate (the frame cap then belongs to the game).
		app.commandLine.appendSwitch('disable-frame-rate-limit');
	}
}

function writePrefs(p: Prefs): void {
	try {
		fs.mkdirSync(path.dirname(prefsPath()), { recursive: true });
		fs.writeFileSync(prefsPath(), JSON.stringify(p, null, '\t'));
	} catch {
		// A read-only userData dir costs the player the persistence, not the session.
	}
}

//state=========================================================================

function toInfo(d: Display, primaryId: number) {
	return {
		id: d.id,
		// Raw OS name, '' when the platform reports none. The fallback text belongs to the
		// game, not here: only it can translate "Display 2" into the player's language.
		label: d.label ?? '',
		width: Math.round(d.size.width),
		height: Math.round(d.size.height),
		// What a window may cover — the same area every size in this file is clamped to.
		workWidth: Math.round(d.workAreaSize.width),
		workHeight: Math.round(d.workAreaSize.height),
		// 0 on the platforms that don't report it — the game treats that as "unknown"
		refreshRate: Math.round(d.displayFrequency || 0),
		scaleFactor: d.scaleFactor,
		primary: d.id === primaryId,
	};
}

function snapshot(win: BrowserWindow) {
	const primaryId = screen.getPrimaryDisplay().id;
	const [w, h] = win.getContentSize();
	return {
		displays: screen.getAllDisplays().map((d) => toInfo(d, primaryId)),
		currentDisplayId: displayOf(win).id,
		fullscreen: win.isFullScreen(),
		windowSize: [w, h] as [number, number],
		vsync: sessionVsync,
		vsyncPending: pendingVsync,
		windowShape: WINDOW_SHAPE,
		canPlaceWindow: canPlaceWindow(),
	};
}

//window actions================================================================

/**
 * The screen the window is on right now — or, under wayland, the best guess available.
 *
 * A wayland client is never told where it is: the protocol has no "which output are you on, and
 * at what coordinates". Electron answers `getBounds()` from its own cache anyway, so the position
 * is a number that was never true (usually the origin), and `getDisplayMatching` then names
 * whichever screen happens to own that point. On a desktop with one big screen and one small one
 * that is a coin toss, and every size in this file is clamped to `workAreaSize` — so the window
 * on the 4K screen gets capped to the laptop panel, a limit the player has no way to undo.
 *
 * The largest screen is the guess that fails better. Too large is recoverable — the player drags
 * the window smaller, or the compositor fits it — while too small silently takes sizes away.
 * See {@link isWayland} for why this is not simply `!canPlaceWindow()`.
 */
function displayOf(win: BrowserWindow): Display {
	return isWayland() ? largestDisplay() : screen.getDisplayMatching(win.getBounds());
}

/** Biggest usable area, primary breaking a tie (it is where a window is most likely to open). */
function largestDisplay(): Display {
	const area = (d: Display) => d.workAreaSize.width * d.workAreaSize.height;
	let best = screen.getPrimaryDisplay();
	for (const d of screen.getAllDisplays()) if (area(d) > area(best)) best = d;
	return best;
}

/** A requested content size, made legal for the screen it will live on. */
function fitTo(d: Display, w: number, h: number): [number, number] {
	return clampToShape(w, h, d.workAreaSize);
}

function centerOn(win: BrowserWindow, d: Display): void {
	win.setBounds({ ...win.getBounds(), ...centredOn(d.workArea, win.getBounds()) });
}

/**
 * Resize, then make sure the window is still on `d`.
 *
 * The second half is not optional: `setContentSize` anchors the top-left corner, so a window
 * that was centred on a screen and then shrunk ends up hanging off it — far enough, on a
 * multi-monitor desktop, to land on the neighbouring monitor. That is what made "move to
 * screen" look broken: the window arrived, was resized to fit, and walked straight back.
 */
function resizeOn(win: BrowserWindow, d: Display, w: number, h: number): void {
	const [cw, ch] = fitTo(d, w, h);
	const [now, nowH] = win.getContentSize();
	if (cw === now && ch === nowH) return;
	win.setContentSize(cw, ch);
	win.setBounds({ ...win.getBounds(), ...keepInside(d.workArea, win.getBounds()) });
}

/**
 * Is this window drawn by a **wayland** backend (KDE/KWin, GNOME/Mutter) rather than X11?
 *
 * Two things follow from a yes, both of them the same missing piece — a wayland client owns no
 * screen coordinates:
 *
 * - it may not place itself. The protocol has no "put yourself at x,y", so `setBounds` /
 *   `setPosition` are accepted by electron, cached, and then ignored by the compositor: the
 *   window either never moves or springs back a moment later ({@link canPlaceWindow}).
 * - it does not know where it *is*, which is what {@link displayOf} has to work around.
 *
 * X11, Windows and macOS answer both questions properly, which is why the same build works there.
 */
function detectWayland(): boolean {
	if (process.platform !== 'linux') return false;
	if (!process.env.WAYLAND_DISPLAY && process.env.XDG_SESSION_TYPE !== 'wayland') return false;
	// A wayland *session* is not a wayland *window*: inside one, electron still goes through
	// XWayland — where both work normally — unless something asked for the wayland backend.
	const hint = (
		commandLineSwitch('ozone-platform') ||
		commandLineSwitch('ozone-platform-hint') ||
		process.env.ELECTRON_OZONE_PLATFORM_HINT ||
		''
	).toLowerCase();
	if (hint === 'x11') return false;
	if (hint === 'wayland' || hint === 'auto') return true;
	// Nothing asked: electron's own default is x11, so this is wayland only when there is no X
	// server left for it to fall back to.
	return !process.env.DISPLAY;
}

/** Lazy so the switches (applyGpuPrefs, the shell's own) are all in place before it is read. */
let wayland: boolean | undefined;

function isWayland(): boolean {
	if (wayland === undefined) wayland = detectWayland();
	return wayland;
}

function commandLineSwitch(name: string): string {
	try {
		return app.commandLine.getSwitchValue(name);
	} catch {
		return '';
	}
}

/**
 * Whether the window may put itself somewhere. Reported to the renderer as `canPlaceWindow`: a
 * game reads it and drops the rows that would move the window ("Screen") rather than offering a
 * choice the compositor will quietly refuse. Sizing is unaffected — a wayland window may resize
 * itself, only not place itself — so every other video row stays.
 *
 * Starts as "wayland says no" and can also be taken down at runtime by {@link warnIfNotMoved},
 * which is why it is a flag of its own and not just `!isWayland()`.
 */
let placement: boolean | undefined;

function canPlaceWindow(): boolean {
	if (placement === undefined) placement = !isWayland();
	return placement;
}

/**
 * A move that was accepted and then ignored — the backstop for anything {@link detectPlacement}
 * cannot see (a tiling WM, a compositor rule, a wayland session we read as X11). Says so once,
 * and takes `canPlaceWindow` down with it so the game's screen row disappears from then on.
 */
function warnIfNotMoved(win: BrowserWindow, to: Display): void {
	// Long enough for the compositor to have had its say, including a spring-back.
	setTimeout(() => {
		if (win.isDestroyed() || displayOf(win).id === to.id || placement === false) return;
		placement = false;
		push();
		const onWayland =
			process.platform === 'linux' &&
			!!(process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland');
		console.warn(
			`[shell] the window manager refused to move the window to "${to.label || to.id}".` +
				(onWayland
					? ' Wayland does not let an app place its own window — run the shell on X11' +
						' (ELECTRON_OZONE_PLATFORM_HINT=x11 pnpm --filter shell-steam dev) if you need' +
						' "move to screen" and window centring, or drag the window across yourself.'
					: ' Window placement is being overridden by the desktop environment.')
		);
	}, 600);
}

function moveToDisplay(win: BrowserWindow, id: number): void {
	const to = screen.getAllDisplays().find((d) => d.id === id);
	if (!to || displayOf(win).id === id) return;
	quiet();
	// A fullscreen window can't be moved to another screen; drop out, move, go back in.
	// The re-entry is deferred because macOS animates the transition and would swallow it.
	const wasFullscreen = win.isFullScreen();
	if (wasFullscreen) win.setFullScreen(false);
	// Sized for the screen it is going **to**, not the one it is leaving: a window sized for a
	// 1440p monitor arrives too big for a 1080p one, and whatever shrinks it afterwards would
	// do so around its top-left corner and slide it back off the target screen.
	const [w, h] = fitTo(to, ...(win.getContentSize() as [number, number]));
	win.setContentSize(w, h);
	centerOn(win, to);
	warnIfNotMoved(win, to);
	if (wasFullscreen) setTimeout(() => !win.isDestroyed() && win.setFullScreen(true), 250);
}

//wiring========================================================================

let target: BrowserWindow | null = null;
let wired = false;

/**
 * When the snap should stay out of the way (a timestamp). Everything this file does on purpose
 * is already inside the rules, so the snap has nothing to add — and a window in the middle of
 * moving to another screen may still report the *old* display for a frame or two, which would
 * make the snap size it for the screen it is leaving and drag it back there.
 */
let quietUntil = 0;

/** Called by every deliberate placement: the next few hundred ms are not a user drag. */
function quiet(): void {
	quietUntil = Date.now() + 500;
}

const withWin = (fn: (w: BrowserWindow) => void) => (): void => {
	if (target && !target.isDestroyed()) fn(target);
};

let pushTimer: NodeJS.Timeout | null = null;

/** Tell the renderer the state changed. Coalesced: dragging a window fires 'move' continuously. */
function push(): void {
	if (pushTimer) clearTimeout(pushTimer);
	pushTimer = setTimeout(() => {
		pushTimer = null;
		if (target && !target.isDestroyed()) target.webContents.send('display:changed', snapshot(target));
	}, 80);
}

/** Ask for v-sync on the next launch (chromium reads the switch while starting — applyGpuPrefs). */
function setVsync(on: boolean): void {
	pendingVsync = !!on;
	writePrefs({ vsync: pendingVsync });
	push(); // so the panel can show "restart to apply" the moment the two disagree
}

/**
 * The same window control the renderer gets over ipc, callable from inside the main process —
 * the dev menu (devMenu.ts) drives these. One implementation, so a menu item and the game's
 * settings panel cannot end up doing subtly different things.
 */
export const windowActions = {
	state: () => (target && !target.isDestroyed() ? snapshot(target) : undefined),
	setSize: (w: number, h: number) =>
		withWin((win) => {
			if (win.isFullScreen()) return; // the screen decides the size while fullscreen
			if (win.isMaximized()) win.unmaximize();
			quiet();
			const d = displayOf(win);
			win.setContentSize(...fitTo(d, w, h));
			centerOn(win, d);
		})(),
	setFullscreen: (on: boolean) => withWin((win) => win.setFullScreen(on))(),
	toggleFullscreen: () => withWin((win) => win.setFullScreen(!win.isFullScreen()))(),
	center: () => withWin((win) => centerOn(win, displayOf(win)))(),
	moveTo: (id: number) => withWin((win) => moveToDisplay(win, id))(),
	setVsync: (on: boolean) => setVsync(on),
};

/**
 * Register the display IPC and start pushing state to `win`. Call it right after creating the
 * window and **before** loading the page: the preload reads the first snapshot synchronously,
 * so the handlers have to exist by then.
 */
export function initDisplay(win: BrowserWindow): void {
	target = win;
	win.setMinimumSize(WINDOW_SHAPE.minWidth, WINDOW_SHAPE.minHeight);

	// Snap the shape once the drag settles. It runs off 'resize' rather than 'resized' because
	// only Windows/macOS emit the latter, and off a timer rather than per-event so the window
	// follows the mouse while the button is down. Fullscreen and maximized are the OS's sizes to
	// choose, not ours; skipping them also stops a maximize on a 4:3 monitor from being undone.
	let snapTimer: NodeJS.Timeout | null = null;
	const snap = (): void => {
		if (snapTimer) clearTimeout(snapTimer);
		snapTimer = setTimeout(() => {
			snapTimer = null;
			if (!target || target.isDestroyed()) return;
			if (target.isFullScreen() || target.isMaximized() || target.isMinimized()) return;
			if (Date.now() < quietUntil) return; // our own placement, not a drag — leave it alone
			// resizeOn does nothing when the size is already legal, which is what stops this from
			// re-triggering itself: its own setContentSize fires 'resize' and schedules us again.
			resizeOn(target, displayOf(target), ...(target.getContentSize() as [number, number]));
		}, 220);
	};

	// (listed one by one: electron's overloads don't accept a union of event names)
	win.on('move', push);
	win.on('resize', push);
	win.on('resize', snap);
	win.on('enter-full-screen', push);
	win.on('leave-full-screen', push);
	// Leaving fullscreen/maximize restores the pre-existing bounds, which may predate the rules.
	win.on('leave-full-screen', snap);
	win.on('unmaximize', snap);

	// Alt+Enter toggles fullscreen everywhere in the app. It lives here rather than in the game
	// because it must work whatever the page is doing (a modal, a paused match, a dead script),
	// and because the web build has no equivalent window to toggle.
	win.webContents.on('before-input-event', (event, input) => {
		const enter = input.key === 'Enter' || input.code === 'NumpadEnter' || input.code === 'Enter';
		if (input.type === 'keyDown' && enter && input.alt && !input.control && !input.meta) {
			event.preventDefault();
			win.setFullScreen(!win.isFullScreen());
		}
	});

	if (wired) return; // one set of listeners per process, even if the window is re-created
	wired = true;

	screen.on('display-added', push);
	screen.on('display-removed', push);
	screen.on('display-metrics-changed', push);

	// Synchronous on purpose: the preload wants the state before the page's first script runs,
	// and an async handshake would make every renderer read a "not known yet" state first.
	ipcMain.on('display:query', (e) => {
		e.returnValue = windowActions.state() ?? null;
	});
	// All four delegate to windowActions, which the dev menu drives too — see it for why.
	ipcMain.on('display:set-window-size', (_e, w: number, h: number) => windowActions.setSize(w, h));
	ipcMain.on('display:set-fullscreen', (_e, on: boolean) => windowActions.setFullscreen(!!on));
	ipcMain.on('display:move-to', (_e, id: number) => windowActions.moveTo(Number(id)));
	ipcMain.on('display:set-vsync', (_e, on: boolean) => windowActions.setVsync(!!on));
}
