/**
 * (T-022) THE ONE CONSTANT that shows the visible parts of OAuth: the owner's switch card (Admin > AI assistants > Settings), the "Connect an assistant" button of the
 * account page, and the approval screen (/api/oauth/authorize). Part 3 turned it on (the list of connections, the consent texts and the guide are in). It never turns
 * the connection on by itself: `oauth.enabled` stays off until the owner turns it on, site by site (oauthSwitch.ts), and the button and /authorize also need it on.
 * Setting it back to `false` hides every visible part again (a code change, never a setting).
 */
export const OAUTH_CARD_READY = true;
