import { register, html, AlertPanel, type MenuItem } from 'domgameui';
import { NO, UDLR, type Input } from 'controlwrap';
import { canQuitApp, openExternal, quitApp } from 'platform_env';
import { t, t2 } from '../i18n';
import { nav, type WayIn } from '../app';
import { GAME_TITLE } from '../identity';
import { joinByInvite } from './manualConnect';
import { followRoomLink } from './roomLink';
import { AnimScreen } from './transitions';
import '../components';

export class MainMenu extends AnimScreen {
	static readonly tag = 'app-mainmenu';

	/** Where this page's link leads: followed as soon as the menu is up. */
	way: WayIn = {};

	async enterAni(): Promise<void> {
		await super.enterAni();
		const { invite, room } = this.way;
		this.way = {};
		if (!this.isConnected) return;
		if (invite) joinByInvite(invite);
		else if (room) void followRoomLink(room);
	}

	/**
	 * The lower-left menu *is* this array — app-menulist generates one button per entry and re-renders
	 * whenever it changes, so an entry can be locked or dropped later with a plain assignment
	 * (`this.menu[0].disabled = true`). Text is stored untranslated (t2) and translated by the
	 * list at render time, which is what lets a language switch be a re-render and nothing else.
	 *
	 * Built once, on construction: the two conditions below are about *this* visit to the menu
	 * (which device holds the seat, which shell we run in), and re-evaluating them on a
	 * re-render would rebuild the rows under the cursor.
	 */
	private menu: MenuItem[] = [
		{
			key: 'settings',
			label: t2('Settings'),
			help: t2('Language, video, audio and controller mapping.'),
			callback: () => nav.openSettings(),
		},
		// no callback of their own — they fall through to the list's callback below
		{ key: 'about', label: t2('About'), help: t2('What this template is.') },
		// Only a shell that can actually close the app offers this — a browser tab can't.
		...(canQuitApp() ? [{ key: 'exit', label: t2('Exit'), help: t2('Close the game.') }] : []),
	];

	/**
	 * Cancel works here (see `captureInput`) but is deliberately **not** advertised.
	 *
	 * This is the top of the menu, and "you can go back from here" is not something to draw a
	 * player's eye to on the first screen they land on — the way out of the game is Exit, which
	 * is a row they can see. The silenced entry is what stops the bar's default `Back` from
	 * appearing; hiding it needs no special case anywhere else.
	 */
	getHints() {
		return [{ action: 'cancel' as const, label: t2('Back'), show: false }];
	}

	// Cancel here is not "quit" — it re-opens the title screen, i.e. the question of which
	// device the main player holds. A player who claimed the seat by mistake takes it back.
	captureInput(ip: Input): boolean {
		if (NO(ip)) {
			nav.toTitle();
			return true;
		}
		return this.moveBetweenGroups(ip);
	}

	/**
	 * `next-*` only resolves siblings *inside* one DguParent, so it cannot cross from one
	 * container to another. Inputs that a child container declines bubble here; this root-level
	 * router then selects the destination container, whose normal cursor logic selects its first
	 * control. Keeping this at the screen level preserves each group's own list/horizontal rules.
	 */
	private moveBetweenGroups(ip: Input): boolean {
		const { x, y } = UDLR(ip);
		const from = this.cursorChild?.getAttribute('name');
		const to =
			from === 'primary' && y > 0
				? 'actions'
				: from === 'actions' && y < 0
					? 'primary'
					: from === 'actions' && x > 0
						? 'social'
						: from === 'social' && (x < 0 || y < 0)
							? x < 0
								? 'actions'
								: 'primary'
							: undefined;
		if (!to) return false;
		const group = this.getChildren(true).find((child) => child.getAttribute('name') === to);
		if (!group) return false;
		this.setCursor(group, true);
		return true;
	}

	render() {
		return html`<div class="absolute inset-0 grid place-items-center">
			<!-- self-hides outside the steam shell (or when Steam isn't running) -->
			<app-steamuser class="absolute right-6 top-6 z-10"></app-steamuser>
			<div class="flex h-full w-full max-w-6xl flex-col px-12 py-12">
				<!-- Group 1: the screen-level router sends ↓ to the lower-left list. -->
				<app-hori name="primary" class="mx-auto block w-full max-w-6xl">
					${
						/* One local entry, not two: it opens a room on this machine with one CPU in it,
						  and character select is where that roster becomes a CPU match, a couch match,
						  or both — the old [Start Game] was the same door with a rules form nailed to it. */ ''
					}
					<app-btn
						name="single"
						variant="hero"
						help=${t2('Play on this machine — take the seats you need, add or drop CPUs, then pick a venue.')}
						@callback=${() => nav.singlePlay()}
						>${t('Local game')}</app-btn
					>
					<app-btn
						name="online"
						variant="hero"
						help=${t2('Play with others over the network.')}
						@callback=${() => nav.toOnline()}
						>${t('Online')}</app-btn
					>
				</app-hori>

				<div class="mt-auto flex items-end justify-between gap-16">
					<!-- Group 2: the screen-level router sends ↑ home and → to social. -->
					<app-menulist
						name="actions"
						class="block w-80 text-[1.5rem]"
						.items=${this.menu}
						.callback=${this.onMenu}
					></app-menulist>

					<!-- Group 3: no horizontal loop; ← returns to actions and ↑ returns home. -->
					<app-hori name="social" .loopCursor=${false} class="inline-block">
						<app-btn
							name="github"
							variant="icon"
							aria-label="GitHub"
							help=${t2('Open GitHub in your browser.')}
							@callback=${() => openExternal('https://github.com/Hocti')}
							><svg viewBox="0 0 24 24" class="h-8 w-8 fill-current" aria-hidden="true">
								<path
									d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49 0-.24-.01-1.04-.01-1.89-2.78.62-3.37-1.2-3.37-1.2-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.63.07-.63 1 .07 1.53 1.05 1.53 1.05.9 1.56 2.35 1.11 2.92.85.09-.67.35-1.11.64-1.37-2.22-.26-4.56-1.14-4.56-5.05 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.31.1-2.73 0 0 .84-.28 2.75 1.05A9.3 9.3 0 0 1 12 6.42c.85 0 1.71.12 2.51.35 1.91-1.33 2.75-1.05 2.75-1.05.55 1.42.2 2.47.1 2.73.64.72 1.03 1.63 1.03 2.75 0 3.92-2.35 4.79-4.58 5.04.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.24 10.24 0 0 0 22 12.23C22 6.58 17.52 2 12 2Z"
								/></svg
						></app-btn>
						<app-btn
							name="steam"
							variant="icon"
							aria-label="Steam"
							help=${t2('Open Steam in your browser.')}
							@callback=${() => openExternal('https://store.steampowered.com/')}
							><svg viewBox="0 0 24 24" class="h-8 w-8 fill-current" aria-hidden="true">
								<path
									d="M11.98 2A10 10 0 0 0 2.02 11.2l5.36 2.22a2.82 2.82 0 0 1 1.6-.5l2.38-3.46v-.05a3.77 3.77 0 1 1 3.77 3.77h-.09l-3.4 2.43v.2a2.83 2.83 0 0 1-5.6.55l-3.83-1.59A10 10 0 1 0 11.98 2Zm-4.1 13.16 1.22.51a2.14 2.14 0 1 0 1.2-2.9l1.27.52a1.58 1.58 0 1 1-1.21 2.91l-2.48-1.04Zm7.25-2.46a2.52 2.52 0 1 0 0-5.03 2.52 2.52 0 0 0 0 5.03Zm0-.63a1.89 1.89 0 1 1 0-3.77 1.89 1.89 0 0 1 0 3.77Z"
								/></svg
						></app-btn>
					</app-hori>
				</div>

				<div class="pointer-events-none absolute inset-x-0 top-[31%] text-center">
					<h1
						class="mb-2 text-[7rem] font-black leading-none tracking-[0.15em]
						bg-gradient-to-b from-white to-white/50 bg-clip-text text-transparent
						drop-shadow-[0_0_40px_rgba(251,191,36,0.25)]"
					>
						${GAME_TITLE.toUpperCase()}
					</h1>
					<p class="text-[1.1rem] uppercase tracking-[0.4em] text-white/40">domgameui template</p>
				</div>
			</div>
		</div>`;
	}

	/** Rows that carry no callback of their own arrive here by key. */
	private onMenu = (key: string): void => {
		if (key === 'about') this.about();
		else if (key === 'exit') this.exit();
	};

	private about = () => {
		AlertPanel.alert(
			html`<b>${GAME_TITLE.toUpperCase()}</b> —
				${t('a domgameui / controlwrap template. 2–4 players, gamepad · keyboard · touch.')}`
		);
	};

	private exit = () => {
		AlertPanel.confirm(html`${t('Exit the game?')}`).then(
			(ok) => {
				if (ok) quitApp();
			},
			() => {}
		);
	};
}
register(MainMenu);
