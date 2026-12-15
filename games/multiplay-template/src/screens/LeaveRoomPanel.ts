// "You are the host. What happens to the room?"
//
// **Leaving is not closing, and the transport cannot tell the two apart.** Every adapter worth
// supporting migrates a room to its oldest remaining member the moment the host's connection goes
// (`caps.hostAutoMigrate`, matching a Steam lobby) — which is exactly right for a host that crashed
// or closed its laptop, and exactly wrong for a host that pressed Leave: the people still in the
// room find themselves in one run by somebody who never asked to run it, halfway through a
// selection whose author has gone. Automatic migration is a *disconnect* rule; a deliberate exit is
// a decision, and the person making it is the only one who knows which they meant.
//
// So the three answers, and each is a different thing to want:
//
//  * **Hand it over** — the room carries on without you. Named, not anonymous: "hand it to Bob" is
//    a decision a player can make, "hand it to somebody" is not. The successor is the same member
//    the transport would have picked anyway (the longest-standing one), so nothing about the room
//    changes except that it happened on purpose.
//  * **Close it** — everybody out. They see the same "the room was closed" a kick already produces
//    (`NetSource.closeRoom`), so no screen needs a case for it.
//  * **Cancel** — the answer that has to exist, because this panel appears on a keypress that used
//    to leave immediately and a player who meant "back" must not lose the room to a reflex.
//
// A guest never sees any of this: their leaving is a fact about them and about nobody else.
import { DguPanel, register, html } from 'domgameui';
import { NO, type Input } from 'controlwrap';
import { t, t2 } from '../i18n';
import '../components';

export type LeaveChoice = 'transfer' | 'close' | 'cancel';

export class LeaveRoomPanel extends DguPanel {
	static readonly tag = 'app-leaveroom';
	/**
	 * Gone for good when it closes, not hidden and kept.
	 *
	 * `DguScreen`'s default is to suspend, which is right for a screen you come back to (Settings)
	 * and wrong for a one-question panel: everything on this one — the successor's name, how many
	 * people are here, whose callback the buttons carry — describes *this* moment, and a kept
	 * instance would answer the next Leave with the last one's answers.
	 */
	static suspendOnExit = false;

	/** The member the room would go to. Empty when there is nobody to hand it to. */
	successorName = '';
	/** How many other people are in the room — the sentence changes for one and for several. */
	others = 0;
	/** False where the transport cannot hand a room over (`caps.transferHost`). */
	canTransfer = true;
	/** This machine runs the server the room is on (`hosting mode` `play`): leaving ends the room
	 *  for everyone, whatever is chosen, and hand-over is not on offer. */
	selfHosted = false;
	onChoice: (choice: LeaveChoice) => void = () => {};

	connectedCallback() {
		this.style.cssText =
			'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);min-width:34rem;max-width:44rem;padding:2.25rem;' +
			'border-radius:1rem;background:rgba(13,15,24,.97);color:#fff;border:1px solid rgba(255,255,255,.12);' +
			'box-shadow:0 24px 80px rgba(0,0,0,.7);backdrop-filter:blur(8px)';
		super.connectedCallback();
	}

	private choose(choice: LeaveChoice): void {
		const answer = this.onChoice;
		this.onChoice = () => {}; // a panel closing on a gamepad can fire twice; the first wins
		void this.close().then(() => answer(choice));
	}

	private transfer = () => this.choose('transfer');
	private closeRoom = () => this.choose('close');
	private cancel = () => this.choose('cancel');

	/** Back is Cancel — the one answer that changes nothing, which is what a reflex should reach. */
	captureInput(ip: Input): boolean {
		if (NO(ip)) {
			this.cancel();
			return true;
		}
		return super.captureInput(ip);
	}

	render() {
		return html`<div class="flex flex-col gap-6">
			<div>
				<h2 class="mb-2 text-[1.8rem] font-black">${t('You are the host')}</h2>
				<p class="text-[1.1rem] leading-relaxed text-white/70">
					${
						this.others === 1
							? t('One other player is still in this room.')
							: t('{{n}} other players are still in this room.', { n: this.others })
					}
				</p>
			</div>
			<app-list class="flex flex-col gap-3 text-[1.3rem]">
				<app-btn
					?lock=${!this.canTransfer || !this.successorName}
					lockhelp=${
						this.selfHosted
							? t2('The server runs on this machine, so the room ends when you leave.')
							: t2('This connection cannot hand a room over.')
					}
					help=${t2('The room carries on without you.')}
					@callback=${this.transfer}
					>${t('Give the room to {{who}} and leave', { who: this.successorName })}</app-btn
				>
				<app-btn
					help=${
						this.selfHosted
							? t2('Your server stops and everyone is disconnected.')
							: t2('Everyone is returned to the room list.')
					}
					@callback=${this.closeRoom}
					>${t('Close the room for everyone')}</app-btn
				>
				<app-btn help=${t2('Stay here. Nothing changes.')} @callback=${this.cancel}>${t('Cancel')}</app-btn>
			</app-list>
		</div>`;
	}
}
register(LeaveRoomPanel);
