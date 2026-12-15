// The dev commands — declared once, offered by every shell.
//
// A developer needs the same handful of things everywhere: see what the platform thinks it is,
// dump the settings, throw them away, open the input inspector. Where those are *drawn* differs
// per shell and nothing here cares:
//   - electron / steam: the menu bar of an unpackaged build (apps/shell-*/electron/devMenu.ts).
//     platform_env.setDevMenu() hands this list over; picking one comes back to runDevCommand().
//   - web: the F9 dev panel draws the same list as a clickable menu (src/debugOverlay.ts).
//
// Dev only. In a packaged/production build the shell ignores the list and the panel never
// opens, so nothing here is reachable by a player.
import { ControlWrap } from 'controlwrap';
import {
	detectTarget,
	displayState,
	isDevShell,
	isFullscreen,
	isMobileDevice,
	isTouchDevice,
	onDevCommand,
	overridePlatform,
	setDevMenu,
	setFullscreen,
	steamInfo,
	windowShape,
	type DevMenuItem,
} from 'platform_env';
import { UIMaster, PRIMARY, auditReachability, formatReachability } from 'domgameui';
import { settings } from './store/settings';
import { steamData } from './steam';
import { devNet } from './devMode';
import { toggleDebugPanel, toggleInspector, isDebugPanelOpen, isInspectorOn, setPanelCommands } from './debugOverlay';

export type DevCommand = {
	id: string;
	label: string;
	/** submenu (electron) / section heading (F9 panel) */
	group?: string;
	/** present ⇒ drawn as a checkbox; called every time the menu is rebuilt */
	checked?: () => boolean;
	run: () => void;
};

/** `console.group` a labelled blob — every "report" command lands here. */
function report(title: string, body: Record<string, unknown>): void {
	console.group(`[dev] ${title}`);
	for (const [k, v] of Object.entries(body)) console.log(`${k}:`, v);
	console.groupEnd();
}

/**
 * Rule 13 on whatever is showing: which controls can a pad never reach? Runs for every local
 * cursor (one on the single-player path). The audit presses navigation only, puts back any value
 * a press changed without letting the app hear it, and restores every cursor — so it is safe to
 * run on the settings panel. See domgameui's `auditReachability` for what it cannot see.
 */
async function auditPadReachability(): Promise<void> {
	const root = UIMaster.hasInstance ? UIMaster.instance.activeRoot : undefined;
	if (!root) {
		console.warn('[dev] no active screen to audit.');
		return;
	}
	const uim = UIMaster.instance;
	const pids =
		uim.participants.size > 1
			? uim.participants
					.local()
					.filter((p) => p.controllerIndex !== undefined)
					.map((p) => p.id)
			: [PRIMARY];
	for (const pid of pids) {
		try {
			const r = await auditReachability(root, { participant: pid });
			report(`pad reachability — <${root.tagName.toLowerCase()}> ${pid}`, {
				summary: formatReachability(r),
				unreachable: r.unreachable,
				edges: r.edges,
			});
		} catch (e) {
			console.warn('[dev] pad reachability audit failed:', e);
		}
	}
}

/** Session-scoped touch simulation. Nothing persists it — a reload is back to the real device. */
let simulatedTouch = false;

/** Re-tune the running match, or say plainly why there is nothing to tune. */
function tune(t: { inputDelay?: number; rollbackFrames?: number }): void {
	const set = devNet.setTuning;
	if (!set) {
		console.warn('[dev] nothing to tune — this machine is not hosting a running match.');
		return;
	}
	set(t);
	report('netplay tuning asked for', t);
}

const COMMANDS: DevCommand[] = [
	//panel-----------------------------------------------------------------
	// Reachable from the electron menu bar, which is the point: F9 is easy to forget, and the
	// menu is the one surface that is always visible in a dev build.
	{
		id: 'panel.toggle',
		label: 'Dev panel (F9)',
		group: 'Panel',
		checked: isDebugPanelOpen,
		run: () => void toggleDebugPanel(),
	},
	{
		id: 'panel.inspector',
		label: 'Input inspector',
		group: 'Panel',
		checked: isInspectorOn,
		run: () => void toggleInspector(),
	},

	//reports---------------------------------------------------------------
	{
		id: 'log.env',
		label: 'Environment',
		group: 'Report to console',
		run: () =>
			report('environment', {
				target: detectTarget(),
				devShell: isDevShell(),
				touch: isTouchDevice(),
				mobile: isMobileDevice(),
				simulatedTouch,
				steam: steamInfo(),
				userAgent: navigator.userAgent,
				language: navigator.language,
			}),
	},
	{
		id: 'log.display',
		label: 'Display & window',
		group: 'Report to console',
		run: () =>
			report('display', {
				state: displayState() ?? '(no display control — web/pwa)',
				windowShape: windowShape() ?? '(unconstrained)',
				devicePixelRatio: window.devicePixelRatio,
				inner: [window.innerWidth, window.innerHeight],
			}),
	},
	{
		id: 'log.input',
		label: 'Controllers',
		group: 'Report to console',
		run: () => {
			const cw = ControlWrap.getInstance();
			report('controllers', {
				mainController: cw.mainControllerIndex,
				uiInputMode: cw.uiInputMode,
				connected: cw.getIndexs().map((i) => ({ index: i, name: cw.getName(i) })),
				rawGamepads: [...navigator.getGamepads()]
					.filter(Boolean)
					.map((p) => ({ id: p!.id, mapping: p!.mapping })),
			});
		},
	},
	{
		id: 'log.settings',
		label: 'Settings',
		group: 'Report to console',
		run: () => report('settings', { key: settings.storageKey, value: settings.get() }),
	},
	{
		id: 'log.steam',
		label: 'Steam snapshot',
		group: 'Report to console',
		// The startup snapshot (ownership, DLC, achievements, cloud), already logged at boot —
		// this is for when it has scrolled away, and it is undefined off Steam.
		run: () => report('steam', { info: steamInfo(), snapshot: steamData() ?? '(not on Steam, or still loading)' }),
	},
	{
		id: 'log.reachability',
		label: 'Audit pad reachability',
		group: 'Report to console',
		run: () => void auditPadReachability(),
	},

	//netplay---------------------------------------------------------------
	// Only the host of a running match can do anything here — the numbers are replicated from it
	// (`MatchSession`'s pulse), and a change takes effect on a named frame a second out, so
	// pressing one of these mid-rally is a legitimate thing to watch happen rather than a reload.
	{
		id: 'net.delay.up',
		label: 'Input delay +1',
		group: 'Netplay (host, in a match)',
		run: () => tune({ inputDelay: (devNet.tuning?.inputDelay ?? 0) + 1 }),
	},
	{
		id: 'net.delay.down',
		label: 'Input delay −1',
		group: 'Netplay (host, in a match)',
		run: () => tune({ inputDelay: Math.max(0, (devNet.tuning?.inputDelay ?? 0) - 1) }),
	},
	{
		id: 'net.rollback.up',
		label: 'Rollback frames +1',
		group: 'Netplay (host, in a match)',
		run: () => tune({ rollbackFrames: (devNet.tuning?.rollbackFrames ?? 0) + 1 }),
	},
	{
		id: 'net.rollback.down',
		label: 'Rollback frames −1',
		group: 'Netplay (host, in a match)',
		run: () => tune({ rollbackFrames: Math.max(0, (devNet.tuning?.rollbackFrames ?? 0) - 1) }),
	},

	//simulate--------------------------------------------------------------
	{
		id: 'sim.touch',
		label: 'Simulate touch device',
		group: 'Simulate',
		checked: () => simulatedTouch,
		// Read live by isTouchDevice(), so screens opened *after* the toggle see it. Screens
		// already on-screen keep what they were built with — reopen them to see the change.
		run: () => {
			simulatedTouch = !simulatedTouch;
			overridePlatform({ touch: simulatedTouch || undefined });
		},
	},

	//window----------------------------------------------------------------
	{
		id: 'window.fullscreen',
		label: 'Fullscreen',
		group: 'Window',
		checked: isFullscreen,
		// On web this needs a user gesture; a click on the panel is one, so it works there too.
		run: () => setFullscreen(!isFullscreen()),
	},
	{ id: 'app.reload', label: 'Reload page', group: 'Window', run: () => location.reload() },

	//destructive-----------------------------------------------------------
	{
		id: 'reset.settings',
		label: 'Reset settings and reload',
		group: 'Reset',
		run: () => {
			settings.reset();
			settings.flush();
			location.reload();
		},
	},
	{
		id: 'reset.storage',
		label: 'Clear all local storage and reload',
		group: 'Reset',
		// Wider than the settings key: the on-screen pad layout, i18n choice and anything else a
		// package stored under its own key. The state a fresh install would have.
		run: () => {
			try {
				localStorage.clear();
			} catch {
				// private mode / storage disabled — the reload is still worth doing
			}
			location.reload();
		},
	},
];

/** Every dev command, in menu order. The F9 panel renders these directly. */
export function devCommands(): DevCommand[] {
	return COMMANDS;
}

/** Run one by id and republish the menu, since running it may have flipped a checkbox. */
export function runDevCommand(id: string): void {
	const cmd = COMMANDS.find((c) => c.id === id);
	if (!cmd) {
		console.warn('[dev] unknown command:', id);
		return;
	}
	cmd.run();
	publishDevMenu();
}

/** Hand the current list (with fresh `checked` values) to the shell's menu, if it has one. */
export function publishDevMenu(): void {
	const items: DevMenuItem[] = COMMANDS.map((c) => ({
		id: c.id,
		label: c.label,
		group: c.group,
		...(c.checked ? { checked: c.checked() } : {}),
	}));
	setDevMenu(items);
}

/**
 * Call once from mountGame. Gives the F9 panel the command list, publishes the same list to the
 * shell's menu bar and listens for picks from it. The shell half is a no-op where there is no
 * menu (web, packaged builds); the panel half works everywhere.
 */
export function initDevMenu(): void {
	setPanelCommands(COMMANDS, runDevCommand);
	onDevCommand(runDevCommand);
	publishDevMenu();
}
