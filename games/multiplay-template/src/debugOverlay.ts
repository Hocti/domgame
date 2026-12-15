// The dev panel: a menu of dev commands, under it the netplay readout, then the input inspector.
//
// Toggle with F9 (capture-phase listener, so it fires before KeyboardMaster) or from the
// console: `__pongDebug()` (`DEBUG_CONSOLE_GLOBAL`, from `src/identity.ts`). Closed until
// toggled; nothing renders and nothing is computed.
//
// This is the web shell's whole dev surface — electron/steam draw the same commands in their
// menu bar instead (apps/shell-*/electron/devMenu.ts), and the panel is available there too.
// The commands themselves live in src/devMenu.ts and are handed over by setPanelCommands(); this
// file only knows how to draw them, so the two surfaces cannot drift.
//
// The panel chrome (menu, state box, controlwrap/clock inspector) is generic and lives in
// domgameui's `createDevPanel` — this file only supplies what is this game's own: the netplay
// readout below, and the state box's F3/F4 backing store (devMode.ts's `devState`).
//
// The inspector's netplay half is TEMPORARY as a *pairing*: it shows what controlwrap produces
// each frame next to the raw Gamepad API values it produced it from — the pair you need to tell
// "the pad isn't sending it" apart from "controlwrap dropped it". Delete it when the input bugs
// are closed (the generic inspector itself is not going anywhere).
import { createDevPanel, type PanelCommand } from 'domgameui';
import { devNet, devState, type DevPacket } from './devMode';
import { clockStats } from './clock';
import { DEBUG_CONSOLE_GLOBAL } from './identity';

export type { PanelCommand };

//netplay=======================================================================
//
// What the match is doing on the wire, read out of `devMode.ts`'s probe — the last packet this
// machine sent and the last one it received, side by side, plus the tuning and the heartbeats
// everyone is being held to (`MatchSession`'s pulse).
//
// The pair is the point. "My paddle moves and theirs does not" has two completely different
// causes — nothing going out, or nothing coming in — and they are indistinguishable on screen
// while being one glance apart here.

const esc = (s: unknown) => String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!);
const ago = (at: number): string => `${((performance.now() - at) / 1000).toFixed(1)}s ago`;

function packetRow(label: string, p: DevPacket | null): string {
	if (!p) return `<tr><td>${label}</td><td colspan="3" class="dim">—</td></tr>`;
	return `<tr>
		<td><b>${label}</b></td>
		<td>f=${p.frame} <span class="dim">×${p.frames}</span></td>
		<td class="dim">${esc(p.from)} · ${p.bytes}B · ${ago(p.at)}</td>
		<td class="hit">${esc(p.inputs.join('  '))}</td>
	</tr>`;
}

function netSection(): string {
	const n = devNet;
	const idle = !n.tuning && !n.sent && !n.recv && n.frame < 0;
	if (idle) return '<div class="hd">netplay</div><div class="dim">no match running</div>';
	const tune = n.tuning
		? `delay <b>${n.tuning.inputDelay}</b> · rollback <b>${n.tuning.rollbackFrames}</b>
			 · from frame <b>${n.tuning.effectiveAt}</b> <span class="dim">(pulse #${n.tuning.seq})</span>`
		: '<span class="dim">— (local match, or no pulse yet)</span>';
	const beats = Object.entries(n.beats);
	const peers = beats.length
		? beats.map(([id, at]) => `${esc(id)} <span class="dim">${ago(at)}</span>`).join(' · ')
		: '<span class="dim">—</span>';
	// The one line that answers "are we still playing the same match" — see `MatchSession.checkHash`.
	const hash = n.hash
		? n.hash.mine === n.hash.theirs
			? `<span class="ok">in sync</span> <span class="dim">@${n.hash.frame} · ${n.hash.mine}</span>`
			: `<span class="bad">DESYNC @${n.hash.frame}</span> <span class="dim">mine ${n.hash.mine} · host ${n.hash.theirs}</span>`
		: '<span class="dim">— (host, or no pulse yet)</span>';
	// F7's per-frame full-state stream — off by default even here, see `net/stateVerify.ts`. Named
	// separately from `hash` above: that one is the production pulse (every PULSE_MS, host-named
	// frame), this is the dev-only, every-frame, whole-state one — different cadence, different job.
	const verify = !n.verifyArmed
		? '<span class="dim">off (F7 to arm)</span>'
		: !n.verify
			? '<span class="dim">armed, no data yet</span>'
			: n.verify.kind === 'ok'
				? `<span class="ok">OK</span> <span class="dim">@${n.verify.frame}</span>`
				: n.verify.kind === 'missed'
					? `<span class="dim">— @${n.verify.frame} (outside the compare window)</span>`
					: `<span class="bad">MISMATCH @${n.verify.frame}</span> <span class="dim">${esc(n.verify.path)}: mine ${esc(n.verify.mine)} · theirs ${esc(n.verify.theirs)}</span>`;
	return `<div class="hd">netplay</div>
		<div>state: ${hash}</div>
		<div>verify: ${verify}</div>
		<div>frame <b>${n.frame}</b>${n.waiting ? ' <span class="bad">waiting for input</span>' : ''}
			${n.step.on ? `<span class="hit">· step mode (${n.step.credit} owed)</span>` : ''}</div>
		<div>tuning: ${tune}</div>
		<div>alive: ${peers}${n.lost.length ? ` · <span class="bad">lost: ${esc(n.lost.join(', '))}</span>` : ''}</div>
		<table>
			<tr><th>packet</th><th>frame</th><th>who</th><th>head inputs</th></tr>
			${packetRow('sent', n.sent)}
			${packetRow('recv', n.recv)}
		</table>`;
}

const panel = createDevPanel({
	id: 'app-debug-overlay',
	toggleKey: 'F9',
	consoleGlobal: DEBUG_CONSOLE_GLOBAL,
	stateBox: devState,
	stateBoxLabel: 'state box — F3 saves this frame · F4 loads what is below',
	renderExtra: netSection,
	clockStats,
	inspectorFooter: () =>
		'<div class="dim note">PAUSE needs <b>escape</b> in the <b>system</b> row (pad: start).' +
		'\n\t\t\tMenu up/down needs <b>up</b>/<b>down</b> there too.</div>',
});

export const setPanelCommands = panel.setPanelCommands;
export const debugOverlayFrame = panel.debugOverlayFrame;
export const isDebugPanelOpen = panel.isDebugPanelOpen;
export const toggleDebugPanel = panel.toggleDebugPanel;
export const isInspectorOn = panel.isInspectorOn;
export const toggleInspector = panel.toggleInspector;
export const initDebugOverlay = panel.initDebugOverlay;
