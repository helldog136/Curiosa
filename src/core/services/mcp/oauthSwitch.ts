import { getSetting, setSetting } from "@/core/settings";

/**
 * THE OAUTH SWITCH AND THE SITE'S OAUTH ADDRESSES (T-022). One place, read by /api/mcp (the 401 answer), by the OAuth routes (src/core/oauth/) and by the access checks.
 *
 * Rules (docs/SECURITE.md, "OAuth for AI assistants"):
 *  - `oauth.enabled` is OFF by default. It is written ONLY by `setOAuthEnabled` (a test fails if any other file writes it): the owner's action with the password again,
 *    the restore of a backup (back to off) and `scripts/oauth-revoke.mjs` (off). No MCP tool, no generic settings writer, no module reaches it.
 *  - Every address this feature publishes comes from `SITE_URL` (the .env of the site), NEVER from the request (`Host`, `X-Forwarded-Host`, `publicOrigin`): a forged header
 *    cannot point a client to another server. OAuth cannot be on while `SITE_URL` is not a real https address (no development value, no IP literal, no path).
 *  - `mcp.enabled` off also turns OAuth off.
 * Settings are cached (src/core/settings.ts): a change from the admin is immediate in that process, 15 seconds at most from another process (a maintenance script).
 */
export const OAUTH_SETTING = "oauth.enabled";

/** The path of the MCP endpoint: the protected resource. */
export const MCP_PATH = "/api/mcp";
/** OAuth endpoints. Under /api so that they can never take the address of a page or a short link of the site. `/authorize` comes with the approval screen. */
export const OAUTH_PATHS = {
  authorize: "/api/oauth/authorize",
  token: "/api/oauth/token",
  register: "/api/oauth/register",
  revoke: "/api/oauth/revoke",
  protectedResource: "/.well-known/oauth-protected-resource",
  authorizationServer: "/.well-known/oauth-authorization-server",
} as const;

const LOCAL_HOST = /^(?:localhost|.*\.localhost|.*\.local|.*\.internal|.*\.lan|.*\.home\.arpa)$/i;

/**
 * The origin OAuth may use, from `SITE_URL` only: `https://` + lower-case host name, no port other than 443, no path, no credentials, no IP literal, not a local name.
 * Null when `SITE_URL` cannot serve OAuth (then OAuth stays off whatever the switch says, and the owner is told why).
 */
export function oauthOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const raw = String(env.SITE_URL ?? "").trim().replace(/\/+$/, "");
  if (!raw) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  if (url.port && url.port !== "443") return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".") || LOCAL_HOST.test(host)) return null;
  if (host.startsWith("[") || host.includes(":") || /^[0-9.]+$/.test(host)) return null;
  if (!/^[a-z0-9.-]+$/.test(host)) return null;
  return `https://${host}`;
}

/** The canonical address of the protected resource (MCP 2025-11-25, "Canonical Server URI"): origin of SITE_URL + /api/mcp, no trailing slash. Null when OAuth cannot be used. */
export function canonicalResource(env?: Record<string, string | undefined>): string | null {
  const origin = oauthOrigin(env);
  return origin ? `${origin}${MCP_PATH}` : null;
}

/**
 * The same resource, normalised for comparison: scheme and host in lower case, default port removed, no trailing slash, no query, no fragment.
 * Null when the text is not an http(s) address. Two spellings of the same address give the same text.
 */
export function normaliseResource(value: string): string | null {
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host.toLowerCase()}${path}`;
}

/** The absolute addresses published in the metadata, all from SITE_URL. */
export function oauthUrls(env?: Record<string, string | undefined>) {
  const origin = oauthOrigin(env);
  if (!origin) return null;
  return {
    issuer: origin,
    resource: `${origin}${MCP_PATH}`,
    resourceMetadata: `${origin}${OAUTH_PATHS.protectedResource}${MCP_PATH}`,
    authorizationEndpoint: `${origin}${OAUTH_PATHS.authorize}`,
    tokenEndpoint: `${origin}${OAUTH_PATHS.token}`,
    registrationEndpoint: `${origin}${OAUTH_PATHS.register}`,
    revocationEndpoint: `${origin}${OAUTH_PATHS.revoke}`,
  };
}

/** What the owner chose (the switch alone), whatever `SITE_URL` and `mcp.enabled` say. */
export async function oauthSwitchedOn(): Promise<boolean> {
  return (await getSetting<boolean>(OAUTH_SETTING)) === true;
}

/** OAuth answers only when: the owner turned it on, AI assistants are on (`mcp.enabled`, on by default), and SITE_URL is a real https address. */
export async function isOAuthOn(env?: Record<string, string | undefined>): Promise<boolean> {
  if (!oauthOrigin(env)) return false;
  if (((await getSetting<boolean>("mcp.enabled")) ?? true) !== true) return false;
  return oauthSwitchedOn();
}

/** THE ONLY WRITER of `oauth.enabled`. The caller checks who may do it (the owner, with the password again) and writes the journal. */
export async function setOAuthEnabled(enabled: boolean): Promise<void> {
  await setSetting(OAUTH_SETTING, enabled);
}

/**
 * `WWW-Authenticate` of a 401 from /api/mcp. Switch off: exactly the answer of the core before OAuth (`Bearer`). Switch on: `Bearer resource_metadata="…"`,
 * the address built from SITE_URL only.
 */
export async function mcpChallenge(env?: Record<string, string | undefined>, error?: "invalid_token" | "invalid_request"): Promise<string> {
  if (!(await isOAuthOn(env))) return "Bearer";
  const urls = oauthUrls(env);
  if (!urls) return "Bearer";
  // (T-022 part 2) RFC 6750 §3.1: the error code, only for a request that carried an OAuth access token (a key request keeps the answer of part 1).
  return error ? `Bearer error="${error}", resource_metadata="${urls.resourceMetadata}"` : `Bearer resource_metadata="${urls.resourceMetadata}"`;
}
