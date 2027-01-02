import { ACTION_SET, ANALOG_ACTIONS, DIGITAL_ACTIONS } from './inputLayout';

export type SteamInputSnapshot = {
	handle: string;
	id: string;
	axes: number[];
	buttons: number[];
};

type ActionData = { active: boolean };
export type SteamInput = {
	init(explicitlyCallRunFrame: boolean): boolean;
	shutdown(): boolean;
	setInputActionManifestFilePath(path: string): boolean;
	runFrame(reservedValue: boolean): void;
	getConnectedControllers(): bigint[];
	getControllerInfo(handle: bigint): { type: number; typeName: string };
	getActionSetHandle(name: string): bigint;
	getDigitalActionHandle(name: string): bigint;
	getAnalogActionHandle(name: string): bigint;
	getCurrentActionSet(handle: bigint): bigint;
	activateActionSet(handle: bigint, actionSet: bigint): void;
	getDigitalActionData(handle: bigint, action: bigint): ActionData & { state: boolean };
	getAnalogActionData(handle: bigint, action: bigint): ActionData & { x: number; y: number };
	triggerVibration(handle: bigint, leftSpeed: number, rightSpeed: number): void;
};

type HapticsResult = 'complete' | 'preempted';
type Rumble = { finish(result: HapticsResult): void };

function clamp(value: number, min: number, max: number): number {
	return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : 0;
}

export class SteamGamepads {
	private readonly ids = new Map<bigint, string>();
	private readonly rumble = new Map<bigint, Rumble>();
	private handles = new Map<string, bigint>();
	private actionSet = 0n;
	private digital: bigint[] = [];
	private analog: bigint[] = [];

	constructor(private readonly input: SteamInput) {}

	read(): SteamInputSnapshot[] {
		this.input.runFrame(true);
		if (!this.actionSet) {
			const actionSet = this.input.getActionSetHandle(ACTION_SET);
			if (!actionSet) return [];
			this.digital = DIGITAL_ACTIONS.map((name) => (name ? this.input.getDigitalActionHandle(name) : 0n));
			this.analog = ANALOG_ACTIONS.map((name) => this.input.getAnalogActionHandle(name));
			if (!this.digital.some(Boolean) && !this.analog.some(Boolean)) return [];
			this.actionSet = actionSet;
		}

		const connected = new Set(this.input.getConnectedControllers().filter(Boolean));
		const handles = new Map<string, bigint>();
		const pads: SteamInputSnapshot[] = [];
		for (const handle of connected) {
			if (this.input.getCurrentActionSet(handle) !== this.actionSet) {
				this.input.activateActionSet(handle, this.actionSet);
			}
			const digital = this.digital.map((action) => action && this.input.getDigitalActionData(handle, action));
			const analog = this.analog.map((action) => action && this.input.getAnalogActionData(handle, action));
			// Legacy Steam layouts may enumerate here but expose no native gamepad actions.
			if (!digital.some((data) => data && data.active) && !analog.some((data) => data && data.active)) continue;
			const [left, right, leftTrigger, rightTrigger] = analog;
			const buttons = digital.map((data) => Number(Boolean(data && data.active && data.state)));
			buttons[6] = leftTrigger && leftTrigger.active ? clamp(leftTrigger.x, 0, 1) : 0;
			buttons[7] = rightTrigger && rightTrigger.active ? clamp(rightTrigger.x, 0, 1) : 0;
			const axes = [left, right].flatMap((stick) =>
				stick && stick.active ? [clamp(stick.x, -1, 1), -clamp(stick.y, -1, 1)] : [0, 0]
			);
			let id = this.ids.get(handle);
			if (!id) {
				const { typeName } = this.input.getControllerInfo(handle);
				id = `${typeName || 'Gamepad'} (Steam Input)`;
				this.ids.set(handle, id);
			}
			const key = String(handle);
			handles.set(key, handle);
			pads.push({ handle: key, id, axes, buttons });
		}
		for (const [key, handle] of this.handles) {
			if (!handles.has(key)) this.rumble.get(handle)?.finish('preempted');
		}
		for (const handle of this.ids.keys()) {
			if (!connected.has(handle)) this.ids.delete(handle);
		}
		this.handles = handles;
		return pads;
	}

	play(handleKey: string, duration: number, delay: number, strong: number, weak: number): Promise<HapticsResult> {
		const handle = this.handles.get(handleKey);
		if (handle === undefined) return Promise.resolve('preempted');
		this.rumble.get(handle)?.finish('preempted');
		if (duration <= 0) return Promise.resolve('complete');

		const maxDuration = 5000;
		return new Promise((resolve) => {
			let timer: ReturnType<typeof setTimeout>;
			const finish = (result: HapticsResult) => {
				clearTimeout(timer);
				this.rumble.delete(handle);
				try {
					this.input.triggerVibration(handle, 0, 0);
				} catch {
					result = 'preempted';
				}
				resolve(result);
			};
			const start = () => {
				try {
					this.input.triggerVibration(
						handle,
						Math.round(clamp(strong, 0, 1) * 65535),
						Math.round(clamp(weak, 0, 1) * 65535)
					);
					timer = setTimeout(() => finish('complete'), clamp(duration, 0, maxDuration)).unref();
				} catch {
					finish('preempted');
				}
			};
			this.rumble.set(handle, { finish });
			if (delay > 0) timer = setTimeout(start, clamp(delay, 0, maxDuration)).unref();
			else start();
		});
	}

	close(): void {
		for (const effect of this.rumble.values()) effect.finish('preempted');
		this.handles.clear();
		this.input.shutdown();
	}
}
