import { expect, test, vi } from 'vitest';
import { SteamGamepads, type SteamInput } from '../src/gamepads';
import { ANALOG_ACTIONS, DIGITAL_ACTIONS } from '../src/inputLayout';

test('reads idle Steam pads, maps standard controls, and drops pads without a native layout', async () => {
	const active = new Set([10n, 12n]);
	const layouts = new Map<bigint, bigint>();
	let pressed = false;
	const input: SteamInput = {
		init: () => true,
		shutdown: vi.fn(() => true),
		setInputActionManifestFilePath: () => true,
		runFrame: vi.fn(),
		getConnectedControllers: () => [10n, 11n, 12n],
		getControllerInfo: () => ({ type: 3, typeName: 'Xbox One' }),
		getActionSetHandle: () => 20n,
		getCurrentActionSet: (handle) => layouts.get(handle) ?? 0n,
		activateActionSet: (handle, set) => {
			layouts.set(handle, set);
		},
		getDigitalActionHandle: (name) => BigInt(DIGITAL_ACTIONS.findIndex((action) => action === name) + 1),
		getAnalogActionHandle: (name) => BigInt(ANALOG_ACTIONS.findIndex((action) => action === name) + 1),
		getDigitalActionData: (handle, action) => ({ active: active.has(handle), state: pressed && action === 1n }),
		getAnalogActionData: (handle, action) => ({
			active: active.has(handle),
			x: pressed && action === 3n ? 0.75 : 0,
			y: pressed && action === 2n ? 0.5 : 0,
		}),
		triggerVibration: vi.fn(),
	};
	const pads = new SteamGamepads(input);
	vi.useFakeTimers();
	try {
		const idle = pads.read();
		expect(idle.map(({ handle }) => handle)).toEqual(['10', '12']);
		expect(idle[0].buttons).toEqual(Array(17).fill(0));
		pressed = true;
		const [playing] = pads.read();
		expect(playing.buttons[0]).toBe(1);
		expect(playing.buttons[6]).toBe(0.75);
		expect(playing.axes[3]).toBe(-0.5);

		const effect = pads.play('10', 100, 0, 1, 0);
		expect(input.triggerVibration).toHaveBeenLastCalledWith(10n, 65535, 0);
		active.delete(10n);
		expect(pads.read().map(({ handle }) => handle)).toEqual(['12']);
		expect(await effect).toBe('preempted');
		expect(input.triggerVibration).toHaveBeenLastCalledWith(10n, 0, 0);
	} finally {
		pads.close();
		vi.useRealTimers();
	}
	expect(input.shutdown).toHaveBeenCalledOnce();
});
