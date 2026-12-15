// Named mapping profiles for one controller: load, save, delete.
//
// It used to be four rows at the bottom of the remap list, where they were both the least
// used part of the panel and the widest — three selects and two buttons pushed the mapping
// rows (what the player actually came for) off the first screenful. They are one button now:
// "Profiles", under "Reset to default", opening this.
//
// **One list, four buttons.** There were two selects before — "Load profile" and "Save slot" —
// which is two answers to one question ("which profile?") and made the panel ask it twice: the
// profile you had just loaded was not the profile Save would write to unless you set both rows
// to the same thing. Worse, "Load profile" *loaded on change*, so simply reading the list applied
// whatever you scrolled past. Now the row picks the profile and the buttons say what to do with
// it, which also gives Cancel somewhere to live — before, the only ways out were Escape, a
// right-click and the ✕, i.e. nothing a player could see.
//
// A button that cannot apply to the current pick is locked rather than hidden, with a `lockhelp`
// saying why: a row of buttons that changes length as you move the cursor is a row you cannot aim
// at. Locking is not the guard, though — `lock` only stops the press, so each handler re-checks
// what it is about to do (see rule 15 in games/AGENTS.md).
//
// One controller per panel: the opener passes the mixed index it is editing and the name to
// print above the rows, because "Profile" means nothing without knowing whose profiles they are.
import { AlertPanel, register, html, UIMaster } from 'domgameui';
import { ControlWrap, NO, type Input } from 'controlwrap';
import { AnimPanel } from './transitions';
import { loadProfile, profiles, rememberProfile, saveMapping } from '../input';
import { TextPrompt } from '../components/TextPrompt';
import { t, t2 } from '../i18n';
import '../components';

/**
 * The entry that means *type a name* rather than act on an existing profile. Every other entry
 * in the list is a profile that really exists, which is what makes Load and Delete meaningful on
 * it — the old fixed "Profile A..D" slots named nothing, so deleting one asked the library to
 * remove a profile it had never been given.
 */
const NEW_PROFILE = t2('New profile…');

export class ProfilePanel extends AnimPanel {
	static readonly tag = 'app-profiles';
	static suspendOnExit = false; // rebuilt per open, so the list is never stale

	onContext = 'cancel' as const;
	contextByInfo = true;

	/** Which controller (mixed index) these profiles are loaded onto / captured from. */
	controllerIndex = 0;
	/** What that controller is called on the panel that opened this ("Keyboard 2"). */
	heading = '';

	/**
	 * The profile the row is on — `''` is the {@link NEW_PROFILE} entry. Stored as the name
	 * rather than the displayed string so the sentinel survives a language change, and as panel
	 * state rather than being read back off the row so the buttons and the row can never disagree.
	 */
	private pick = '';

	/** Open over the remap panel; the promise resolves once it is closed again. */
	static open(controllerIndex: number, heading: string): Promise<void> {
		const panel = document.createElement(ProfilePanel.tag) as ProfilePanel;
		panel.controllerIndex = controllerIndex;
		panel.heading = heading;
		void UIMaster.instance.showPanel(panel as never);
		return new Promise<void>((resolve) => panel.addEventListener('closed', () => resolve(), { once: true }));
	}

	connectedCallback() {
		this.style.cssText =
			'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(88%,44rem);' +
			'padding:1.75rem;border-radius:1rem;background:rgba(10,12,20,.98);color:#fff;border:1px solid rgba(255,255,255,.16);' +
			'box-shadow:0 24px 80px rgba(0,0,0,.75);backdrop-filter:blur(8px)';
		super.connectedCallback();
	}

	// The opener re-reads the mapping when this resolves — a loaded profile changes every row
	// behind it, and the profile name it prints beside the device.
	async close(): Promise<void> {
		await super.close();
		this.dispatchEvent(new CustomEvent('closed'));
	}

	captureInput(ip: Input): boolean {
		if (this.handleContextInput(ip)) return true;
		if (NO(ip)) {
			void this.close();
			return true;
		}
		return super.captureInput(ip);
	}

	//state========================================================
	// What the buttons may do follows from the pick, and from nothing else.

	/** True while the row is on "New profile…" — there is no profile to load or delete yet. */
	private get isNew(): boolean {
		return this.pick === '';
	}
	/** True while the row is on a profile the game ships: loadable, never written over or deleted. */
	private get isDefault(): boolean {
		return !this.isNew && profiles.isBuiltin(this.pick);
	}

	//handlers=====================================================

	private onSlot = () => {
		const value = (this.querySelector('app-select[name=prof]') as unknown as { value?: string })?.value ?? '';
		this.pick = value === t(NEW_PROFILE) ? '' : value;
		this.requestUpdate(); // which buttons are live follows the pick
	};

	private saveProfile = async () => {
		const name = this.isNew ? await this.askNewName() : this.pick;
		if (!name) return;
		// The factory layouts are the way back from a mangled mapping, so they are never written
		// over — only ever loaded. Re-checked here and not merely locked: `lock` stops a press,
		// and a press is not the only way a name gets here (askNewName takes a typed one).
		if (profiles.isBuiltin(name)) {
			void AlertPanel.alert(html`${t('"{{slot}}" is a default profile and cannot be changed.', { slot: name })}`);
			return;
		}
		profiles.captureFrom(ControlWrap.getInstance(), this.controllerIndex, name);
		rememberProfile(this.controllerIndex, name);
		this.pick = name; // a brand-new profile becomes the pick, ready to re-save or load
		this.requestUpdate();
	};

	private loadProfile = () => {
		if (this.isNew) return;
		const name = this.pick;
		if (!loadProfile(this.controllerIndex, name)) {
			// The only way here is a profile that stopped being applicable to this controller
			// while the panel was open (its device unplugged and another plugged in).
			void AlertPanel.alert(html`${t('"{{slot}}" cannot be used on this controller.', { slot: name })}`);
			return;
		}
		rememberProfile(this.controllerIndex, name);
		// A load *is* a change to the live mapping, so it is written down like any other. Without
		// this the seat would come back on whatever it had been rebound to before the load, which
		// `applySavedMappings` applies after the remembered profile — see `input.ts`.
		saveMapping(this.controllerIndex);
		this.requestUpdate();
	};

	private deleteProfile = () => {
		if (this.isNew) return;
		const slot = this.pick;
		if (profiles.isBuiltin(slot)) {
			void AlertPanel.alert(html`${t('"{{slot}}" is a default profile and cannot be deleted.', { slot })}`);
			return;
		}
		AlertPanel.confirm(html`${t('Delete profile "{{slot}}"?', { slot })}`).then(
			(ok) => {
				if (!ok) return;
				profiles.remove(slot);
				this.pick = ''; // the pick is gone; land back on "New profile…"
				this.requestUpdate();
			},
			() => {}
		);
	};

	private cancel = () => void this.close();

	/**
	 * Ask for a name for a new profile. Empty = cancelled. A comma would split the name across
	 * two entries of the select's comma-joined option list, so it is not one of the characters
	 * a name may contain.
	 */
	private async askNewName(): Promise<string> {
		const typed = await TextPrompt.ask({
			heading: t('Name for this profile'),
			placeholder: t('My layout'),
		});
		const name = (typed ?? '').replace(/,/g, ' ').trim();
		if (!name) return '';
		if (profiles.get(name) && !profiles.isBuiltin(name)) {
			const ok = await AlertPanel.confirm(
				html`${t('"{{slot}}" already exists. Replace it?', { slot: name })}`
			).catch(() => false);
			if (!ok) return '';
		}
		return name;
	}

	//render=======================================================

	render() {
		const { device, xinput } = ControlWrap.getInstance().getDeviceInfo(this.controllerIndex);
		const usable = profiles.availableFor(device, xinput);
		// Defaults first, then the player's own: "New profile…" opens the list because it is what
		// an empty library offers, and the shipped layouts are what you fall back to.
		const options = [
			t(NEW_PROFILE),
			...usable.filter((p) => p.builtin).map((p) => p.name),
			...usable.filter((p) => !p.builtin).map((p) => p.name),
		];
		const isNew = this.isNew;
		const isDefault = this.isDefault;

		return html`<dgu-mouse-close
				title=${t('Close')}
				style="position:absolute;top:.5rem;right:.7rem;z-index:10;width:2rem;height:2rem;display:flex;align-items:center;justify-content:center;border-radius:.5rem;font-size:1.2rem;line-height:1;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18)"
				>✕</dgu-mouse-close
			>
			<h2 class="mb-1 text-[1.4rem] font-black tracking-[0.12em] uppercase">${t('Profiles')}</h2>
			<div class="mb-4 opacity-70">${this.heading}</div>
			<app-list>
				<app-select
					name="prof"
					label=${t('Profile')}
					help=${t2('Which profile the buttons below act on. "New profile…" asks for a name.')}
					options=${options.join(',')}
					value=${isNew ? t(NEW_PROFILE) : this.pick}
					@callback=${this.onSlot}
				></app-select>
				<app-hori>
					<app-btn
						name="save"
						?lock=${isDefault}
						help=${
							isNew
								? t2('Store the current mapping under a new name.')
								: t2('Store the current mapping in the chosen profile.')
						}
						lockhelp=${t2('A default profile cannot be changed. Choose "New profile…" to keep this mapping.')}
						@callback=${this.saveProfile}
						>${t('Save')}</app-btn
					>
					<app-btn
						name="load"
						?lock=${isNew}
						help=${t2('Apply the chosen profile to this controller.')}
						lockhelp=${t2('Choose a profile to load first.')}
						@callback=${this.loadProfile}
						>${t('Load')}</app-btn
					>
					<app-btn
						name="delete"
						?lock=${isNew || isDefault}
						help=${t2('Delete the chosen profile.')}
						lockhelp=${
							isDefault
								? t2('A default profile cannot be deleted.')
								: t2('Choose a saved profile to delete first.')
						}
						@callback=${this.deleteProfile}
						>${t('Delete')}</app-btn
					>
					<app-btn name="cancel" help=${t2('Close this panel and change nothing.')} @callback=${this.cancel}
						>${t('Cancel')}</app-btn
					>
				</app-hori>
			</app-list>`;
	}
}
register(ProfilePanel);
