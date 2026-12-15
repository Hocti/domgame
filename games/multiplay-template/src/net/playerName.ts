import { settings } from '../store/settings';

/**
 * This page load's provisional name — rolled **once per page**, not once per install.
 *
 * Two tabs of the same build are the standard way to test online play on one machine, and they
 * share one `localStorage`: a generated name written back into settings meant both tabs connected
 * as "Player-4271", which is indistinguishable in a member list and in every log. So a generated
 * name is deliberately *not* persisted — refreshing gives you a new one, and only a name the
 * player actually typed is remembered.
 */
export const SESSION_NAME = `Player-${Math.floor(1000 + Math.random() * 9000)}`;

/** The name other players see: the one chosen, or this page's own. */
export function playerName(): string {
	return settings.get().online.userName || SESSION_NAME;
}
