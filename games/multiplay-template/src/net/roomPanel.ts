// This game's wiring for `libs/domgameui-kit/roompanel` — and the whole of it.
//
// It replaces `net/roomOverlay.ts`, the F8 dev overlay: raw DOM, mouse-only, and honest about
// being a debug surface. What the player gets instead is a real panel every input device can
// drive, opened with `info` (Back on a pad, CapsLock or `` ` `` on a keyboard) from anywhere
// inside a room, with voice chat on it.
//
// Everything below is adaptation and nothing is policy. `roompanel` knows what a room *is*
// (`RoomPort`) and what a datagram *is* (`VoiceTransport`); this file answers those two
// questions in terms of `NetSource` and `MatchSession`, which the library must never learn about.
//
// **The two objects handed to the library are permanent, the connection underneath is not.** A
// player disconnects, picks another transport and connects again several times a session, and
// `netSource()` is a different object each time — so both façades read it at call time, and
// `roomPanelFrame` re-binds the subscriptions when it changes. Handing the library a source
// directly would give it a panel that goes quiet after the first reconnect.

import {
	initRoomPanel,
	type RoomMember,
	type RoomPort,
	type RoomPanelController,
	type VoiceTransport,
} from 'roompanel';
import { Ch } from '@domgame-netkit/netlobby';
import { AlertPanel, html } from 'domgameui';
import { t } from '../i18n';
import { canHandOverHost, netSource } from './transport';
import { UI_MAX_TUNING_FRAMES } from '@domgame-netkit/netplay';
import { activeMatchSession } from './matchObserver';
import type { NetSource } from './viewModel';

/**
 * Room-data key for the host's global voice switch — one key, host-authoritative, replicated to
 * everyone, exactly like the match rules (`net/matchSetup.ts`).
 *
 * Absent means **on**. A room created before this feature existed, or by a build without it, is a
 * room where people can talk; making silence the default would have quietly muted every existing
 * room the first time someone updated.
 */
const VOICE_KEY = 'voice';

let controller: RoomPanelController | undefined;
/** The source the subscriptions below are currently attached to. */
let bound: NetSource | null = null;
let offs: (() => void)[] = [];
const listeners = new Set<() => void>();

function fire(): void {
	for (const cb of listeners) cb();
}

/** Report a rejected host action where the player asked for it, rather than only to the console. */
function failed(err: unknown): void {
	void AlertPanel.alert(html`${t(err instanceof Error ? err.message : String(err))}`);
}

const port: RoomPort = {
	inRoom: () => !!netSource()?.currentRoom(),

	selfId: () => netSource()?.self()?.id ?? null,

	isHost: () =>
		!!netSource()
			?.currentRoom()
			?.members.find((m) => m.isSelf)?.isHost,

	members(): RoomMember[] {
		const src = netSource();
		const room = src?.currentRoom();
		if (!src || !room) return [];
		// Two sources for one row, and they are live at different times: the lobby knows the
		// roster from the moment you join, the match session knows the ping only once a match is
		// running. Neither is a fallback for the other, so the row simply shows what exists.
		const pings = activeMatchSession()?.pings() ?? {};
		return room.members.map((m) => ({
			id: m.id,
			name: m.name,
			isSelf: m.isSelf,
			isHost: m.isHost,
			pingMs: m.isSelf ? undefined : (pings[m.id] ?? m.pingMs),
			route: m.isSelf ? undefined : src.peerLink?.(m.id),
		}));
	},

	powers() {
		const src = netSource();
		const caps = src?.caps();
		const local = caps?.topology === 'local';
		return {
			kick: !!caps?.kick,
			transferHost: !!src && canHandOverHost(src),
			// The relay's `invite()` returns a room code rather than opening anything, so only
			// offer the button where it really is a friend picker — Steam, today.
			invite: !!caps?.invite && caps.topology === 'mesh',
			tuning: !!activeMatchSession(),
			// Nobody to talk to in single player, and no link to carry it.
			voice: !local && !!caps,
		};
	},

	kick(id) {
		void netSource()?.kick(id).catch(failed);
	},

	transferHost(id) {
		void netSource()?.transferHost(id).catch(failed);
	},

	invite() {
		void netSource()?.invite().catch(failed);
	},

	tuning() {
		const s = activeMatchSession();
		if (!s) return null;
		return {
			inputDelay: s.inputDelay,
			rollbackFrames: s.rollbackFrames,
			autoDelay: s.autoDelay,
			autoRollback: s.autoRollback,
			max: UI_MAX_TUNING_FRAMES,
		};
	},

	setTuning(patch) {
		const s = activeMatchSession();
		if (!s) return;
		if (patch.inputDelay !== undefined) s.setTuning({ inputDelay: patch.inputDelay });
		if (patch.rollbackFrames !== undefined) s.setTuning({ rollbackFrames: patch.rollbackFrames });
		if (patch.autoDelay !== undefined) s.setAutoTuning({ delay: patch.autoDelay });
		if (patch.autoRollback !== undefined) s.setAutoTuning({ rollback: patch.autoRollback });
	},

	voiceAllowed: () => netSource()?.currentRoom()?.room.data[VOICE_KEY] !== 'off',

	setVoiceAllowed(on) {
		void netSource()
			?.setRoomData({ [VOICE_KEY]: on ? 'on' : 'off' })
			.catch(failed);
	},

	onChange(cb) {
		listeners.add(cb);
		return () => listeners.delete(cb);
	},
};

/**
 * Voice over the match link's unreliable lane, on its own channel.
 *
 * `link()` is null outside a room and *different* after every reconnect, so it is fetched per
 * call rather than captured. A `send` with no link is dropped silently, which is the correct
 * handling of speech nobody can receive.
 */
let onVoicePacket: ((from: string, data: Uint8Array) => void) | undefined;

const voice: VoiceTransport = {
	get selfId() {
		return netSource()?.self()?.id ?? '';
	},
	get maxBytes() {
		return netSource()?.link()?.maxUnreliableBytes ?? 1200;
	},
	send(to, data) {
		netSource()?.link()?.send(to, Ch.voice, data, false);
	},
	onPacket(cb) {
		onVoicePacket = cb;
		return () => {
			onVoicePacket = undefined;
		};
	},
};

/**
 * Attach to whatever source is live now. Called whenever `netSource()` changes identity — a
 * reconnect, a transport switch, or a disconnect (`src` null), which unsubscribes and leaves the
 * panel reading an empty room.
 */
function bind(src: NetSource | null): void {
	for (const off of offs) off();
	offs = [];
	bound = src;
	if (!src) {
		fire();
		return;
	}
	// `room` matters as much as `members` here: the host's voice switch lives in room data, and a
	// joiner learns it was turned off through exactly that event and no other.
	offs.push(src.on('members', fire), src.on('room', fire));
	const link = src.link();
	if (link) {
		offs.push(
			link.onMessage((from, ch, data) => {
				if (ch === Ch.voice) onVoicePacket?.(from, data);
			})
		);
	}
	fire();
}

/** Call once from `mountGame`, after `UIMaster.create`. */
export function initGameRoomPanel(): void {
	if (controller) return;
	controller = initRoomPanel({ room: port, voice, t });
}

/**
 * Call once per rendered frame with controlwrap's system channel.
 *
 * The re-bind check is here rather than on a transport event because `transport.ts` has no
 * "source changed" event to subscribe to, and inventing one so that this file could hear it would
 * put a hook in the connection layer for the benefit of a panel. An identity comparison once a
 * frame costs nothing and cannot be forgotten at a new call site.
 */
export function roomPanelFrame(system: { ui_pressing: readonly string[] } | undefined): void {
	if (!controller) return;
	const src = netSource();
	if (src !== bound) bind(src);
	controller.frame(system);
}

/** Dev shortcut (F8) and anything else that wants to open it without the `info` key. */
export function toggleRoomPanel(): void {
	controller?.toggle();
}
