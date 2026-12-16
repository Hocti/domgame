// Pulling the avatar URL out of a Steam community profile. Pure string work, in its own
// file so it can be unit-tested without dragging in node.ts (which is CommonJS + node
// globals and only ever loaded by the electron main process).
//
// Why the community profile at all: the Steam Web API needs a publisher key that must not
// ship in a client, and the SDK's own avatar route hands back **raw RGBA**
// (`friends.getLargeFriendAvatar` → handle, `utils.getImageRGBA` → pixels), which still has
// to be PNG-encoded before it can become a `data:` URL. The public XML view of a profile
// (`?xml=1`) needs neither, and already carries ready-to-use image URLs.

/** The picture sizes a profile advertises, largest first. */
const AVATAR_TAGS = ['avatarFull', 'avatarMedium', 'avatarIcon'] as const;

/**
 * The best avatar URL in a community-profile XML document, or undefined when it has none
 * (a private profile answers with an error document, not with pictures).
 *
 * Deliberately regex, not a DOM/XML parse: the main process has no DOMParser, and the one
 * thing being read is a URL inside a fixed tag.
 */
export function pickAvatarUrl(xml: string): string | undefined {
	for (const tag of AVATAR_TAGS) {
		const m = new RegExp(`<${tag}>\\s*(?:<!\\[CDATA\\[)?\\s*([^\\]<]+?)\\s*(?:\\]\\]>)?\\s*</${tag}>`).exec(xml);
		if (m && /^https?:\/\//.test(m[1])) return m[1];
	}
	return undefined;
}
