// The F7 dev-only per-frame full-state stream — `net/stateVerify.ts`. Unlike the production hash
// pulse (`MatchSession`, once every `PULSE_MS`, only ever a number), this exists to name the
// *field* a desync happened in, at the cost of shipping the whole state every frame — which is
// exactly why it needs its own arm/disarm rather than always running. Two `StateVerify`s over a
// pair of linked in-memory `MatchLink`s, the same seam `matchSync.test.ts` uses for two real
// `PongGame`s — this file only cares about the comparison protocol, not the simulation.
import { describe, it, expect } from 'vitest';
import { StateVerify } from '../src/net/stateVerify';
import { devNet } from '../src/devMode';
import type { MatchLink } from '../src/net/viewModel';

/** Same shape as `matchSession.test.ts`'s own `room()` — synchronous delivery, so ordering bugs
 *  show up at zero latency rather than needing a real link to surface them. */
function room(ids: string[]): Record<string, MatchLink> {
	const boxes = new Map<string, ((from: string, ch: number, data: Uint8Array) => void)[]>();
	const links: Record<string, MatchLink> = {};
	for (const id of ids) {
		boxes.set(id, []);
		links[id] = {
			selfId: id,
			unreliableOk: true,
			maxUnreliableBytes: 1200,
			send: (to, ch, data) => {
				for (const t of to === 'all' ? ids.filter((x) => x !== id) : [to]) {
					for (const cb of boxes.get(t) ?? []) cb(id, ch, data.slice());
				}
			},
			onMessage: (cb) => {
				boxes.get(id)!.push(cb);
				return () => {};
			},
		};
	}
	return links;
}

describe('StateVerify (F7)', () => {
	it('does nothing until armed — no send, no devNet.verify', () => {
		const { A } = room(['A', 'B']);
		const v = new StateVerify(A!);
		let sent = 0;
		A!.send = () => sent++;
		v.report(1, { x: 1 });
		expect(sent).toBe(0);
		expect(devNet.verify).toBeNull();
	});

	it('two machines that agree on a frame report OK', () => {
		const links = room(['A', 'B']);
		const a = new StateVerify(links.A!);
		const b = new StateVerify(links.B!);
		a.toggle();
		b.toggle();

		a.report(10, { tick: 10, ball: { x: 1.234, y: 5.678 } });
		b.report(10, { tick: 10, ball: { x: 1.234, y: 5.678 } });

		expect(devNet.verify).toEqual({ kind: 'ok', frame: 10 });
	});

	it('names the exact field two machines disagree on, not just the frame', () => {
		const links = room(['A', 'B']);
		const a = new StateVerify(links.A!);
		const b = new StateVerify(links.B!);
		a.toggle();
		b.toggle();

		a.report(20, { tick: 20, ball: { x: 1.0, y: 5.0 } });
		b.report(20, { tick: 20, ball: { x: 1.001, y: 5.0 } });

		expect(devNet.verify).toEqual({
			kind: 'mismatch',
			frame: 20,
			path: '$.ball.x',
			mine: '1',
			theirs: '1.001',
		});
	});

	it('a frame outside the compare window reports "missed", not silence', () => {
		const links = room(['A', 'B']);
		const a = new StateVerify(links.A!);
		const b = new StateVerify(links.B!);
		a.toggle();
		b.toggle();

		// A reports a long run of frames without ever reaching 1 — by the time B's frame-1 packet
		// is compared, A's ring buffer has long since evicted it.
		for (let f = 1; f <= 20; f++) a.report(f, { tick: f });
		b.report(1, { tick: 1 });

		expect(devNet.verify).toEqual({ kind: 'missed', frame: 1 });
	});

	it('toggling off stops sending and clears the last result', () => {
		const links = room(['A', 'B']);
		const a = new StateVerify(links.A!);
		const b = new StateVerify(links.B!);
		a.toggle();
		b.toggle();
		a.report(1, { tick: 1 });
		b.report(1, { tick: 1 });
		expect(devNet.verify).not.toBeNull();

		b.toggle(); // off
		expect(devNet.verify).toBeNull();
		let sent = 0;
		links.A!.send = () => sent++;
		a.report(2, { tick: 2 });
		// A is still armed and still sends — it is a symmetric, per-machine switch, not a shared one.
		expect(sent).toBe(1);
	});
});
