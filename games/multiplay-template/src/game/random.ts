// Every random number in a match, and the one rule they all obey.
//
// **A draw is a pure function of (match seed, who is asking, which frame it is, what for).** It is
// not a stream: nothing about randomness is stored in `PongState`, nothing is advanced, nothing is
// saved or restored. Two machines that agree on the seed and the frame number therefore agree on
// every number without ever having to exchange one — which is the whole reason the seed is the
// first thing the host puts on the wire (`MatchSession`, step 1 of the handshake).
//
// The alternative — a generator whose state lives in the snapshot and advances on every draw — is
// what this replaced, and it is subtly worse for exactly the case that matters. A stream binds the
// *n*th number to how many draws happened before it, so any difference at all in how often a peer
// asked (a rollback re-running a frame, a CPU brain taking one extra decision, a frame simulated
// twice) shifts every later number on that machine and nothing else. A frame-derived draw cannot
// drift: re-running frame 412 asks for frame 412's number and gets frame 412's number, however
// many times it is re-run and in whatever order.
//
// Two things follow, and both are requirements rather than advice:
//
//   * **`PongState.tick` is the frame number** — it starts at 0 for every match, goes up by
//     exactly one per simulated frame, and does not move while the match is paused (a paused match
//     simulates nothing, so there is nothing to number). Every draw reads it.
//   * **Every caller names itself** — `'serve'`, `'cpu:2'` — and names *what for* (`salt`), because
//     two draws by the same object on the same frame with the same salt are, correctly, the same
//     number. The salt is what separates "which way do I serve" from "at what angle".
import { Rng } from 'utils/rng';

/**
 * One generator, reseeded per draw rather than allocated per draw. It carries nothing between
 * calls by construction — {@link Rng.reseed} is exactly `new Rng(key)` without the allocation.
 */
const scratch = new Rng('pong');

/**
 * Draw for `objectId` on frame `frame`, for the purpose `salt`.
 *
 * `fn` may take as many numbers as it likes out of the generator it is handed; the sequence is
 * fixed by the key, so a caller that draws two numbers gets the same two every time. It must not
 * keep the generator — it is the same object on the next call.
 */
export function frameDraw<T>(seed: string, frame: number, objectId: string, salt: string, fn: (r: Rng) => T): T {
	scratch.reseed(`${seed}|${objectId}|${frame}|${salt}`);
	return fn(scratch);
}
