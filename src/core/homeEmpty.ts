import { canOpen } from "./adminAccess";
import { HOME_HREF } from "./adminLinks";
import type { AdminUser } from "./auth/access";

/**
 * Where the person who looks at an empty home page can add a section: the page that sets the sections of the home page, but only when THEY may open it (R35: the same
 * answer as the page's own gate, never the role alone). Null for the public and for anyone else: the page then shows nothing more than it always did.
 */
export function emptyHomeHref(user: AdminUser | null): string | null {
  return canOpen(user, HOME_HREF) ? HOME_HREF : null;
}
