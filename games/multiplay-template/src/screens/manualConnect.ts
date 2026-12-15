// What this game says and does around a connection between two players: the details a player may set,
// the invites they pass along by hand, and why one could not be made. The panels are `connectpanel`'s.
import { AlertPanel, html } from 'domgameui';
import { openDetails, openGuestInvite, openHostInvite, openManual, type ManualPort } from 'connectpanel';
import { inviteLink, probeTurn, turnIceServer } from '@domgame-netkit/netlobby';
import { signalBaseUrl } from '@domgame-netkit/netsignal';
import { detectTarget } from 'platform_env';
import { t, t2 } from '../i18n';
import { nav } from '../app';
import { SIGNAL_SERVER } from '../identity';
import { playerName } from '../net/playerName';
import { ConnectCancelled, connectManually, disconnect, hasTurn, netSource, p2pLobby } from '../net/transport';
import { settings } from '../store/settings';

/** Untranslated, by `NetError` code. */
const FAILURES: Record<string, string> = {
	room_full: t2('That room is full.'),
	room_locked: t2('That room is in a match. Try again when it is over.'),
	room_gone: t2('That room has closed.'),
	no_answer: t2('That room’s host did not answer. They may have just left.'),
	banned: t2('You were removed from that room.'),
	bad_invite: t2('That is not a complete code. Copy the whole of it and try again.'),
	wrong_game: t2(
		'That invite is from another version of the game. Both of you need the same version: reload the page.'
	),
	invite_used: t2('That reply does not match any open invite. Send a new invite and use the reply to that one.'),
};

export function explainFailure(err: unknown): void {
	const { code = '', message = '' } = err as { code?: string; message?: string };
	// Called off by the player, or overtaken by something else they asked for.
	if (err instanceof ConnectCancelled || code === 'cancelled') return;
	if (code !== 'peer_unreachable') {
		void AlertPanel.alert(html`${t(FAILURES[code] ?? message)}`);
		return;
	}
	const ask = hasTurn()
		? t('Could not connect, even with your TURN server. Check its settings now?')
		: t('A router or firewall blocks the direct connection between you. You need a TURN server. Set one now?');
	void AlertPanel.confirm(html`${ask}`).then((yes) => {
		if (yes) openConnectionDetails();
	});
}

export function openConnectionDetails(onSaved?: () => void): void {
	openDetails(
		{
			load: () => ({
				server: settings.get().online.signalUrl || SIGNAL_SERVER,
				turn: { ...settings.get().online.turn },
			}),
			save: ({ server = '', turn }) => {
				const base = server ? signalBaseUrl(server) : SIGNAL_SERVER;
				if (!base) return t('That does not look like a server address.');
				if (turn.url && !turnIceServer(turn))
					return t('A TURN server needs an address like turn:example.com:3478, a username and a password.');
				// The game's own server is the absence of a choice, so a later change of it is followed.
				settings.set({ online: { signalUrl: base === SIGNAL_SERVER ? '' : base, turn } });
				return '';
			},
			testTurn: async (turn) => {
				const server = turnIceServer(turn);
				return server !== null && probeTurn(server);
			},
		},
		t,
		onSaved
	);
}

export function openManualConnection(port: ManualPort): void {
	openManual(port, t);
}

/** Host: an invite for one friend, by link, QR code or text. */
export function inviteFriend(): void {
	openHostInvite(
		{
			createInvite: async () => {
				const { code } = await p2pLobby()!.createInvite();
				return { code, link: detectTarget() === 'steam' ? null : inviteLink(location.href, code) };
			},
			acceptReply: (text) => p2pLobby()!.acceptReply(text),
			failed: explainFailure,
		},
		t
	);
}

/** Guest: into somebody's room by their invite. `invite`: the code this page was opened with, or '' to ask. */
export function joinByInvite(invite = ''): void {
	const forget = (): void => history.replaceState(null, '', location.pathname + location.search);
	openGuestInvite(
		{
			answer: async (text) => {
				await connectManually(playerName());
				return p2pLobby()!.answerInvite(text);
			},
			cancel: () => {
				forget();
				disconnect();
			},
			joined: () => {
				forget();
				void netSource()!.setReady(false);
				nav.toWaitingRoom();
			},
			failed: explainFailure,
		},
		t,
		invite
	);
}
