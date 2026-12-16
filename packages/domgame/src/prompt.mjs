// A checkbox list on a terminal: arrows move, space toggles, enter accepts.
import readline from 'node:readline';

/**
 * @param {string} question
 * @param {{ id: string, label: string, hint: string }[]} choices
 * @param {string[]} preselected
 * @returns {Promise<string[]>} the chosen ids, in the order of `choices`
 */
export function multiSelect(question, choices, preselected) {
	const { stdin, stdout } = process;
	const chosen = new Set(preselected);
	let at = 0;
	let warned = false;

	const lines = () => [
		`${question}  (space: toggle, enter: accept)`,
		...choices.map(
			(c, i) => `${i === at ? '>' : ' '} [${chosen.has(c.id) ? 'x' : ' '}] ${c.label}  \x1b[2m${c.hint}\x1b[0m`
		),
		warned ? 'Choose at least one.' : '',
	];
	const draw = (first) => {
		if (!first) stdout.write(`\x1b[${choices.length + 2}A`);
		for (const line of lines()) stdout.write(`\x1b[2K${line}\n`);
	};

	return new Promise((resolve, reject) => {
		readline.emitKeypressEvents(stdin);
		stdin.setRawMode(true);
		stdin.resume();
		const done = (fn) => {
			stdin.setRawMode(false);
			stdin.pause();
			stdin.off('keypress', onKey);
			fn();
		};
		const onKey = (_, key) => {
			if (key.ctrl && key.name === 'c') return done(() => reject(new Error('Cancelled.')));
			if (key.name === 'up' || key.name === 'k') at = (at + choices.length - 1) % choices.length;
			else if (key.name === 'down' || key.name === 'j') at = (at + 1) % choices.length;
			else if (key.name === 'space') chosen.has(choices[at].id) ? chosen.delete(choices[at].id) : chosen.add(choices[at].id);
			else if (key.name === 'return' || key.name === 'enter') {
				if (chosen.size) return done(() => resolve(choices.map((c) => c.id).filter((id) => chosen.has(id))));
				warned = true;
			}
			draw(false);
		};
		stdin.on('keypress', onKey);
		draw(true);
	});
}
