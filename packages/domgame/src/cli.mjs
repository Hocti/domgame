import { create } from './create.mjs';
import { run } from './run.mjs';
import { TARGET_IDS } from './targets.mjs';

const USAGE = `domgame create <folder> [${TARGET_IDS.map((t) => `--${t}`).join('] [')}]   start a new game
domgame dev [web|steam]      run the game in this folder
domgame build [web|steam]    production build into dist/ (web) or dist-electron/ (steam)
domgame start steam          run the built desktop version
Extra arguments after "steam" go to electron.`;

export async function main(argv) {
	const [command, ...rest] = argv;
	if (command === 'create') return create(rest);
	if (['dev', 'build', 'start'].includes(command)) return run(command, rest);
	console.log(USAGE);
	if (command && command !== 'help' && command !== '--help') process.exitCode = 1;
}
