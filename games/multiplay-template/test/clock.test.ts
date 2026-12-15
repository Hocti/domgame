// The frame clock's one job: keep producing frames when the browser stops producing them.
//
// This is here because the property is invisible in a browser you are looking at — a window in
// front always gets `requestAnimationFrame`, so a clock that only works there passes every manual
// test and stalls every other machine in the match. The first attempt at this file's subject
// switched drivers on `visibilitychange`, which never fires for two windows side by side: both are
// `visible`, and both were stalled. So what is tested is the thing that actually has to hold —
// **rAF goes quiet, frames keep coming** — and not any particular theory of why it went quiet.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { startFrameLoop } from '../src/clock';

/** rAF and `performance.now` under test control, advancing together. */
function harness() {
	let clock = 0;
	let pending: ((now: number) => void) | null = null;
	const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => clock);
	const raf = vi.fn((cb: FrameRequestCallback) => {
		pending = cb;
		return 1;
	});
	vi.stubGlobal('requestAnimationFrame', raf);
	vi.stubGlobal('cancelAnimationFrame', vi.fn());

	return {
		/** Let real time pass without a vsync — timers fire, rAF does not. */
		idle(ms: number, step = 4) {
			for (let left = ms; left > 0; left -= step) {
				clock += Math.min(step, left);
				vi.advanceTimersByTime(Math.min(step, left));
			}
		},
		/** One vsync, `ms` after the last thing that happened. */
		vsync(ms = 16) {
			clock += ms;
			vi.advanceTimersByTime(ms);
			pending?.(clock);
		},
		restore() {
			nowSpy.mockRestore();
			vi.unstubAllGlobals();
		},
	};
}

describe('the frame clock', () => {
	let h: ReturnType<typeof harness>;

	beforeEach(() => {
		vi.useFakeTimers();
		h = harness();
	});
	afterEach(() => {
		h.restore();
		vi.useRealTimers();
	});

	it('is requestAnimationFrame while requestAnimationFrame is running, and nothing else', () => {
		const frame = vi.fn();
		const stop = startFrameLoop(frame);
		for (let i = 0; i < 10; i++) h.vsync(16);
		// Exactly ten — the watchdog timer has been firing the whole time and every one of its
		// beats was suppressed. A watchdog that double-drives is worse than no watchdog: it steps
		// the accumulator twice off one delta.
		expect(frame).toHaveBeenCalledTimes(10);
		stop();
	});

	it('keeps producing frames when requestAnimationFrame goes quiet — the whole point', () => {
		const frame = vi.fn();
		const stop = startFrameLoop(frame);
		h.vsync(16);
		expect(frame).toHaveBeenCalledTimes(1);

		// The window goes to the background, or behind another one, or its tab is switched away
		// from. Whatever the reason, no more vsyncs arrive.
		h.idle(500);
		// ~400 ms of that is past the silence threshold, and the match must have advanced through
		// it. The exact count depends on the watchdog's period; that it is *many* is the property.
		expect(frame.mock.calls.length).toBeGreaterThan(10);
		const backgroundFrames = frame.mock.calls.length;

		// …and the timestamps keep moving forwards, because a fixed-step accumulator fed a frozen
		// clock would simulate nothing however often it were called.
		const stamps = frame.mock.calls.map((c) => c[0] as number);
		expect(stamps[stamps.length - 1]!).toBeGreaterThan(stamps[0]!);

		// Back in front: rAF resumes and the watchdog stands down again. The handover itself may
		// cost one extra frame — the watchdog is still owed one when the first vsync lands — so
		// what is asserted is the steady state after it, which is the part that would be a bug.
		for (let i = 0; i < 3; i++) h.vsync(16);
		const settled = frame.mock.calls.length;
		expect(settled).toBeLessThanOrEqual(backgroundFrames + 4);
		for (let i = 0; i < 10; i++) h.vsync(16);
		expect(frame).toHaveBeenCalledTimes(settled + 10);
		stop();
	});

	it('stops completely when it is stopped — no timer outlives the loop', () => {
		const frame = vi.fn();
		startFrameLoop(frame)();
		h.idle(1000);
		expect(frame).not.toHaveBeenCalled();
	});
});
