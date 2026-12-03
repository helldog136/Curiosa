import { clientIp } from "@/core/auth/clientIp";
import { isOAuthOn, oauthOrigin, oauthUrls } from "@/core/services/mcp/oauthSwitch";
import { SCOPES, validateClientMetadata } from "./clientMeta";
import { registerClient } from "./clients";
import { oauthJournal } from "./journal";
import { LIMITS, overLimit } from "./limits";
import { revokePresentedToken } from "./revoke";

/**
 * THE OAUTH ENDPOINTS (T-022, part 1): metadata (RFC 9728, RFC 8414), registration (RFC 7591), revocation (RFC 7009) and the token endpoint, which issues NOTHING in this part.
 * The route files under src/app are one line each; everything is here, so that the tests call exactly what the site serves.
 *
 * Gate, the same for every endpoint, checked first: OAuth is on (oauthSwitch.ts: the owner's switch, `mcp.enabled`, a real https SITE_URL) AND the request's `Host` is the host
 * of SITE_URL. Otherwise: 404, the same answer as an address that does not exist (switch off = nothing to discover). Every address in a response comes from SITE_URL.
 * Bodies: at most 8 KB, never written anywhere (journal lines carry an action and a short cleaned target, journal.ts).
 */
const MAX_BODY = 8 * 1024;
const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" } as const;
/** Metadata: cacheable 5 minutes, and only for the same Host (a shared cache never serves it under another name). */
const METADATA_CACHE = { "Cache-Control": "public, max-age=300", Vary: "Host", "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*" } as const;

export function notFound(): Response {
  return new Response("Not found.", { status: 404, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });
}
const jsonAnswer = (body: unknown, status: number, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
const oauthError = (status: number, error: string, description: string, headers: Record<string, string> = {}) => jsonAnswer({ error, error_description: description }, status, headers);

/** The request came by the site's own name: `Host` (set by the reverse proxy from what the visitor asked) equals the host of SITE_URL. `X-Forwarded-Host` is never read. */
export function hostMatches(headers: Pick<Headers, "get">, env?: Record<string, string | undefined>): boolean {
  const origin = oauthOrigin(env);
  if (!origin) return false;
  const host = (headers.get("host") ?? "").trim().toLowerCase().replace(/:443$/, "").replace(/\.$/, "");
  return host.length > 0 && host === new URL(origin).hostname;
}

/** The gate (see above): the addresses to publish, or null for a 404. */
async function gate(request: Request): Promise<NonNullable<ReturnType<typeof oauthUrls>> | null> {
  if (!(await isOAuthOn())) return null;
  if (!hostMatches(request.headers)) return null;
  return oauthUrls();
}

const ipOf = (request: Request) => clientIp((name) => request.headers.get(name));

/** The body as text, at most `max` bytes; null when longer (the reading stops there). */
async function readBody(request: Request, max = MAX_BODY): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const isType = (request: Request, type: string) => (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase() === type;

/** Form parameters (application/x-www-form-urlencoded); null when a parameter is repeated (RFC 6749 §3.1: "MUST NOT be included more than once"). */
function formParams(text: string): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const [key, value] of new URLSearchParams(text)) {
    if (out.has(key)) return null;
    out.set(key, value);
  }
  return out;
}

/* ───────────── Metadata ───────────── */

/** RFC 9728, served at /.well-known/oauth-protected-resource AND /.well-known/oauth-protected-resource/api/mcp (the same document). */
export async function protectedResourceMetadata(request: Request): Promise<Response> {
  const urls = await gate(request);
  if (!urls) return notFound();
  return Response.json({
    resource: urls.resource,
    authorization_servers: [urls.issuer],
    scopes_supported: [...SCOPES],
    bearer_methods_supported: ["header"],
  }, { headers: METADATA_CACHE });
}

/** RFC 8414. Public clients only (no client secret is ever kept), PKCE S256 only (never "plain"), the `iss` parameter in the answer (RFC 9207). */
export async function authorizationServerMetadata(request: Request): Promise<Response> {
  const urls = await gate(request);
  if (!urls) return notFound();
  return Response.json({
    issuer: urls.issuer,
    authorization_endpoint: urls.authorizationEndpoint,
    token_endpoint: urls.tokenEndpoint,
    registration_endpoint: urls.registrationEndpoint,
    revocation_endpoint: urls.revocationEndpoint,
    scopes_supported: [...SCOPES],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  }, { headers: METADATA_CACHE });
}

/* ───────────── Registration (RFC 7591) ───────────── */

export async function registerEndpoint(request: Request): Promise<Response> {
  if (!(await gate(request))) return notFound();
  const ip = ipOf(request);
  if (overLimit(`register:${ip}`, LIMITS.register)) {
    await oauthJournal("oauth.limit", "registrations: limit per address reached", "limit:register", 60 * 60_000);   // one line an hour for the whole site: the journal is never purged
    return oauthError(429, "temporarily_unavailable", "Too many registrations from this address. Try again later.", { "Retry-After": "3600" });
  }
  if (!isType(request, "application/json")) return oauthError(400, "invalid_client_metadata", "Send the client metadata as application/json.");
  const text = await readBody(request);
  if (text === null) return oauthError(413, "invalid_client_metadata", "The registration is too large.");
  let body: unknown;
  try { body = JSON.parse(text); } catch { return oauthError(400, "invalid_client_metadata", "The body is not valid JSON."); }
  const checked = validateClientMetadata(body);
  if (!checked.ok) return oauthError(400, checked.error, checked.description);
  const { meta } = checked;
  const { id, issuedAt, evicted } = await registerClient(meta);
  if (evicted > 0) await oauthJournal("oauth.client.evict", `too many applications never approved: the oldest ${evicted === 1 ? "one was" : `${evicted} were`} forgotten`, "evict");
  if (!overLimit("journal:register", LIMITS.registerJournal)) await oauthJournal("oauth.client.register", `${meta.identity}${meta.name ? `: "${meta.name}"` : ""}`, `register:${ip}`);   // one line per address and per window: the journal is never purged, so an anonymous visitor cannot grow it
  return jsonAnswer({
    client_id: id,
    client_id_issued_at: issuedAt,
    ...(meta.name ? { client_name: meta.name } : {}),
    redirect_uris: meta.redirectUris,
    grant_types: meta.grantTypes,
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    ...(meta.scope ? { scope: meta.scope } : {}),
  }, 201);
}

/* ───────────── Token (RFC 6749 §3.2): issues nothing in this part ───────────── */

/**
 * No code and no refresh token can exist yet (the approval screen comes in the next part), so every grant is refused: `invalid_grant` for the two supported types,
 * `unsupported_grant_type` otherwise. Nothing is generated, nothing is written but a throttled journal line.
 */
export async function tokenEndpoint(request: Request): Promise<Response> {
  if (!(await gate(request))) return notFound();
  const ip = ipOf(request);
  if (overLimit(`token:${ip}`, LIMITS.token)) {
    await oauthJournal("oauth.limit", "token requests: limit per address reached", "limit:token", 60 * 60_000);   // one line an hour for the whole site: the journal is never purged
    return oauthError(429, "temporarily_unavailable", "Too many requests. Try again later.", { "Retry-After": "60" });
  }
  if (!isType(request, "application/x-www-form-urlencoded")) return oauthError(400, "invalid_request", "Send the parameters as application/x-www-form-urlencoded.");
  const text = await readBody(request);
  if (text === null) return oauthError(413, "invalid_request", "The request is too large.");
  const params = formParams(text);
  if (!params) return oauthError(400, "invalid_request", "A parameter is repeated.");
  const type = params.get("grant_type");
  if (type !== "authorization_code" && type !== "refresh_token") return oauthError(400, "unsupported_grant_type", "Only authorization_code and refresh_token are supported.");
  await oauthJournal("oauth.token.refused", type === "authorization_code" ? "a code that is not valid" : "a refresh token that is not valid", `token:${ip}:${type}`);
  return oauthError(400, "invalid_grant", "The code or refresh token is not valid.");
}

/* ───────────── Revocation (RFC 7009) ───────────── */

export async function revokeEndpoint(request: Request): Promise<Response> {
  if (!(await gate(request))) return notFound();
  const ip = ipOf(request);
  if (overLimit(`revoke:${ip}`, LIMITS.revoke)) {
    await oauthJournal("oauth.limit", "revocations: limit per address reached", "limit:revoke", 60 * 60_000);   // one line an hour for the whole site: the journal is never purged
    return oauthError(429, "temporarily_unavailable", "Too many requests. Try again later.", { "Retry-After": "60" });
  }
  if (!isType(request, "application/x-www-form-urlencoded")) return oauthError(400, "invalid_request", "Send the parameters as application/x-www-form-urlencoded.");
  const text = await readBody(request);
  if (text === null) return oauthError(413, "invalid_request", "The request is too large.");
  const params = formParams(text);
  if (!params) return oauthError(400, "invalid_request", "A parameter is repeated.");
  const token = params.get("token") ?? "";
  if (!token || token.length > 512) return oauthError(400, "invalid_request", "The token parameter is missing.");
  // §2.2: an unknown token, or one of another client, is answered 200 all the same.
  await revokePresentedToken(token, params.get("client_id") ?? null).catch((e) => console.error("[oauth] revocation failed:", (e as Error)?.name));
  return new Response(null, { status: 200, headers: NO_STORE });
}
