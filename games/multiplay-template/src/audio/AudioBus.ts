// howler wrapper: per-screen BGM (with crossfade) + one-shot SEs. Template infra.
import { Howl, Howler } from 'howler';
import { settings } from '../store/settings';
import { assetUrl, assets } from 'platform_env';

export type BgmName = 'menu' | 'settings' | 'game';
export type SeName = 'move' | 'select' | 'click' | 'back' | 'hit' | 'wall' | 'score';

// The tree is this game's own `assets/audio/<name>.wav` — files served as files, not modules the
// bundler renames. So a name maps to a path by convention, and the index loaded at startup is
// what says whether the file is actually there.
const BGM: Record<BgmName, string> = {
	menu: 'audio/bgm-menu.wav',
	settings: 'audio/bgm-settings.wav',
	game: 'audio/bgm-game.wav',
};
const SE: Record<SeName, string> = {
	move: 'audio/se-move.wav',
	select: 'audio/se-select.wav',
	click: 'audio/se-click.wav',
	back: 'audio/se-back.wav',
	hit: 'audio/se-hit.wav',
	wall: 'audio/se-wall.wav',
	score: 'audio/se-score.wav',
};

// 0..100 → perceptual-ish 0..1
const vol = (v: number) => (Math.max(0, Math.min(100, v)) / 100) ** 2;

export class AudioBus {
	private bgm: Partial<Record<BgmName, Howl>> = {};
	private seSounds: Partial<Record<SeName, Howl>> = {};
	private current?: BgmName;
	private bgmVol = vol(settings.get().audio.bgm);
	private seVol = vol(settings.get().audio.se);
	private inited = false;

	/**
	 * Synchronous — and it is `startup.ts` that makes it so. The asset index is complete before
	 * `mountGame` builds anything, so there is no "sound is still loading" state to carry, no
	 * queued first BGM, and no call site that has to wonder.
	 */
	init(): void {
		if (this.inited) return;
		this.inited = true;
		this.bindWindowFocus();

		const list = assets();
		const build = <N extends string>(
			paths: Record<N, string>,
			make: (url: string) => Howl
		): Partial<Record<N, Howl>> => {
			const out: Partial<Record<N, Howl>> = {};
			for (const name of Object.keys(paths) as N[]) {
				const path = paths[name];
				// The index is the one place that knows whether the file shipped. Saying so beats a
				// silent no-sound, and beats howler's own load error, which names only a URL.
				if (!list.get(path)) {
					console.warn(`[audio] missing asset: ${path}`);
					continue;
				}
				out[name] = make(assetUrl(path));
			}
			return out;
		};

		this.bgm = build(BGM, (src) => new Howl({ src: [src], format: ['wav'], loop: true, volume: 0 }));
		this.seSounds = build(SE, (src) => new Howl({ src: [src], format: ['wav'], volume: this.seVol }));

		// per-value watches: a language or video change must not re-push the volumes
		settings.watch(
			(s) => s.audio.bgm,
			(v) => this.setBgmVolume(v)
		);
		settings.watch(
			(s) => s.audio.se,
			(v) => this.setSeVolume(v)
		);
	}

	// Silence everything while the window/tab is in the background, resume on return.
	// Suspending the shared AudioContext stops BGM *and* any SE tails at once, and BGM
	// continues from the same spot on resume (no restart) — cheaper and cleaner than
	// pausing each Howl. Guarded so a user gesture is still what first unlocks audio.
	private bindWindowFocus(): void {
		const suspend = () => {
			if (Howler.ctx && Howler.ctx.state === 'running') Howler.ctx.suspend();
		};
		const resume = () => {
			if (Howler.ctx && Howler.ctx.state === 'suspended') Howler.ctx.resume();
		};
		window.addEventListener('blur', suspend);
		window.addEventListener('focus', resume);
		document.addEventListener('visibilitychange', () => (document.hidden ? suspend() : resume()));
	}

	playBgm(name: BgmName, fadeMs = 800): void {
		if (!this.inited) this.init();
		if (this.current === name) return;
		if (this.current) this.fadeOut(this.current, fadeMs);
		this.current = name;
		const next = this.bgm[name];
		if (!next) return; // the file did not ship; init() warned about it by name
		if (!next.playing()) next.play();
		next.fade(next.volume() as number, this.bgmVol, fadeMs);
	}

	stopBgm(fadeMs = 500): void {
		if (!this.current) return;
		const name = this.current;
		this.current = undefined;
		this.fadeOut(name, fadeMs);
	}

	/**
	 * Fade a track to silence, and pause it once it is there.
	 *
	 * A track at volume 0 is still being decoded and mixed, and every screen that ever played one
	 * leaves it running — three loops for the rest of the session. Paused rather than stopped, so
	 * coming back to that screen picks the music up where it was. Not paused if it became the
	 * current track again while it was fading: that fade ends on a track that is meant to play.
	 */
	private fadeOut(name: BgmName, fadeMs: number): void {
		const howl = this.bgm[name];
		if (!howl) return;
		howl.off('fade');
		howl.once('fade', () => {
			if (this.current !== name) howl.pause();
		});
		howl.fade(howl.volume() as number, 0, fadeMs);
	}

	se(name: SeName): void {
		if (!this.inited) this.init();
		this.seSounds[name]?.play();
	}

	/**
	 * The three primitives `ExplosionAudioTracker` needs and `se()` doesn't expose: an instance id
	 * to stop or seek *this* play of a sound without touching any other overlapping one, and a
	 * seek so a sound that started mid-way (a rollback correction revealing a hit already a few
	 * frames old) can join partway through instead of always starting from silence.
	 */
	playTracked(name: SeName): number {
		if (!this.inited) this.init();
		return this.seSounds[name]?.play() ?? -1;
	}

	stopTracked(name: SeName, id: number): void {
		this.seSounds[name]?.stop(id);
	}

	seekTracked(name: SeName, id: number, seconds: number): void {
		this.seSounds[name]?.seek(seconds, id);
	}

	setBgmVolume(v: number): void {
		this.bgmVol = vol(v);
		if (this.current) this.bgm[this.current]?.volume(this.bgmVol);
	}

	setSeVolume(v: number): void {
		this.seVol = vol(v);
		for (const h of Object.values(this.seSounds)) h?.volume(this.seVol);
	}
}

export const audio = new AudioBus();
