// The runtime asset tree is loaded by path now, not imported — so nothing at compile time
// notices a renamed or deleted file. This is what notices.
import { describe, expect, it } from 'vitest';
import { loadAssets } from 'platform_env';

// The same names AudioBus maps its BGM/SE keys onto.
const AUDIO = [
	'audio/bgm-menu.wav',
	'audio/bgm-settings.wav',
	'audio/bgm-game.wav',
	'audio/se-move.wav',
	'audio/se-select.wav',
	'audio/se-click.wav',
	'audio/se-back.wav',
	'audio/se-hit.wav',
	'audio/se-wall.wav',
	'audio/se-score.wav',
];

describe('runtime assets', () => {
	it('lists every file AudioBus asks for, with a real size', async () => {
		const dir = await loadAssets();
		for (const path of AUDIO) {
			const entry = dir.get(path);
			expect(entry, `missing asset ${path}`).toBeDefined();
			expect(entry!.size).toBeGreaterThan(0);
		}
	});

	it('can be browsed as a folder, which is the point of listing it at all', async () => {
		const dir = await loadAssets();
		expect(dir.folders()).toContain('audio');
		expect(dir.files('audio', { includeExt: ['wav'] }).length).toBe(AUDIO.length);
		expect(dir.totalSize('audio')).toBeGreaterThan(0);
	});
});
