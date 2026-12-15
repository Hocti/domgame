// Everything that must be *known* before the game exists, asked for once, in parallel.
//
// The rule this file enforces (root AGENTS.md #21): by the time `mountGame` puts anything on
// screen, the runtime asset index is complete — every file under `assets/`, its size and its
// mtime. Not "in flight", not "usually there by the time the menu music starts". Complete. That
// is what lets every later call be synchronous: `assets().files('characters')` in the middle of
// building a screen, `assets().get(path)` when deciding whether a sound exists. A game that had
// to ask "is the index in yet?" at each call site would be a game where half the call sites
// forgot to.
//
// The Steam half rides along because it answers the same kind of question — what does this
// installation actually have? — and because two independent round trips should overlap rather
// than queue. Neither can hang a launch: `loadSteam` never rejects and every network part of it
// is behind a timeout in the main process.
import { loadAssets, type DirList } from 'platform_env';
import { loadSteamSnapshot } from './steam';
import type { SteamSnapshot } from 'steam_api';

export type StartupData = {
	/** The complete asset index. Every query on it from here on is synchronous. */
	assets: DirList;
	/**
	 * What Steam answered — player, ownership, DLC, achievements, workshop subscriptions, stats,
	 * cloud. `{ available: false }` outside the Steam shell, which is not an error.
	 */
	steam: SteamSnapshot;
};

/**
 * The first thing a run does, and the only asynchronous part of starting up.
 *
 * Both halves report themselves to the console — the asset index as one line in a dev build,
 * the Steam snapshot as one collapsed group always. Between them they are the answer to "what
 * did this machine actually give me?", which is the question worth being able to answer before
 * anything else has had a chance to go wrong.
 */
export async function runStartup(): Promise<StartupData> {
	const [assets, steam] = await Promise.all([loadAssets(), loadSteamSnapshot()]);
	return { assets, steam };
}
