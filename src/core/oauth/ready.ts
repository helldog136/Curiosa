/**
 * (T-022) THE ONE CONSTANT that keeps every visible part of OAuth hidden until part 3 (the list, the dashboard, the texts) is done: the owner's switch card
 * (Admin > AI assistants > Settings), the "Connect an assistant" button of the account page, and the approval screen (/api/oauth/authorize answers 404, the approval page
 * is "not found"). The mechanism itself (window, codes, tokens, refresh, revocation, /api/mcp) is complete and tested by calling the core functions directly.
 * Turning this on is a code change reviewed in part 3, never a setting.
 */
export const OAUTH_CARD_READY = false;
