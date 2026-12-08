/**
 * The Kortix in Chrome side panel, without any auth.
 *
 * The panel frames this app inside an extension page. The only thing the app
 * needs to know is whether it is framed by the extension, so panel-only
 * surfaces can hide elsewhere and the panel can talk back over `postMessage`.
 * The session cookies this used to ride on (`lib/supabase/panel-cookies.ts`)
 * are gone with sign-in; the framing check is not a credential.
 */
import { KORTIX_EXTENSION_ID } from '@kortix/ui/internal/chrome/extension';

/** `chrome-extension://<id>`: the only origin the panel talks to. */
export const EXTENSION_ORIGIN = `chrome-extension://${KORTIX_EXTENSION_ID}`;

/**
 * True when this document is the Kortix in Chrome side panel: framed, and the
 * framing page is the extension. `ancestorOrigins` is exact (Chrome sets it,
 * Firefox does not). The referrer is the fallback, and it is a hint, not a
 * credential: the extension checks `event.origin` on its side.
 */
export function isExtensionPanelFrame(
  ancestorOrigins: ArrayLike<string> | undefined,
  referrer: string,
  framed: boolean,
): boolean {
  if (!framed) return false;
  if (ancestorOrigins && ancestorOrigins.length > 0) return ancestorOrigins[0] === EXTENSION_ORIGIN;
  return referrer === EXTENSION_ORIGIN || referrer.startsWith(`${EXTENSION_ORIGIN}/`);
}

/** Browser only: is the current document the side panel? */
export function isInExtensionPanel(): boolean {
  if (typeof window === 'undefined') return false;
  return isExtensionPanelFrame(window.location.ancestorOrigins, document.referrer, window.top !== window.self);
}
