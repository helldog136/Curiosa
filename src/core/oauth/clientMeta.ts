import { redirectIdentity, type ClientIdentity } from "./redirects";

/**
 * METADATA OF AN OAUTH CLIENT (T-022), the same rules for a registration (RFC 7591, /register) and for a client metadata document (CIMD). Pure functions.
 *
 *  - public clients only: `token_endpoint_auth_method` absent or "none" (anything else is refused, never silently changed);
 *  - 1 to 5 `redirect_uris`, each on the allow-list (redirects.ts), all of the SAME identity (the approval screen names one destination);
 *  - `grant_types` within authorization_code and refresh_token (authorization_code required), `response_types` only "code";
 *  - `scope` within "mcp:read mcp:write";
 *  - `client_name` cleaned: no markup, no control or direction characters, one line, 80 characters at most. It is never the title of anything;
 *  - `logo_uri`, `client_uri`, `tos_uri`, `policy_uri`, `jwks_uri`, `jwks`, `software_statement`, `contacts`... are ignored: never stored, shown or fetched.
 */
export const SCOPES = ["mcp:read", "mcp:write"] as const;
const GRANT_TYPES = new Set(["authorization_code", "refresh_token"]);
export const MAX_REDIRECTS = 5;
export const MAX_NAME = 80;
const MAX_RAW_NAME = 200;

export type ClientMeta = { identity: ClientIdentity; name: string; redirectUris: string[]; grantTypes: string[]; scope: string };
export type MetaError = "invalid_redirect_uri" | "invalid_client_metadata";
export type MetaResult = { ok: true; meta: ClientMeta } | { ok: false; error: MetaError; description: string };

/** The name a client gave itself, made harmless: markup, control and bidirectional characters removed, spaces collapsed, cut at 80 characters. */
export function cleanClientName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff<>"`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME)
    .trim();
}

const fail = (error: MetaError, description: string): MetaResult => ({ ok: false, error, description });

export function validateClientMetadata(body: unknown): MetaResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("invalid_client_metadata", "The body must be a JSON object.");
  const b = body as Record<string, unknown>;
  if (b.token_endpoint_auth_method !== undefined && b.token_endpoint_auth_method !== "none") return fail("invalid_client_metadata", "Only public clients are accepted: token_endpoint_auth_method must be \"none\".");

  const uris = b.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0) return fail("invalid_redirect_uri", "redirect_uris must list at least one address.");
  if (uris.length > MAX_REDIRECTS) return fail("invalid_redirect_uri", `At most ${MAX_REDIRECTS} redirect addresses.`);
  const identities = new Set<ClientIdentity>();
  for (const uri of uris) {
    const identity = redirectIdentity(uri);
    if (!identity) return fail("invalid_redirect_uri", "A redirect address is not allowed on this site.");
    identities.add(identity);
  }
  if (identities.size !== 1) return fail("invalid_redirect_uri", "All redirect addresses must lead to the same application.");
  const redirectUris = [...new Set(uris as string[])];

  let grantTypes = ["authorization_code"];
  if (b.grant_types !== undefined) {
    if (!Array.isArray(b.grant_types) || b.grant_types.length === 0 || !b.grant_types.every((g) => typeof g === "string" && GRANT_TYPES.has(g)) || !b.grant_types.includes("authorization_code")) {
      return fail("invalid_client_metadata", "grant_types may only be authorization_code and refresh_token.");
    }
    grantTypes = [...new Set(b.grant_types as string[])];
  }
  if (b.response_types !== undefined && (!Array.isArray(b.response_types) || b.response_types.length === 0 || !b.response_types.every((r) => r === "code"))) {
    return fail("invalid_client_metadata", "response_types may only be \"code\".");
  }
  let scope = "";
  if (b.scope !== undefined) {
    if (typeof b.scope !== "string" || b.scope.length > 100) return fail("invalid_client_metadata", "scope must be a text.");
    const parts = b.scope.split(" ").filter(Boolean);
    if (!parts.every((p) => (SCOPES as readonly string[]).includes(p))) return fail("invalid_client_metadata", "scope may only be mcp:read and mcp:write.");
    scope = SCOPES.filter((s) => parts.includes(s)).join(" ");
  }
  if (b.client_name !== undefined && (typeof b.client_name !== "string" || b.client_name.length > MAX_RAW_NAME)) return fail("invalid_client_metadata", "client_name must be a short text.");
  return { ok: true, meta: { identity: [...identities][0]!, name: cleanClientName(b.client_name), redirectUris, grantTypes, scope } };
}
