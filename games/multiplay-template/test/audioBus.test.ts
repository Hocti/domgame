// The music a screen leaves behind stops costing anything: a track faded to silence is paused
// when the fade ends, and one that is asked for again mid-fade is left playing.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type FakeHowl = {
	src: string;
	paused: boolean;
	level: number;
	fadeDone: (() => void)[];
	/** Finish the fade in progress, as howler does when its timer runs out. */
	endFade(): void;
};
const howls: FakeHowl[] = [];

vi.mock('howler', () => ({
	Howler: { ctx: undefined },
	Howl: class implements FakeHowl {
		src: string;
		paused = true;
		level: number;
		fadeDone: (() => void)[] = [];
		private target = 0;
		constructor(options: { src: string[]; volume: number }) {
			this.src = options.src[0]!;
			this.level = options.volume;
			howls.push(this);
		}
		playing = () => !this.paused;
		play = () => ((this.paused = false), 1);
		pause = () => void (this.paused = true);
		volume = (value?: number) => (value === undefined ? this.level : ((this.level = value), this));
		fade = (_from: number, to: number) => void (this.target = to);
		once = (_event: string, done: () => void) => void this.fadeDone.push(done);
		off = () => void (this.fadeDone = []);
		endFade(): void {
			this.level = this.target;
			for (const done of this.fadeDone.splice(0)) done();
		}
	},
}));

const { AudioBus } = await import('../src/audio/AudioBus');
const track = (name: string) => howls.find((howl) => howl.src.includes(`bgm-${name}`))!;

describe('background music between screens', () => {
	beforeEach(() => void (howls.length = 0));

	it('pauses the track it faded out, and leaves the new one playing', () => {
		const bus = new AudioBus();
		bus.playBgm('menu');
		track('menu').endFade();
		bus.playBgm('game');
		expect(track('menu').paused).toBe(false); // still audible while it fades
		track('menu').endFade();
		track('game').endFade();
		expect(track('menu').paused).toBe(true);
		expect(track('game').paused).toBe(false);
	});

	it('does not pause a track that was asked for again before its fade-out finished', () => {
		const bus = new AudioBus();
		bus.playBgm('menu');
		track('menu').endFade();
		bus.playBgm('settings');
		bus.playBgm('menu'); // straight back: the panel was closed mid-fade
		track('menu').endFade();
		track('settings').endFade();
		expect(track('menu').paused).toBe(false);
		expect(track('settings').paused).toBe(true);
	});

	it('resumes a paused track from where it was, and pauses on stop', () => {
		const bus = new AudioBus();
		bus.playBgm('menu');
		bus.playBgm('game');
		track('menu').endFade();
		bus.playBgm('menu');
		expect(track('menu').paused).toBe(false);
		bus.stopBgm();
		track('menu').endFade();
		expect(track('menu').paused).toBe(true);
	});
});
