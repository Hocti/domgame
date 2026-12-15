import { describe, expect, it } from 'vitest';
import { decodeInputPacket, encodeInputPacket } from '@domgame-netkit/framesync';
import { pongInputCodec } from '../src/game/inputCodec';

describe('Pong input wire compatibility', () => {
	it('keeps the pre-extraction two-byte packet layout', () => {
		const packet = encodeInputPacket({
			headFrame: 3,
			slots: [0, 2],
			frames: [
				[
					{ ax: 4, ay: -4, dash: true, brake: false },
					{ ax: -2, ay: 1, dash: false, brake: true },
				],
			],
			codec: pongInputCodec,
		});

		expect([...packet]).toEqual([0, 0, 0, 3, 1, 2, 0, 2, 8, 1, 82, 2]);
		expect(decodeInputPacket(packet, { codec: pongInputCodec, maxSlots: 4 })).toEqual({
			headFrame: 3,
			slots: [0, 2],
			frames: [
				[
					{ ax: 4, ay: -4, dash: true, brake: false },
					{ ax: -2, ay: 1, dash: false, brake: true },
				],
			],
		});
	});
});
