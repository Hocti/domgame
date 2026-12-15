// A room on the list is shared by its code: one text that lets in any number of friends, with no
// reply to carry back. A web build shares it as a link; an Electron build has no page to link to.
import { AlertPanel, html } from 'domgameui';
import { copyText, openJoinCode } from 'connectpanel';
import { readRoomCode, roomLink } from '@domgame-netkit/netsignal';
import { isElectron } from 'platform_env';
import { t } from '../i18n';
import { nav } from '../app';
import { SIGNAL_SERVER } from '../identity';
import { playerName } from '../net/playerName';
import { roomNotice } from '../net/roomPanel';
import { connect, netSource } from '../net/transport';
import { NetError, type NetSource } from '../net/viewModel';
import { settings } from '../store/settings';
import { enterRoom } from './joinRoom';
import { explainFailure, forgetLink } from './manualConnect';

/** What to send a friend, to bring them into the room this machine is in. */
export function roomInvite(): string {
	const id = netSource()?.currentRoom()?.room.id ?? '';
	return isElectron() ? id : roomLink(location.href, id);
}

export function copyInviteLabel(): string {
	return isElectron() ? t('Copy invite code') : t('Copy invite link');
}

/** Resolves true once it is on the clipboard. Shown for copying by hand where the browser refuses. */
export async function copyRoomInvite(): Promise<boolean> {
	const invite = roomInvite();
	if (await copyText(invite)) return true;
	void AlertPanel.alert(
		html`${t('Could not copy. Select the text and copy it yourself.')}
			<div class="mt-3 rounded-lg bg-black/50 px-3 py-2 font-mono text-[1rem] break-all select-text">
				${invite}
			</div>`
	).catch(() => {});
	return false;
}

/** This page was opened on a link to a listed room: reach the server that lists it, and go in. */
export async function followRoomLink(room: string): Promise<void> {
	forgetLink();
	roomNotice(t('Connecting to the room…'));
	try {
		await connect('online', {
			userName: playerName(),
			serverUrl: settings.get().online.signalUrl || SIGNAL_SERVER,
		});
	} catch (err) {
		explainFailure(err);
		return;
	}
	nav.toRoomList({ room });
}

/** Resolves true once inside. What stops it is said to the player. */
export async function enterFromLink(src: NetSource, id: string): Promise<boolean> {
	try {
		await enterRoom(src, id);
		return true;
	} catch (err) {
		explainFailure(err);
		return false;
	}
}

export function joinByCode(): void {
	openJoinCode(
		{
			fits: (text) => readRoomCode(text) !== null,
			join: async (text) => {
				const src = netSource();
				if (!src) throw new NetError('no longer online', 'cancelled');
				await enterRoom(src, readRoomCode(text)!);
			},
			cancel: () => void netSource()?.leaveRoom(),
			joined: () => nav.toWaitingRoom(),
			failed: explainFailure,
		},
		t
	);
}
