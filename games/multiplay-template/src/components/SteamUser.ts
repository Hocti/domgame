// Owned component. Edit freely.
//
// Top-right badge showing who is signed in to Steam. Renders nothing anywhere except
// the steam shell with a live Steam client — the game learns that through `steam_api`,
// never by importing the Steam SDK or reading window.__STEAM__.
//
// Two-stage render, because the two facts arrive at different times:
//   - the **name** comes from the synchronous `steamInfo()` the shell's preload put on the
//     page, so the badge is correct on its very first paint;
//   - the **profile picture** comes with the startup snapshot (the main process fetches it
//     from the public community profile and inlines it as a data URL). It lands a moment
//     later, hence the subscription.
// Until/unless a picture arrives — private profile, offline machine, still in flight — the
// Steam logo mark stands in, so the badge never flickers empty.
import { DguElement, register, html } from 'domgameui';
import { onSteamSnapshot, steamInfo, steamSnapshot } from 'steam_api';

export class SteamUser extends DguElement {
	static readonly tag = 'app-steamuser';

	private offSnapshot?: () => void;

	connectedCallback(): void {
		super.connectedCallback();
		// Fires immediately if the snapshot is already in, so this covers both orders.
		this.offSnapshot = onSteamSnapshot(() => this.requestUpdate());
	}

	disconnectedCallback(): void {
		this.offSnapshot?.();
		this.offSnapshot = undefined;
		super.disconnectedCallback();
	}

	render() {
		const { available, playerName } = steamInfo();
		if (!available || !playerName) return html``;
		const avatar = steamSnapshot()?.player?.avatarUrl;
		// The host carries the `absolute` placement (set at the usage site) so it stays out of
		// the menu's grid flow; this inner div is just the pill.
		return html`<div
			class="flex items-center gap-2 rounded-full border border-white/10
				bg-black/40 py-1.5 pl-2 pr-4 backdrop-blur-sm"
		>
			${
				avatar
					? html`<img
							src=${avatar}
							alt=""
							class="h-6 w-6 shrink-0 rounded-full object-cover ring-1 ring-white/20"
						/>`
					: html`<svg viewBox="0 0 24 24" class="h-6 w-6 shrink-0 fill-white/70" aria-hidden="true">
							<path
								d="M11.98 2A10 10 0 0 0 2.02 11.2l5.36 2.22a2.82 2.82 0 0 1 1.6-.5l2.38-3.46v-.05a3.77 3.77 0 1 1 3.77 3.77h-.09l-3.4 2.43v.2a2.83 2.83 0 0 1-5.6.55l-3.83-1.59A10 10 0 1 0 11.98 2Zm-4.1 13.16 1.22.51a2.14 2.14 0 1 0 1.2-2.9l1.27.52a1.58 1.58 0 1 1-1.21 2.91l-2.48-1.04Zm7.25-2.46a2.52 2.52 0 1 0 0-5.03 2.52 2.52 0 0 0 0 5.03Zm0-.63a1.89 1.89 0 1 1 0-3.77 1.89 1.89 0 0 1 0 3.77Z"
							/>
						</svg>`
			}
			<span class="max-w-[14rem] truncate text-[1rem] leading-none text-white/80">${playerName}</span>
		</div>`;
	}
}
register(SteamUser);
