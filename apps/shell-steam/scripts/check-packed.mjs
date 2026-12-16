// electron-builder's `afterPack` hook. A file pattern that matches nothing is not an error to
// electron-builder, so without this a build with no game in it still ends in "success".
import { existsSync } from 'node:fs';
import path from 'node:path';

export default function checkPacked({ packager, appOutDir }) {
	const manifest = path.join(packager.getResourcesDir(appOutDir), 'app.asar.unpacked', 'dist', 'assets', 'files.txt');
	if (existsSync(manifest)) return;
	throw new Error(
		`[check-packed] ${manifest} is missing: the game's renderer was not packed, or its assets/ stayed inside ` +
			`the asar. Check \`files\` and \`asarUnpack\` in electron-builder.yml and GAME_RENDERER_DIR in scripts/dist.mjs.`
	);
}
