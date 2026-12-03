/**
 * REDIRECT ADDRESSES OF OAUTH CLIENTS (T-022): exact match + a host allow-list written in the code (never in a setting). Pure functions, no database, no network.
 *
 * Accepted, character by character:
 *   claude.ai     https://claude.ai/api/mcp/auth_callback
 *   chatgpt.com   https://chatgpt.com/connector_platform_oauth_redirect
 *                 https://chatgpt.com/connector/oauth/<id>, <id> made of 1 to 64 of A-Z a-z 0-9 _ -
 *   loopback      http://localhost:<port>/callback, http://127.0.0.1:<port>/callback, http://[::1]:<port>/callback (Claude Code; RFC 8252 §7.3: any port)
 * Nothing else: no other host, no prefix, no sub-domain, no neighbouring path, no query, no fragment, no credentials, no https on a loopback host, no http elsewhere.
 * The screen of approval (next part) shows the IDENTITY of the entry that matched, never the name the client chose.
 * ChatGPT's review and test addresses are not documented: they are added here only once copied from ChatGPT's own management page.
 */
export type ClientIdentity = "claude.ai" | "chatgpt.com" | "loopback";

const EXACT: Record<string, ClientIdentity> = {
  "https://claude.ai/api/mcp/auth_callback": "claude.ai",
  "https://chatgpt.com/connector_platform_oauth_redirect": "chatgpt.com",
};
const CHATGPT_CALLBACK = /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,64}$/;
const LOOPBACK = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):([0-9]{1,5})\/callback$/;

/** Longest redirect address we look at (a real one is far shorter). */
export const MAX_REDIRECT_LENGTH = 200;

function loopbackPort(uri: string): number | null {
  const m = LOOPBACK.exec(uri);
  if (!m) return null;
  const port = Number(m[1]);
  // "0080" and other non-canonical spellings are refused: the port is compared as written.
  return Number.isInteger(port) && port >= 1 && port <= 65535 && String(port) === m[1] ? port : null;
}

/** The identity of an allowed redirect address, or null when it is not allowed. The test is on the raw text: no parsing that could normalise a trick away. */
export function redirectIdentity(uri: unknown): ClientIdentity | null {
  if (typeof uri !== "string" || uri.length === 0 || uri.length > MAX_REDIRECT_LENGTH) return null;
  if (Object.prototype.hasOwnProperty.call(EXACT, uri)) return EXACT[uri]!;
  if (CHATGPT_CALLBACK.test(uri)) return "chatgpt.com";
  if (loopbackPort(uri) !== null) return "loopback";
  return null;
}

/**
 * Does the address presented at /authorize match the one registered? Exact text, except the PORT of a loopback address (RFC 8252 §7.3), on the same loopback host
 * and the same path. Both must be allowed addresses.
 */
export function sameRedirect(registered: string, presented: string): boolean {
  if (redirectIdentity(registered) === null || redirectIdentity(presented) === null) return false;
  if (registered === presented) return true;
  if (loopbackPort(registered) === null || loopbackPort(presented) === null) return false;
  const withoutPort = (u: string) => u.replace(/:[0-9]{1,5}\/callback$/, "/callback");
  return withoutPort(registered) === withoutPort(presented);
}
