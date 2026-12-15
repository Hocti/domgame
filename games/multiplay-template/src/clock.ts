// The one frame clock — and the reason it is not just `requestAnimationFrame`.
//
// **A browser stops calling `requestAnimationFrame` for a window nobody is looking at**, and it
// decides that for more reasons than "the tab is hidden": a background tab gets none at all, and
// an unfocused or occluded window gets none or nearly none depending on the platform, the
// compositor and the browser version. For a single-player game every one of those is correct —
// nobody is watching, nothing needs to move. For a networked match each of them is a deadlock: a
// peer that never runs never samples its controller, never sends its input, and every other
// machine sits in lockstep waiting for a frame that will only be produced when a human happens to
// click that window. The symptom is exactly what it sounds like — the match advances one frame per
// click, in whichever direction the mouse last went.
//
// **So this does not try to predict when rAF will stop. It watches whether rAF is actually
// delivering, and takes over when it is not.** That was the first fix's mistake: it switched on
// `visibilitychange`, which never fires for two windows side by side — both are `visible`, and
// both were stalled anyway. A watchdog needs no theory of which of the browser's several
// throttling rules is in play today, and it will keep working when the next one is added.
//
// The two sources:
//
//   * **`requestAnimationFrame`, always armed.** It is vsync-aligned and it is the only one that
//     should ever drive drawing, so whenever it runs it is the clock.
//   * **A timer *inside a `Worker`*, also always running.** A main-thread `setInterval` is
//     throttled to about 1 Hz in a background tab (and to once a minute after five minutes of it),
//     which is not a slower game but a stopped one. A dedicated worker's timer is not on that
//     budget. Its beats are **ignored while rAF is alive** and drive the frame while it is not.
//
// **What a backgrounded window cannot do is read a controller.** `navigator.getGamepads()` reports
// nothing to an unfocused document and key events go to whoever has focus, so a peer in the
// background sends *idle* input — which is correct (nobody is playing it) and is the whole
// difference between "that player is standing still" and "everybody is frozen". Drawing is skipped
// when the page is genuinely not being composited; see `hiddenNow`.

/** 60 Hz, the simulation's own rate — the watchdog has no vsync to align to. */
const TICK_MS = 1000 / 60;

/**
 * How long rAF may be silent before the watchdog decides it is not coming. **tuning**
 *
 * Generously past any real display cadence (100 ms is 10 Hz) so an ordinary long frame — a GC
 * pause, a shader compile — is never mistaken for a stalled window. The cost of the margin is six
 * frames of latency at the moment a window goes to the background, once.
 */
const RAF_SILENT_MS = 100;

/**
 * How often the main thread checks the same thing, for the case where there is no worker at all
 * (a CSP that forbids `blob:`, an environment without `Worker`). Throttled to ~1 Hz in a
 * background tab, which is a crawl — but a crawling match still sends, and a stopped one hangs
 * everybody. Slow on purpose: the worker is the real answer and this must not cost anything.
 */
const SAFETY_MS = 250;

/**
 * The worker is a four-line timer and nothing else, built from a blob so it needs no separate
 * entry in the bundle. `postMessage` from a worker wakes the main thread's event loop whether or
 * not the page is visible, focused or composited.
 */
const WORKER_SRC = `let id=setInterval(()=>postMessage(0),${TICK_MS});onmessage=()=>{clearInterval(id)}`;

let hidden = false;

if (typeof document !== 'undefined') {
	const read = () => {
		hidden = document.visibilityState === 'hidden';
	};
	document.addEventListener('visibilitychange', read);
	read();
}

/**
 * True while the page is not being composited — the frame is still simulated, but drawing it is
 * wasted work.
 *
 * Deliberately **not** the same question the clock asks. A window that is visible but not focused
 * is one a player can see, so it must keep drawing; it is also one the browser may well have
 * stopped giving frames to, which is the watchdog's business and not this flag's.
 */
export function hiddenNow(): boolean {
	return hidden;
}

/** What actually drove the last frame, and how fast frames are arriving — see {@link clockStats}. */
let driver: 'raf' | 'worker' | 'timer' | 'none' = 'none';
let frames = 0;
let statsFrom = 0;
let fps = 0;

/**
 * Who is driving the loop right now, for the F9 panel.
 *
 * Worth a readout of its own because "the game does not run in the background" has now been
 * diagnosed twice, and both times the frames were arriving perfectly and being dropped somewhere
 * downstream. A number here separates the two halves of that question at a glance: `worker · 60`
 * with a frozen game is not a clock problem.
 */
export function clockStats(): { driver: string; fps: number } {
	return { driver, fps };
}

/** One frame went out, from `from`. Averaged over a second, which is short enough to watch. */
function count(from: 'raf' | 'worker' | 'timer', now: number): void {
	driver = from;
	frames++;
	if (!statsFrom) statsFrom = now;
	const span = now - statsFrom;
	if (span < 1000) return;
	fps = Math.round((frames * 1000) / span);
	frames = 0;
	statsFrom = now;
}

/**
 * Run `fn` once per frame, forever, whether or not this window is the one in front.
 *
 * `fn` receives a `performance.now()` timestamp from either source, so anything downstream that
 * measures elapsed time (the match's fixed-step accumulator, the frame cap) sees one continuous
 * clock across a change of driver rather than two.
 */
export function startFrameLoop(fn: (now: number) => void): () => void {
	let raf = 0;
	let stopped = false;
	/**
	 * When rAF last ran. The watchdog's entire input: silence here is what it acts on.
	 *
	 * Started at *now*, not at zero — the loop has just asked for a frame and has not been refused
	 * one yet, so rAF gets the same {@link RAF_SILENT_MS} grace period on its first frame that it
	 * gets on every later one. Starting this at −∞ makes the watchdog drive one frame before the
	 * first vsync, which is harmless and wrong, and it hides the very thing this variable is for.
	 */
	let lastRafAt = typeof performance !== 'undefined' ? performance.now() : 0;

	const loop = (now: number): void => {
		if (stopped) return;
		raf = requestAnimationFrame(loop);
		lastRafAt = now;
		count('raf', now);
		fn(now);
	};

	/**
	 * A beat from a timer. It drives a frame only when rAF has gone quiet — in the foreground
	 * every one of these returns immediately, which is what makes it safe to leave running.
	 */
	const watchdog = (from: 'worker' | 'timer') => (): void => {
		if (stopped) return;
		const now = performance.now();
		if (now - lastRafAt < RAF_SILENT_MS) return;
		count(from, now);
		fn(now);
	};

	const worker = makeWorker(watchdog('worker'));
	// Armed whether or not the worker exists: a worker that fails to *load* still constructs
	// without error, and a silent one would leave nothing driving the loop at all — which is
	// precisely the failure this file exists to remove, reintroduced one layer down.
	const safety = setInterval(watchdog('timer'), worker ? SAFETY_MS : TICK_MS);

	raf = requestAnimationFrame(loop);

	return () => {
		stopped = true;
		cancelAnimationFrame(raf);
		clearInterval(safety);
		worker?.terminate();
	};
}

function makeWorker(onBeat: () => void): Worker | null {
	try {
		const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
		const w = new Worker(url);
		w.onmessage = onBeat;
		// **Not revoked synchronously.** The worker's script is fetched from this URL
		// *asynchronously*, so revoking it on the next line is a race — one the worker loses often
		// enough to matter, and it loses it silently: the object exists, `postMessage` succeeds,
		// and no beat ever arrives. Revoked on the first beat instead, which is proof it has loaded.
		const free = () => {
			URL.revokeObjectURL(url);
			w.removeEventListener('message', free);
		};
		w.addEventListener('message', free);
		return w;
	} catch {
		return null;
	}
}
