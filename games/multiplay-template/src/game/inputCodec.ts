import type { FixedInputCodec } from '@domgame-netkit/framesync';
import { AXIS_MAX } from './tables';
import type { PongInput } from './types';

/** Pong's game-owned two-byte input representation inside a generic framesync packet. */
export const pongInputCodec: FixedInputCodec<PongInput> = {
	bytes: 2,
	encode(input, output, offset) {
		output[offset] = (input.ax + AXIS_MAX) | ((input.ay + AXIS_MAX) << 4);
		output[offset + 1] = (input.dash ? 1 : 0) | (input.brake ? 2 : 0);
	},
	decode(data, offset) {
		const axes = data[offset]!;
		const buttons = data[offset + 1]!;
		// Nibbles carry an offset axis (`axis + AXIS_MAX`), so 0..8 is valid for the local
		// -4..4 range; the remaining nibble values are malformed.
		if ((axes & 0xf) > AXIS_MAX * 2 || axes >> 4 > AXIS_MAX * 2 || (buttons & ~3) !== 0) return undefined;
		return {
			ax: (axes & 0xf) - AXIS_MAX,
			ay: (axes >> 4) - AXIS_MAX,
			dash: !!(buttons & 1),
			brake: !!(buttons & 2),
		};
	},
};
