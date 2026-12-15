import type { Input, InputGroup } from 'controlwrap';

/**
 * True while any device holds — or has just tapped — the pause key (Escape, a pad's Start).
 *
 * One press is a tap on more than one frame: when it goes down, when it comes up, and once more
 * when the match switches between UI-only and full input. So the pause menu and the match each
 * wait for this to go false before they listen for the key again; otherwise the press that
 * opened the menu closes it, and the press that closed it opens it.
 */
export function pauseKeyDown(ips: InputGroup): boolean {
	const held = (ip: Input): boolean => ip.ui_tap.includes('escape') || ip.ui_pressing.includes('escape');
	return held(ips.system) || Object.values(ips.player).some(held);
}
