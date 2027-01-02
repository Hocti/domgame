import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const ACTION_SET = 'DomgameGamepad';
export const DIGITAL_ACTIONS = [
	'A',
	'B',
	'X',
	'Y',
	'LeftBumper',
	'RightBumper',
	null,
	null,
	'Back',
	'Start',
	'LeftClick',
	'RightClick',
	'Up',
	'Down',
	'Left',
	'Right',
	'Guide',
] as const;
export const ANALOG_ACTIONS = ['LeftStick', 'RightStick', 'LeftTrigger', 'RightTrigger'] as const;

const controllerTypes = [
	'xbox360',
	'xboxone',
	'xboxelite',
	'generic',
	'ps3',
	'ps4',
	'ps5',
	'ps5_edge',
	'switch_pro',
	'switch2_pro',
	'switch_joycon_pair',
	'neptune',
	'steamcontroller_gordon',
];

type VdfValue = string | VdfEntries;
type VdfEntries = ReadonlyArray<readonly [string, VdfValue]>;

function vdf(entries: VdfEntries, indent = ''): string {
	return entries
		.map(([key, value]) => {
			const name = indent + JSON.stringify(key);
			return typeof value === 'string'
				? `${name} ${JSON.stringify(value)}\n`
				: `${name}\n${indent}{\n${vdf(value, indent + '\t')}${indent}}\n`;
		})
		.join('');
}

const actionNames = {
	A: 'South face button',
	B: 'East face button',
	X: 'West face button',
	Y: 'North face button',
	LeftBumper: 'Left bumper',
	RightBumper: 'Right bumper',
	LeftTrigger: 'Left trigger',
	RightTrigger: 'Right trigger',
	Back: 'Back',
	Start: 'Start',
	LeftClick: 'Left stick click',
	RightClick: 'Right stick click',
	Up: 'D-pad up',
	Down: 'D-pad down',
	Left: 'D-pad left',
	Right: 'D-pad right',
	Guide: 'Guide',
	LeftStick: 'Left stick',
	RightStick: 'Right stick',
};

const actions: VdfEntries = [
	[
		ACTION_SET,
		[
			['title', '#Gamepad'],
			[
				'StickPadGyro',
				ANALOG_ACTIONS.slice(0, 2).map((name) => [
					name,
					[
						['title', '#' + name],
						['input_mode', 'joystick_move'],
					],
				]),
			],
			['AnalogTrigger', ANALOG_ACTIONS.slice(2).map((name) => [name, '#' + name])],
			['Button', DIGITAL_ACTIONS.flatMap((name) => (name ? [[name, '#' + name] as const] : []))],
		],
	],
];
const localization: VdfEntries = [['english', [['Gamepad', 'Gamepad'], ...Object.entries(actionNames)]]];

function digital(inputs: ReadonlyArray<readonly [string, keyof typeof actionNames]>): VdfEntries {
	return inputs.map(([input, action]) => [
		input,
		[
			[
				'activators',
				[
					[
						'Full_Press',
						[['bindings', [['binding', `game_action ${ACTION_SET} ${action}, ${actionNames[action]}`]]]],
					],
				],
			],
		],
	]);
}

function controllerConfig(type: string): VdfEntries {
	const steamController = type === 'steamcontroller_gordon';
	const groups = [
		{
			source: 'button_diamond',
			mode: 'four_buttons',
			inputs: digital([
				['button_a', 'A'],
				['button_b', 'B'],
				['button_x', 'X'],
				['button_y', 'Y'],
			]),
		},
		{
			source: 'switch',
			mode: 'switches',
			inputs: digital([
				['left_bumper', 'LeftBumper'],
				['right_bumper', 'RightBumper'],
				['button_menu', 'Back'],
				['button_escape', 'Start'],
			]),
		},
		{
			source: steamController ? 'left_trackpad' : 'dpad',
			mode: 'dpad',
			inputs: digital([
				['dpad_north', 'Up'],
				['dpad_south', 'Down'],
				['dpad_west', 'Left'],
				['dpad_east', 'Right'],
			]),
		},
		{ source: 'joystick', mode: 'joystick_move', action: 'LeftStick', inputs: digital([['click', 'LeftClick']]) },
		{
			source: steamController ? 'right_trackpad' : 'right_joystick',
			mode: 'joystick_move',
			action: 'RightStick',
			inputs: digital([['click', 'RightClick']]),
		},
		{ source: 'left_trigger', mode: 'trigger', action: 'LeftTrigger', inputs: [] },
		{ source: 'right_trigger', mode: 'trigger', action: 'RightTrigger', inputs: [] },
	];
	return [
		['version', '3'],
		['revision', '1'],
		['controller_type', 'controller_' + type],
		['title', 'Domgame Gamepad'],
		['description', 'Standard gamepad controls'],
		['actions', actions],
		['localization', localization],
		...groups.map(({ mode, inputs, action }, index): readonly [string, VdfValue] => [
			'group',
			[
				['id', String(index + 1)],
				['mode', mode],
				['inputs', inputs],
				...(action ? [['gameactions', [[ACTION_SET, action]]] as const] : []),
			],
		]),
		[
			'preset',
			[
				['id', '0'],
				['name', ACTION_SET],
				['group_source_bindings', groups.map(({ source }, index) => [String(index + 1), source + ' active'])],
			],
		],
	];
}

/** Write both the manifest and the default layouts where the Steam client can read them. */
export function writeSteamInputLayout(directory: string): string {
	mkdirSync(directory, { recursive: true });
	const configurations: VdfEntries = controllerTypes.map((type) => {
		const filename = type + '.vdf';
		writeFileSync(path.join(directory, filename), vdf([['controller_mappings', controllerConfig(type)]]));
		return ['controller_' + type, [['0', [['path', filename]]]]];
	});
	const manifest = path.join(directory, 'manifest.vdf');
	writeFileSync(
		manifest,
		vdf([
			[
				'Action Manifest',
				[
					['configurations', configurations],
					['actions', actions],
					['localization', localization],
				],
			],
		])
	);
	return manifest;
}
