// The room panel (`libs/domgameui-kit/roompanel`) over this game's room: who is here and how far
// away, the host's controls, voice, leaving.
//
// The two objects handed to the library are permanent and the connection underneath is not: a
// player disconnects, picks another transport and connects again several times a session. So both
// read `netSource()` at call time, and `roomPanelFrame` re-binds the subscriptions when it changes.
import {
	initRoomPanel,
	type FrameInputs,
	type RoomMember,
	type RoomPanelController,
	type RoomPort,
	type VoiceTransport,
} from 'roompanel';
import { Ch } from '@domgame-netkit/netlobby';
import { UI_MAX_TUNING_FRAMES } from '@domgame-netkit/netplay';
import { AlertPanel, UIMaster, html } from 'domgameui';
import { audio } from '../audio/AudioBus';
import { PALETTE } from '../game/palette';
import { t } from '../i18n';
import { settings } from '../store/settings';
import { nav } from '../app';
import { activeMatchSession } from './matchObserver';
import { isInMatch, matchMembers } from './roster';
import { roomTuning, tuningPatch } from './roomTuning';
import { mySeats, roomSeats, type SeatRow } from './seats';
import { canHandOverHost, currentHostingMode, disconnect, netSource } from './transport';
import type { MemberRow, NetSource, RoomRow } from './viewModel';

/** Room data: 'off' while the host keeps the room silent. */
const VOICE = 'voice';
/** Room data: a JSON list of the members the host has muted for everyone. */
const MUTED = 'muted';
/** How often an open panel asks which connections go through a TURN server. */
const PATHS_MS = 2000;

let controller: RoomPanelController | undefined;
/** The source the subscriptions below are attached to. */
let bound: NetSource | null = null;
let offs: (() => void)[] = [];
/** The members reached through a TURN server, as of the last look. */
let viaTurn: ReadonlySet<string> = new Set();
let pathsAt = 0;
let teamMatch: ReturnType<typeof activeMatchSession> = null;
let matchSeats: readonly SeatRow[] = [];

/** Freeze voice teams with the same seat roster that the match uses. */
export function setRoomVoiceSeats(seats: readonly SeatRow[]): void {
	matchSeats = seats;
	teamMatch = activeMatchSession();
	changed();
}
let onVoice: ((from: string, data: Uint8Array) => void) | undefined;
const listeners = new Set<() => void>();

function changed(): void {
	for (const cb of listeners) cb();
}

function failed(err: unknown): void {
	void AlertPanel.alert(html`${t(err instanceof Error ? err.message : String(err))}`);
}

/** The room, unless it is the one on this machine that single player and the couch run in. */
function online(): { src: NetSource; room: RoomRow; members: MemberRow[] } | null {
	const src = netSource();
	const here = src?.caps().topology === 'local' ? null : src?.currentRoom();
	return src && here ? { src, ...here } : null;
}

const isHost = (): boolean => online()?.members.some((m) => m.isSelf && m.isHost) === true;
const isPlaying = (): boolean => online()?.room.data.phase === 'starting';

function muted(): string[] {
	try {
		const v = JSON.parse(online()?.room.data[MUTED] ?? '[]') as unknown;
		return Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string') : [];
	} catch {
		return [];
	}
}

function members(): RoomMember[] {
	const here = online();
	if (!here) return [];
	const { phase } = here.room.data;
	const measured = activeMatchSession()?.pings() ?? {};
	const playing = isPlaying() ? new Set(matchMembers(here).map((m) => m.id)) : null;
	const matchActive = !!playing && !!teamMatch && teamMatch === activeMatchSession();
	const seats = matchActive ? matchSeats : roomSeats(here.members, (m) => (m.isSelf ? mySeats.peek() : undefined));
	return here.members.map((m) => {
		const ping = measured[m.id] ?? m.pingMs;
		const row: RoomMember = {
			id: m.id,
			name: m.name,
			isSelf: m.isSelf,
			isHost: m.isHost,
			pingMs: m.isSelf || ping === undefined ? undefined : Math.round(ping),
			turn: viaTurn.has(m.id),
			reconnecting: m.link === 'unstable',
		};
		if (phase === undefined) return row;
		if (isInMatch(m) && (!playing || playing.has(m.id)))
			row.players = seats
				.filter((s) => s.memberId === m.id)
				.map((s) => ({
					name: s.name,
					team: matchActive ? s.team : undefined,
					color: s.color === undefined ? undefined : PALETTE[s.color],
					ready: phase === 'charselect' ? s.ready : undefined,
				}));
		else row.status = phase === 'charselect' ? t('On the way') : t('Waiting for the next match');
		return row;
	});
}

async function readPaths(src: NetSource): Promise<void> {
	const ids = (src.currentRoom()?.members ?? []).filter((m) => !m.isSelf).map((m) => m.id);
	const turned = await Promise.all(ids.map((id) => src.viaTurn?.(id)));
	if (bound === src) viaTurn = new Set(ids.filter((_, i) => turned[i]));
}

function transferHostNote(src: NetSource | undefined): string | undefined {
	if (isPlaying()) return t('To hand the room to somebody, end the match first.');
	if (currentHostingMode() === 'play') return t('The server runs on this machine, so the room ends when you leave.');
	return src?.caps().transferHost ? undefined : t('This connection cannot hand a room over.');
}

const port: RoomPort = {
	inRoom: () => !!online(),
	selfId: () => online()?.src.self()?.id ?? null,
	isHost,
	members,
	departure: (id) => netSource()?.departure?.(id),

	powers() {
		const src = online()?.src;
		const caps = src?.caps();
		return {
			kick: !!caps?.kick,
			transferHost: !!src && canHandOverHost(src) && !isPlaying(),
			transferHostNote: transferHostNote(src),
			// A relay's `invite()` returns a room code and opens nothing; only Steam has a friend picker.
			invite: !!caps?.invite && caps.topology === 'mesh',
			tuning: !!src,
			voice: !!src,
		};
	},

	kick(id) {
		void online()?.src.kick(id).catch(failed);
	},

	async transferHost(id) {
		await online()?.src.transferHost(id);
	},

	leave() {
		const src = online()?.src;
		if (!src) return;
		audio.se('back');
		// Hosting to play: the server exists for this room, and the room list is its own.
		const stopServer = currentHostingMode() === 'play';
		void (isHost() ? src.closeRoom() : src.leaveRoom())
			.catch(() => {})
			.then(() => {
				if (!stopServer) {
					nav.toRoomList();
					return;
				}
				disconnect();
				nav.toMenu();
			});
	},

	invite() {
		void online()?.src.invite().catch(failed);
	},

	tuning() {
		const here = online();
		return here && { ...roomTuning(here.room, activeMatchSession()), max: UI_MAX_TUNING_FRAMES };
	},

	setTuning(patch) {
		const here = online();
		if (!here || !isHost()) return;
		const session = activeMatchSession();
		void here.src.setRoomData(tuningPatch(roomTuning(here.room, session), patch)).catch(failed);
		if (!session) return;
		const { inputDelay, rollbackFrames, autoDelay: delay, autoRollback: rollback } = patch;
		if (inputDelay !== undefined || rollbackFrames !== undefined) session.setTuning({ inputDelay, rollbackFrames });
		if (delay !== undefined || rollback !== undefined) session.setAutoTuning({ delay, rollback });
	},

	voiceAllowed: () => online()?.room.data[VOICE] !== 'off',

	setVoiceAllowed(on) {
		void online()
			?.src.setRoomData({ [VOICE]: on ? null : 'off' })
			.catch(failed);
	},

	hostMuted: (id) => muted().includes(id),

	setHostMuted(id, on) {
		const here = online();
		if (!here) return;
		const present = new Set(here.members.map((m) => m.id));
		const next = muted().filter((other) => other !== id && present.has(other));
		if (on) next.push(id);
		void here.src.setRoomData({ [MUTED]: next.length ? JSON.stringify(next) : null }).catch(failed);
	},

	onChange(cb) {
		listeners.add(cb);
		return () => listeners.delete(cb);
	},
};

const voice: VoiceTransport = {
	get selfId() {
		return netSource()?.self()?.id ?? '';
	},
	get maxBytes() {
		return netSource()?.link()?.maxUnreliableBytes || 1200;
	},
	send(to, data) {
		online()?.src.link()?.send(to, Ch.voice, data, false);
	},
	sendAttention(to) {
		online()?.src.link()?.send(to, Ch.voice, Uint8Array.of(0), true);
	},
	onPacket(cb) {
		onVoice = cb;
		return () => (onVoice = undefined);
	},
};

function bind(src: NetSource | null): void {
	for (const off of offs.splice(0)) off();
	bound = src;
	viaTurn = new Set();
	if (src) {
		offs = [src.on('members', changed), src.on('room', changed), src.on('closed', changed)];
		const off = src.link()?.onMessage((from, ch, data) => {
			if (ch === Ch.voice) onVoice?.(from, data);
		});
		if (off) offs.push(off);
	}
	changed();
}

/** In a panel of tabs, Tab walks those. The `info` key opens the room panel everywhere. */
function tabOpensPanel(): boolean {
	return controller?.isOpen === true || !UIMaster.instance.activeRoot?.querySelector('app-tabs');
}

/** Call once from `mountGame`, after `UIMaster.create`. */
export function initGameRoomPanel(): void {
	controller ??= initRoomPanel({
		room: port,
		voice,
		t,
		noticeVolume: () => settings.get().audio.se / 100,
		tabKey: tabOpensPanel,
	});
}

/** Once per rendered frame, with what controlwrap read. */
export function roomPanelFrame(inputs: FrameInputs): void {
	if (!controller) return;
	const src = netSource();
	if (src !== bound) bind(src);
	const match = activeMatchSession();
	if (!match && teamMatch) {
		teamMatch = null;
		matchSeats = [];
		changed();
	}
	const now = performance.now();
	if (src && controller.isOpen && now - pathsAt > PATHS_MS) {
		pathsAt = now;
		void readPaths(src);
	}
	controller.frame(inputs);
}

export function openRoomPanel(): void {
	controller?.open();
}

/** Dev shortcut (F8). */
export function toggleRoomPanel(): void {
	controller?.toggle();
}

/** Ask the player whether to leave the room, and take them out of it if they say so. */
export function askToLeaveRoom(): void {
	controller?.leave();
}

/** Tell this player something about the room, in passing. Translated. */
export function roomNotice(text: string): void {
	controller?.say(text);
}
