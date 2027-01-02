/// <reference types="vite/client" />
import { setExternalGamepads } from 'gamepad_standardizer';
import type { SteamInputSnapshot } from 'steam_api/node';

type SteamGamepadBridge = {
	read(): Promise<SteamInputSnapshot[]>;
	rumble(
		handle: string,
		duration: number,
		delay: number,
		strong: number,
		weak: number
	): Promise<GamepadHapticsResult>;
};

/** Feed Steam's standard-mapped snapshots to the same API every game already reads. */
export function startSteamGamepadPolling(): void {
	const { __STEAM_GAMEPADS__: bridge } = window as Window & { __STEAM_GAMEPADS__?: SteamGamepadBridge };
	if (!bridge) return;
	let stopped = false;
	let timer: ReturnType<typeof setTimeout>;
	const stop = () => {
		stopped = true;
		clearTimeout(timer);
		setExternalGamepads([]);
	};
	window.addEventListener('pagehide', stop, { once: true });
	if (import.meta.hot)
		import.meta.hot.dispose(() => {
			window.removeEventListener('pagehide', stop);
			stop();
		});

	async function poll(source: SteamGamepadBridge): Promise<void> {
		const pads = await source.read().catch(() => []);
		if (stopped) return;
		setExternalGamepads(
			pads.map(({ handle, id, axes, buttons }) => ({
				key: handle,
				id,
				axes,
				buttons: buttons.map((value, index) => ({
					value,
					pressed: value >= (index === 6 || index === 7 ? 0.5 : 1),
					touched: value > 0,
				})),
				vibrationActuator: {
					playEffect: (type, params = {}) =>
						type === 'dual-rumble'
							? source
									.rumble(
										handle,
										params.duration ?? 0,
										params.startDelay ?? 0,
										params.strongMagnitude ?? 0,
										params.weakMagnitude ?? 0
									)
									.catch(() => 'preempted')
							: Promise.resolve('preempted'),
					reset: () => source.rumble(handle, 0, 0, 0, 0).catch(() => 'preempted'),
				},
			}))
		);
		// One request in flight at a time. An idle backend polls slowly until a controller appears.
		timer = setTimeout(() => void poll(source), pads.length ? 8 : 100);
	}
	void poll(bridge);
}
