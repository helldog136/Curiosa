// T-022, part 1 of OAuth for AI assistants: metadata, the owner's switch (OFF by default), registration, allow-lists, limits, tables. NO token is issued in this part.
// Security proofs: forged Host, hijacked redirect address, client_id off the list, switch off = 404 everywhere and /api/mcp unchanged, no token issued, tables empty,
// an OAuth access row is never a key, no write of `hash` outside creation, the emergency exit (site and SSH) revokes OAuth only.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";

const db = await useTestDb();
const SITE = "https://site.example";
process.env.SITE_URL = SITE;
const H = await import("@/core/oauth/http");
const T = await import("@/core/services/mcp/tokens");
const S = await import("@/core/services/mcp/oauthSwitch");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const { setSetting, getSetting } = await import("@/core/settings");
const { resetOAuthLimits } = await import("@/core/oauth/limits");
const { resetOAuthJournalThrottle } = await import("@/core/oauth/journal");
const { redirectIdentity, sameRedirect } = await import("@/core/oauth/redirects");
const C = await import("@/core/oauth/cimd");
const { revokeAllOAuth } = await import("@/core/oauth/revoke");
const { registerClient, MAX_UNAPPROVED } = await import("@/core/oauth/clients");
const { createRequest, listRequests } = await import("@/core/maintenance/requests");
const { redactSecrets } = await import("@/core/maintenance/redact");
const { oauthRevoke } = await import("../../scripts/oauth-revoke.mjs");

beforeEach(async () => {
  await db.reset();
  process.env.SITE_URL = SITE;
  resetOAuthLimits();
  resetOAuthJournalThrottle();
  C.resetCimdCache();
});
after(() => db.close());

const on = () => S.setOAuthEnabled(true);
const HOST = { host: "site.example", "x-forwarded-for": "203.0.113.7" };
const get = (p, headers = HOST) => new Request(`http://127.0.0.1:3000${p}`, { headers });
const postJson = (p, body, headers = HOST) => new Request(`http://127.0.0.1:3000${p}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const postForm = (p, params, headers = HOST) => new Request(`http://127.0.0.1:3000${p}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: typeof params === "string" ? params : new URLSearchParams(params).toString() });
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const register = (body = { redirect_uris: [CLAUDE], client_name: "Claude" }, headers) => H.registerEndpoint(postJson("/api/oauth/register", body, headers));

/** Every OAuth endpoint, as the site serves it (the route files only delegate: checked below). */
const ENDPOINTS = {
  "/.well-known/oauth-protected-resource": (h) => H.protectedResourceMetadata(get("/.well-known/oauth-protected-resource", h)),
  "/.well-known/oauth-protected-resource/api/mcp": (h) => H.protectedResourceMetadata(get("/.well-known/oauth-protected-resource/api/mcp", h)),
  "/.well-known/oauth-authorization-server": (h) => H.authorizationServerMetadata(get("/.well-known/oauth-authorization-server", h)),
  "/api/oauth/register": (h) => register(undefined, h),
  "/api/oauth/token": (h) => H.tokenEndpoint(postForm("/api/oauth/token", { grant_type: "authorization_code", code: "x", code_verifier: "y" }, h)),
  "/api/oauth/revoke": (h) => H.revokeEndpoint(postForm("/api/oauth/revoke", { token: "vir_abcdefghijklmnopqrstuvwxyz", client_id: "c" }, h)),
};

async function oauthRowsEmpty() {
  const p = db.prisma;
  return [await p.oAuthCode.count(), await p.oAuthGrant.count(), await p.oAuthAccessToken.count(), await p.oAuthRefreshToken.count(), await p.apiToken.count({ where: { kind: { not: "key" } } })];
}

// ── The switch ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("switch: OFF by default; while off every OAuth endpoint answers 404 (even with the right Host and an https SITE_URL) and writes nothing", async () => {
  assert.equal(await getSetting("oauth.enabled"), undefined);
  assert.equal(await S.isOAuthOn(), false);
  for (const [name, call] of Object.entries(ENDPOINTS)) {
    const r = await call(HOST);
    assert.equal(r.status, 404, name);
    assert.equal(r.headers.get("cache-control"), "no-store", `${name}: a 404 is never cached (turning on is immediate)`);
  }
  assert.equal(await db.prisma.oAuthClient.count(), 0);
  assert.deepEqual(await oauthRowsEmpty(), [0, 0, 0, 0, 0]);
  assert.equal(await db.prisma.auditLog.count(), 0);
  assert.equal((await H.authorizeAnswer(get("/api/oauth/authorize?client_id=x"))).status, 404, "(part 2) /authorize too");
});

test("switch: needs a real https SITE_URL and mcp.enabled; any of them missing = 404", async () => {
  await on();
  assert.equal((await ENDPOINTS["/.well-known/oauth-authorization-server"](HOST)).status, 200);
  for (const bad of ["http://site.example", "http://localhost:3000", "https://localhost", "https://127.0.0.1", "https://[::1]", "https://site.example/sub", "https://site.example:8443", "https://u:p@site.example", "https://nas.local", "", "pas une adresse"]) {
    process.env.SITE_URL = bad;
    assert.equal(S.oauthOrigin(), null, bad);
    assert.equal((await ENDPOINTS["/.well-known/oauth-authorization-server"]({ host: "site.example" })).status, 404, bad);
  }
  process.env.SITE_URL = "https://Site.Example/";
  assert.equal(S.oauthOrigin(), SITE, "lower case, no trailing slash");
  process.env.SITE_URL = SITE;
  await setSetting("mcp.enabled", false);
  assert.equal((await ENDPOINTS["/.well-known/oauth-authorization-server"](HOST)).status, 404, "AI assistants off = OAuth off");
});

test("switch: only oauthSwitch.ts writes oauth.enabled (and the SSH exit); only the owner's action turns it on", () => {
  const writers = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx|mjs)$/.test(e.name)) writers.push(p.split(path.sep).join("/")); } };
  walk("src"); walk("scripts");
  const literal = writers.filter((f) => fs.readFileSync(f, "utf8").includes("\"oauth.enabled\""));
  assert.deepEqual(literal.sort(), ["scripts/oauth-revoke.mjs", "src/core/services/mcp/oauthSwitch.ts"]);
  const turnsOn = writers.filter((f) => /setOAuthEnabled\(\s*true/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(turnsOn, ["src/app/admin/(panel)/assistants/oauthActions.ts"]);
  const actions = fs.readFileSync("src/app/admin/(panel)/assistants/oauthActions.ts", "utf8");
  assert.equal((actions.match(/adminCtx\("owner"\)/g) ?? []).length, 2, "both actions are the owner's alone");
  assert.match(actions, /verifyPassword\(user\.email/, "turning on asks the password again");
  assert.match(actions, /if \(!oauthOrigin\(\)\)/, "refused without an https site address");
  assert.match(actions, /if \(!OAUTH_CARD_READY\) return \{ error: t\("connect\.err\.off"\) \};\s*\n\s*if \(!oauthOrigin\(\)\)/, "while the card is hidden, a hand-made request cannot turn OAuth on either");
  const tab = fs.readFileSync("src/app/admin/(panel)/assistants/AccessTab.tsx", "utf8");
  assert.match(tab, /\{owner && OAUTH_CARD_READY && <OAuthSwitch /, "the setting is shown to the owner only, and only once the approval page exists");
  assert.match(tab, /import \{ OAUTH_CARD_READY \} from "@\/core\/oauth\/ready";/, "(part 2) the one constant of src/core/oauth/ready.ts");
  assert.match(fs.readFileSync("src/core/oauth/ready.ts", "utf8"), /export const OAUTH_CARD_READY = true;/, "(part 3) the card is shown to the owner; the connection itself stays off until the owner turns it on");
});

// ── /api/mcp unchanged ─────────────────────────────────────────────────────────────────────────────────────────────────────

const mcpPost = (headers = {}, url = "http://127.0.0.1:3000/api/mcp") => new Request(url, { method: "POST", headers: { "content-type": "application/json", host: "site.example", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
const tools = async () => [{ name: "lire", title: "Lire", description: "d", readOnly: true, default: true, destructive: false, input: { type: "object", properties: {} }, source: "core", call: async () => ({}) }];

test("/api/mcp switch OFF: the 401 is exactly the one before OAuth (WWW-Authenticate: Bearer, same body, same headers); keys and secret address unchanged", async () => {
  const r = await handleMcpRequest(mcpPost(), tools);
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("www-authenticate"), "Bearer");
  assert.deepEqual(await r.json(), { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing or invalid token." } });
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  const key = await T.createToken("Clé", "read", "o");
  for (const headers of [{ authorization: `Bearer ${key}` }, { "x-api-key": key }, { "x-auth-token": `Bearer ${key}` }]) assert.equal((await handleMcpRequest(mcpPost(headers), tools)).status, 200, JSON.stringify(Object.keys(headers)));
  const legacy = await T.createToken("Ancien", "read", "o", { byUrl: true });
  assert.equal((await handleMcpRequest(mcpPost({}, `http://127.0.0.1:3000/api/mcp/${legacy}`), tools, { token: legacy })).status, 200, "secret address of a legacy access");
});

test("/api/mcp switch ON: resource_metadata comes from SITE_URL, never from Host or X-Forwarded-Host; no vio_ token is accepted anywhere", async () => {
  await on();
  const r = await handleMcpRequest(mcpPost({ host: "evil.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "http" }), tools);
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("www-authenticate"), `Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp"`);
  assert.doesNotMatch(r.headers.get("www-authenticate"), /evil/);
  const fake = `vio_${"A".repeat(43)}`;
  for (const headers of [{ authorization: `Bearer ${fake}` }, { "x-api-key": fake }, { "x-auth-token": fake }]) assert.equal((await handleMcpRequest(mcpPost(headers), tools)).status, 401, "an unknown vio_ token is refused, and never outside Authorization: Bearer");
  assert.equal((await handleMcpRequest(mcpPost({}, `http://127.0.0.1:3000/api/mcp/${fake}`), tools, { token: fake })).status, 404, "never in an address");
  process.env.SITE_URL = "http://localhost:3000";
  assert.equal((await handleMcpRequest(mcpPost(), tools)).headers.get("www-authenticate"), "Bearer", "no https site address: answer of before");
});

// ── Metadata and Host ──────────────────────────────────────────────────────────────────────────────────────────────────────

test("metadata: every address from SITE_URL (RFC 9728, RFC 8414), S256 only, public clients only, cacheable 5 min with Vary: Host", async () => {
  await on();
  for (const p of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/api/mcp"]) {
    const r = await ENDPOINTS[p]({ host: "site.example", "x-forwarded-host": "evil.example" });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { resource: `${SITE}/api/mcp`, authorization_servers: [SITE], scopes_supported: ["mcp:read", "mcp:write"], bearer_methods_supported: ["header"] });
    assert.equal(r.headers.get("cache-control"), "public, max-age=300");
    assert.equal(r.headers.get("vary"), "Host");
  }
  const as = await (await ENDPOINTS["/.well-known/oauth-authorization-server"](HOST)).json();
  assert.equal(as.issuer, SITE);
  for (const k of ["authorization_endpoint", "token_endpoint", "registration_endpoint", "revocation_endpoint"]) assert.ok(as[k].startsWith(`${SITE}/api/oauth/`), k);
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  assert.deepEqual(as.token_endpoint_auth_methods_supported, ["none"]);
  assert.deepEqual(as.grant_types_supported, ["authorization_code", "refresh_token"]);
  assert.equal(as.client_id_metadata_document_supported, true);
  assert.equal(as.authorization_response_iss_parameter_supported, true);
});

test("forged Host: every endpoint (metadata, /register, /token, /revoke) answers 404 for another name, a missing Host, or a look-alike", async () => {
  await on();
  for (const host of ["evil.example", "site.example.evil.example", "www.site.example", "site.example:8443", "", "SITE.EXAMPLE.", "127.0.0.1:3000", "localhost:3000"]) {
    for (const [name, call] of Object.entries(ENDPOINTS)) {
      const expectOk = host === "SITE.EXAMPLE.";
      const r = await call(host ? { host, "x-forwarded-for": "203.0.113.9" } : { "x-forwarded-for": "203.0.113.9" });
      if (expectOk) assert.notEqual(r.status, 404, `${name} ${host}: same name, other spelling`);
      else assert.equal(r.status, 404, `${name} with Host "${host}"`);
    }
  }
  // X-Forwarded-Host is never read: the right Host with a forged X-Forwarded-Host works, and publishes SITE_URL.
  assert.equal((await register(undefined, { ...HOST, "x-forwarded-host": "evil.example" })).status, 201);
});

// ── Registration ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test("register: a claude.ai client is written (128-bit id, public, cleaned name), journalled without its body; no secret is returned", async () => {
  await on();
  const r = await register({ redirect_uris: [CLAUDE], client_name: "<b>Claude</b>\n‮evil", logo_uri: "https://evil.example/x.png", token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], scope: "mcp:write mcp:read" });
  assert.equal(r.status, 201);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const body = await r.json();
  assert.match(body.client_id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(body.client_secret, undefined);
  assert.equal(body.token_endpoint_auth_method, "none");
  assert.equal(body.client_name, "Claude evil");
  assert.equal(body.logo_uri, undefined, "never stored nor echoed");
  assert.equal(body.scope, "mcp:read mcp:write");
  const row = await db.prisma.oAuthClient.findUnique({ where: { id: body.client_id } });
  assert.equal(row.identity, "claude.ai");
  assert.equal(row.approvedAt, null, "a registration has no power");
  assert.doesNotMatch(JSON.stringify(row), /logo|evil\.example|<b>/);
  const log = await db.prisma.auditLog.findMany();
  assert.deepEqual(log.map((l) => [l.action, l.target]), [["oauth.client.register", "claude.ai: \"Claude evil\""]]);
  assert.deepEqual(await oauthRowsEmpty(), [0, 0, 0, 0, 0], "no grant, no token");
});

test("redirect_uri hijacked: other host, prefix, sub-domain, neighbouring path, userinfo, fragment, query, http off loopback, https on loopback… all refused at registration", async () => {
  await on();
  const bad = [
    "https://evil.example/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback/", "https://claude.ai/api/mcp/auth_callback/x", "https://claude.ai/api/mcp/auth_callbac",
    "https://claude.ai/api/mcp/auth_callback?x=1", "https://claude.ai/api/mcp/auth_callback#x", "https://evil.claude.ai/api/mcp/auth_callback", "https://claude.ai.evil.example/api/mcp/auth_callback",
    "https://user@claude.ai/api/mcp/auth_callback", "https://claude.ai:443/api/mcp/auth_callback", "https://Claude.ai/api/mcp/auth_callback", "http://claude.ai/api/mcp/auth_callback",
    "https://claude.ai/api/mcp/../mcp/auth_callback", "https://claude.ai//api/mcp/auth_callback", " https://claude.ai/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback\n",
    "https://chatgpt.com/connector/oauth/", "https://chatgpt.com/connector/oauth/a/b", "https://chatgpt.com/connector/oauth/" + "a".repeat(65), "https://chatgpt.com/connector/oauth/%2e%2e",
    "https://localhost:8080/callback", "http://localhost:8080/other", "http://localhost/callback", "http://localhost:0/callback", "http://localhost:65536/callback", "http://localhost:08080/callback",
    "http://127.0.0.2:8080/callback", "http://[::2]:8080/callback", "http://evil.example:8080/callback", "javascript:alert(1)", "data:text/html,x", "",
  ];
  for (const uri of bad) {
    assert.equal(redirectIdentity(uri), null, uri);
    const r = await register({ redirect_uris: [uri] }, { ...HOST, "x-forwarded-for": `198.51.100.${bad.indexOf(uri)}` });
    assert.equal(r.status, 400, uri);
    assert.equal((await r.json()).error, "invalid_redirect_uri", uri);
  }
  assert.equal(await db.prisma.oAuthClient.count(), 0);
  // The allowed ones, exactly.
  for (const [uri, who] of [[CLAUDE, "claude.ai"], ["https://chatgpt.com/connector_platform_oauth_redirect", "chatgpt.com"], ["https://chatgpt.com/connector/oauth/abc_DEF-123", "chatgpt.com"], ["http://localhost:53682/callback", "loopback"], ["http://127.0.0.1:1/callback", "loopback"], ["http://[::1]:65535/callback", "loopback"]]) assert.equal(redirectIdentity(uri), who, uri);
  // Port only varies on loopback, at /authorize (RFC 8252 §7.3): same host, same path.
  assert.equal(sameRedirect("http://localhost:1234/callback", "http://localhost:5678/callback"), true);
  assert.equal(sameRedirect("http://localhost:1234/callback", "http://127.0.0.1:1234/callback"), false);
  assert.equal(sameRedirect(CLAUDE, `${CLAUDE}/`), false);
  assert.equal(sameRedirect("https://chatgpt.com/connector/oauth/a", "https://chatgpt.com/connector/oauth/b"), false);
});

test("register: metadata limits (6 redirects, mixed destinations, confidential client, other grant types, other scope, long name, big body, wrong type, not JSON)", async () => {
  await on();
  const cases = [
    [{ redirect_uris: Array.from({ length: 6 }, (_, i) => `http://localhost:${1000 + i}/callback`) }, 400, "invalid_redirect_uri"],
    [{ redirect_uris: [CLAUDE, "http://localhost:1000/callback"] }, 400, "invalid_redirect_uri"],
    [{ redirect_uris: [] }, 400, "invalid_redirect_uri"],
    [{ redirect_uris: CLAUDE }, 400, "invalid_redirect_uri"],
    [{ redirect_uris: [CLAUDE], token_endpoint_auth_method: "client_secret_basic" }, 400, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], grant_types: ["client_credentials"] }, 400, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], grant_types: ["refresh_token"] }, 400, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], response_types: ["token"] }, 400, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], scope: "mcp:read admin" }, 400, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], client_name: "x".repeat(201) }, 400, "invalid_client_metadata"],
    [[{ redirect_uris: [CLAUDE] }], 400, "invalid_client_metadata"],
    ["{not json", 400, "invalid_client_metadata"],
    [JSON.stringify({ redirect_uris: [CLAUDE], pad: "x".repeat(9000) }), 413, "invalid_client_metadata"],
  ];
  let i = 0;
  for (const [body, status, error] of cases) {
    const r = await register(body, { ...HOST, "x-forwarded-for": `198.51.100.${i++}` });
    assert.equal(r.status, status, JSON.stringify(body).slice(0, 80));
    assert.equal((await r.json()).error, error);
  }
  const wrongType = await H.registerEndpoint(new Request("http://127.0.0.1:3000/api/oauth/register", { method: "POST", headers: { ...HOST, "content-type": "text/plain" }, body: JSON.stringify({ redirect_uris: [CLAUDE] }) }));
  assert.equal(wrongType.status, 400);
  const long = await register({ redirect_uris: [CLAUDE], client_name: "Nom ".repeat(40) });
  assert.equal((await long.json()).client_name.length <= 80, true);
  assert.equal(await db.prisma.oAuthClient.count(), 1);
});

test("register: 60 per hour per address (the right-most untrusted hop), then 429 and ONE journal line; other addresses are not blocked", async () => {
  await on();
  for (let i = 0; i < 60; i++) assert.equal((await register(undefined, { ...HOST, "x-forwarded-for": `10.0.0.${i}, 203.0.113.50` })).status, 201, `n°${i + 1}`);
  for (let i = 0; i < 3; i++) assert.equal((await register(undefined, { ...HOST, "x-forwarded-for": "1.2.3.4, 203.0.113.50" })).status, 429, "a forged first hop changes nothing");
  assert.equal((await register(undefined, { ...HOST, "x-forwarded-for": "203.0.113.51" })).status, 201);
  assert.equal(await db.prisma.auditLog.count({ where: { action: "oauth.limit" } }), 1);
});

test("register: at most 200 clients never approved (the OLDEST is evicted, never a refusal); unapproved after 24 h and idle approved after 90 days are deleted", async () => {
  await on();
  const now = Date.now();
  await db.prisma.oAuthClient.createMany({ data: Array.from({ length: MAX_UNAPPROVED }, (_, i) => ({ id: `old-${String(i).padStart(3, "0")}`, identity: "claude.ai", createdAt: new Date(now - 60_000 * (MAX_UNAPPROVED - i)) })) });
  await db.prisma.oAuthClient.create({ data: { id: "approved-live", identity: "claude.ai", createdAt: new Date(now - 200 * 86_400_000), approvedAt: new Date(now - 100 * 86_400_000) } });
  const r = await register();
  assert.equal(r.status, 201);
  assert.equal(await db.prisma.oAuthClient.count({ where: { approvedAt: null } }), MAX_UNAPPROVED);
  assert.equal(await db.prisma.oAuthClient.findUnique({ where: { id: "old-000" } }), null, "the oldest went");
  assert.equal(await db.prisma.oAuthClient.findUnique({ where: { id: "approved-live" } }), null, "approved 100 days ago, never used, no live grant: deleted");
  assert.equal(await db.prisma.auditLog.count({ where: { action: "oauth.client.evict" } }), 1);
  await db.prisma.oAuthClient.create({ data: { id: "stale", identity: "loopback", createdAt: new Date(now - 25 * 3_600_000) } });
  await registerClient({ identity: "claude.ai", name: "", redirectUris: [CLAUDE], grantTypes: ["authorization_code"], scope: "" });
  assert.equal(await db.prisma.oAuthClient.findUnique({ where: { id: "stale" } }), null);
});

// ── CIMD ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("CIMD: client_id allowed by EXACT address only; anything else is refused with NO network access", async () => {
  let fetched = 0;
  const spy = async () => { fetched++; return new Response("{}", { headers: { "content-type": "application/json" } }); };
  for (const id of ["https://chatgpt.com/oauth/client.json/", "https://chatgpt.com/oauth/client.json?x", "https://chatgpt.com/oauth/client.json#x", "http://chatgpt.com/oauth/client.json", "https://ChatGPT.com/oauth/client.json",
    "https://chatgpt.com/oauth/other.json", "https://chatgpt.com/user-content/client.json", "https://claude.ai/oauth/client.json", "https://evil.example/client.json", "https://169.254.169.254/latest", "https://localhost/x.json", "https://chatgpt.com:443/oauth/client.json"]) {
    assert.equal(C.isAllowedCimd(id), false, id);
    const r = await C.resolveCimdClient(id, spy);
    assert.deepEqual([r.ok, r.error], [false, "invalid_client"], id);
  }
  assert.equal(fetched, 0);
});

test("CIMD: the allowed document is fetched hardened (no redirect followed, 10 KB, JSON, exact client_id, allow-listed redirects), kept, and rate limited", async () => {
  const id = "https://chatgpt.com/oauth/client.json";
  const good = { client_id: id, client_name: "ChatGPT", redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"], token_endpoint_auth_method: "none" };
  const answer = (body, init = {}) => async (url, opts) => {
    assert.equal(url, id);
    assert.equal(opts.redirect, "manual", "never follow a redirect");
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });
  };
  const cases = [
    [answer("", { status: 302, headers: { location: "http://169.254.169.254/" } }), "redirect"],
    [answer("x".repeat(11 * 1024)), "too-large"],
    [answer(good, { headers: { "content-type": "text/html" } }), "type"],
    [answer({ ...good, client_id: "https://chatgpt.com/oauth/client.json/" }), "client-id"],
    [answer({ ...good, redirect_uris: ["https://evil.example/cb"] }), "invalid_redirect_uri"],
    [answer({ ...good, redirect_uris: [CLAUDE] }), "identity"],
    [answer({ ...good, token_endpoint_auth_method: "private_key_jwt" }), "invalid_client_metadata"],
    [async () => { throw new Error("timeout"); }, "unreachable"],
  ];
  for (const [impl, reason] of cases) {
    C.resetCimdCache();
    const r = await C.resolveCimdClient(id, impl, Date.now() + Math.random() * 1e9);
    assert.deepEqual([r.ok, r.reason], [false, reason]);
  }
  C.resetCimdCache();
  const t0 = Date.now() + 10e9;
  const ok = await C.resolveCimdClient(id, answer(good), t0);
  assert.equal(ok.ok, true);
  assert.equal(ok.client.identity, "chatgpt.com");
  let again = 0;
  await C.resolveCimdClient(id, async () => { again++; return new Response("{}"); }, t0 + 1000);
  assert.equal(again, 0, "kept one hour");
  C.resetCimdCache();
  let n = 0;
  const failing = async () => { n++; throw new Error("down"); };
  for (let i = 0; i < 15; i++) { C.resetCimdCache(); await C.resolveCimdClient(id, failing, t0 + 120_000 + i); }
  assert.equal(n, 10, "10 fetches per minute per document");
});

// ── Token and revocation: nothing is issued ────────────────────────────────────────────────────────────────────────────────

test("/token: an unknown code or refresh token, another grant type, a repeated parameter or JSON: refused, nothing generated, the tables stay empty", async () => {
  await on();
  const before = await db.prisma.apiToken.count();
  const reg = await (await register({ redirect_uris: [CLAUDE], grant_types: ["authorization_code", "refresh_token"] })).json();
  const ask = async (params, headers = HOST) => { const r = await H.tokenEndpoint(postForm("/api/oauth/token", params, headers)); return [r.status, await r.json(), r]; };
  for (const params of [
    { grant_type: "authorization_code", code: "abc", code_verifier: "x".repeat(43), redirect_uri: CLAUDE, client_id: reg.client_id, resource: `${SITE}/api/mcp` },
    { grant_type: "refresh_token", refresh_token: `vir_${"B".repeat(43)}`, client_id: reg.client_id },
  ]) {
    const [status, body, r] = await ask(params);
    assert.equal(status, 400);
    assert.equal(body.error, "invalid_grant");
    assert.equal(body.access_token, undefined);
    assert.equal(body.refresh_token, undefined);
    assert.equal(r.headers.get("cache-control"), "no-store");
  }
  assert.equal((await ask({ grant_type: "client_credentials" }))[1].error, "unsupported_grant_type");
  assert.equal((await ask({ grant_type: "password", username: "a", password: "b" }))[1].error, "unsupported_grant_type");
  assert.equal((await ask("grant_type=authorization_code&grant_type=refresh_token"))[1].error, "invalid_request", "a repeated parameter");
  const json = await H.tokenEndpoint(postJson("/api/oauth/token", { grant_type: "authorization_code" }));
  assert.equal((await json.json()).error, "invalid_request", "form-urlencoded only");
  assert.deepEqual(await oauthRowsEmpty(), [0, 0, 0, 0, 0]);
  assert.equal(await db.prisma.apiToken.count(), before);
  // The journal: one throttled line per address and kind, never the code, the verifier or a token.
  const lines = await db.prisma.auditLog.findMany({ where: { action: "oauth.token.refused" } });
  assert.equal(lines.length, 2);
  assert.doesNotMatch(JSON.stringify(await db.prisma.auditLog.findMany()), /abc|xxxx|BBBB|vir_|code_verifier/);
});

test("(part 2) OAuth tokens and rows are made in ONE place each: tokens and grants in grants.ts, codes in flow.ts; nowhere else in src/", () => {
  const files = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name)) files.push(p.split(path.sep).join("/")); } };
  walk("src");
  const makers = files.filter((f) => /`vi[or]_\$\{(?!MASK\})|["']vi[or]_["']\s*\+/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(makers, ["src/core/oauth/grants.ts"], "only grants.ts builds a vio_ or vir_ value");
  const writers = files.filter((f) => /\boAuth(?:Code|Grant|AccessToken|RefreshToken)\.(?:create|createMany|upsert)\(/.test(fs.readFileSync(f, "utf8"))).sort();
  assert.deepEqual(writers, ["src/core/oauth/flow.ts", "src/core/oauth/grants.ts"]);
});

test("/revoke: 200 for an unknown token or another client's; a refresh token of the same client removes the whole access (grant, tokens, access row, pending requests)", async () => {
  await on();
  const owner = await db.prisma.user.create({ data: { email: "camille@example.org", name: "Camille", role: "owner", passwordHash: "h" } });
  const grantId = "g_abcdefghijklmnop";
  const apiTokenId = await T.createGrantAccessRow({ grantId, clientId: "client-a", identity: "claude.ai", ownerId: owner.id, ownerName: "Camille", scope: "write", grants: {}, createdBy: owner.email });
  // Rows of part 2, written by hand (the code of this part never writes them).
  const sha = (await import("node:crypto")).createHash;
  const hash = (v) => sha("sha256").update(v).digest("hex");
  const refresh = `vir_${"r".repeat(43)}`, access = `vio_${"a".repeat(43)}`;
  await db.prisma.oAuthGrant.create({ data: { id: grantId, clientId: "client-a", apiTokenId, userId: owner.id, identity: "claude.ai", resource: `${SITE}/api/mcp`, scope: "mcp:write", absoluteExpiresAt: new Date(Date.now() + 86_400_000) } });
  await db.prisma.oAuthRefreshToken.create({ data: { hash: hash(refresh), grantId, resource: `${SITE}/api/mcp`, scope: "mcp:write", expiresAt: new Date(Date.now() + 86_400_000) } });
  await db.prisma.oAuthAccessToken.create({ data: { hash: hash(access), grantId, apiTokenId, resource: `${SITE}/api/mcp`, scope: "mcp:write", expiresAt: new Date(Date.now() + 3_600_000) } });
  await createRequest({ action: "module_install", plan: { module: "x" }, tokenId: apiTokenId, tokenName: "n", ownerId: owner.id });
  const revoke = (params) => H.revokeEndpoint(postForm("/api/oauth/revoke", params));
  assert.equal((await revoke({ token: `vir_${"z".repeat(43)}`, client_id: "client-a" })).status, 200, "unknown");
  assert.equal((await revoke({ token: refresh, client_id: "client-b" })).status, 200, "another client");
  assert.equal((await db.prisma.oAuthGrant.findUnique({ where: { id: grantId } })).revokedAt, null, "another client's token is ignored");
  assert.equal((await revoke({ token: refresh })).status, 200, "no client_id: nothing");
  assert.equal((await db.prisma.oAuthGrant.findUnique({ where: { id: grantId } })).revokedAt, null);
  assert.equal((await revoke({})).status, 400);
  assert.equal((await revoke({ token: refresh, client_id: "client-a" })).status, 200);
  assert.ok((await db.prisma.oAuthGrant.findUnique({ where: { id: grantId } })).revokedAt);
  assert.ok((await db.prisma.apiToken.findUnique({ where: { id: apiTokenId } })).revokedAt);
  assert.equal(await db.prisma.oAuthAccessToken.count({ where: { revokedAt: null } }), 0);
  assert.equal((await listRequests()).find((r) => r.tokenId === apiTokenId).status, "expired");
});

// ── The access row of a grant (the blocker of the review: never a key) ─────────────────────────────────────────────────────

test("grant access row: kind oauth, a thrown-away hash, never found by value nor by address; named identity + owner + short grant id; counts only while OAuth is on and the grant lives", async () => {
  const owner = await db.prisma.user.create({ data: { email: "camille@example.org", name: "Camille", role: "owner", passwordHash: "h" } });
  const mk = (grantId) => T.createGrantAccessRow({ grantId, clientId: "c", identity: "claude.ai", ownerId: owner.id, ownerName: "Camille", scope: "read", grants: {}, createdBy: owner.email });
  const id1 = await mk("Gr4nt0000001aaaa");
  const id2 = await mk("Gr4nt0000001bbbb");
  const [r1, r2] = await Promise.all([id1, id2].map((id) => db.prisma.apiToken.findUnique({ where: { id } })));
  assert.equal(r1.kind, "oauth");
  assert.equal(r1.grantId, "Gr4nt0000001aaaa");
  assert.equal(r1.coarseCeiling, false);
  assert.equal(r1.name, "claude.ai · Camille · Gr4nt000");
  assert.notEqual(r1.name, r2.name, "the same 8 first characters: the second name is made unique, never shared");
  assert.match(r1.hash, /^[0-9a-f]{64}$/);
  // Even a value whose hash IS the row's (impossible in real life: forced here) is refused, by header and by address.
  const forced = `vit_${"Q".repeat(43)}`;
  await db.prisma.$executeRawUnsafe(`UPDATE "ApiToken" SET "hash" = ? WHERE "id" = ?`, (await import("node:crypto")).createHash("sha256").update(forced).digest("hex"), id1);
  await T.setUrlAccess(id1, true);
  assert.equal(await T.authenticateHeaders(new Headers({ authorization: `Bearer ${forced}` })), null);
  assert.equal(await T.authenticateByUrl(forced), null);
  // getTokenGrants: null while OAuth is off, or without a live grant.
  assert.equal(await T.getTokenGrants(id1), null, "OAuth off");
  await on();
  assert.equal(await T.getTokenGrants(id1), null, "no grant row");
  await db.prisma.oAuthGrant.create({ data: { id: "Gr4nt0000001aaaa", clientId: "c", apiTokenId: id1, userId: owner.id, identity: "claude.ai", resource: `${SITE}/api/mcp`, scope: "mcp:read", absoluteExpiresAt: new Date(Date.now() + 86_400_000) } });
  assert.ok(await T.getTokenGrants(id1), "OAuth on, live grant");
  await S.setOAuthEnabled(false);
  assert.equal(await T.getTokenGrants(id1), null, "switched off: refused at the next read");
  await on();
  await T.revokeToken(id1);
  assert.ok((await db.prisma.oAuthGrant.findUnique({ where: { id: "Gr4nt0000001aaaa" } })).revokedAt, "revoking the row revokes its grant");
  assert.equal(await T.getTokenGrants(id1), null);
});

test("no write of `hash` on ApiToken outside creation (createToken, createGrantAccessRow): no code can turn an OAuth row into a key", () => {
  const files = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx|mjs|js)$/.test(e.name)) files.push(p.split(path.sep).join("/")); } };
  walk("src"); walk("scripts");
  const writes = [];
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
    for (const m of text.matchAll(/apiToken\s*\.\s*(create|createMany|update|updateMany|upsert)\s*\(/g)) {
      // The argument of the call, up to its closing parenthesis.
      let depth = 0, end = m.index + m[0].length - 1;
      for (; end < text.length; end++) { if (text[end] === "(") depth++; else if (text[end] === ")" && --depth === 0) break; }
      if (/\bhash\b/.test(text.slice(m.index, end))) writes.push(`${f}:${m[1]}`);
    }
    if (/UPDATE\s+["'`]?ApiToken["'`]?[\s\S]{0,200}\bhash\b/i.test(text)) writes.push(`${f}:raw SQL`);
  }
  assert.deepEqual(writes, ["src/core/services/mcp/tokens.ts:create", "src/core/services/mcp/tokens.ts:create"]);
  const tokens = fs.readFileSync("src/core/services/mcp/tokens.ts", "utf8");
  assert.match(tokens, /export async function createToken\([\s\S]*?prisma\.apiToken\.create\(\{ data: \{ name: name\.slice\(0, 80\), hash: hashOf\(token\)/);
  assert.match(tokens, /export async function createGrantAccessRow\([\s\S]*?const thrownAway = crypto\.randomBytes\(32\);[\s\S]*?prisma\.apiToken\.create\(/);
});

// ── Emergency exit: on the site (restore) and over SSH (before a downgrade) ───────────────────────────────────────────────

async function scene() {
  const owner = await db.prisma.user.create({ data: { email: "camille@example.org", name: "Camille", role: "owner", passwordHash: "h" } });
  const key = await T.createToken("Clé de Camille", "write", owner.email, { ownerId: owner.id });
  const keyId = await T.findTokenId(key);
  const oauthId = await T.createGrantAccessRow({ grantId: "grantforexit00001", clientId: "c", identity: "chatgpt.com", ownerId: owner.id, ownerName: "Camille", scope: "write", grants: {}, createdBy: owner.email });
  await db.prisma.oAuthClient.create({ data: { id: "c", identity: "chatgpt.com", approvedAt: new Date() } });
  await db.prisma.oAuthGrant.create({ data: { id: "grantforexit00001", clientId: "c", apiTokenId: oauthId, userId: owner.id, identity: "chatgpt.com", resource: `${SITE}/api/mcp`, scope: "mcp:write", absoluteExpiresAt: new Date(Date.now() + 86_400_000) } });
  await createRequest({ action: "module_install", plan: { module: "a" }, tokenId: keyId, tokenName: "k", ownerId: owner.id });
  await createRequest({ action: "module_install", plan: { module: "b" }, tokenId: oauthId, tokenName: "o", ownerId: owner.id });
  await on();
  return { key, keyId, oauthId };
}
async function afterExit({ key, keyId, oauthId }) {
  assert.equal(await getSetting("oauth.enabled"), false);
  assert.ok((await db.prisma.apiToken.findUnique({ where: { id: oauthId } })).revokedAt, "the OAuth row is revoked");
  const k = await db.prisma.apiToken.findUnique({ where: { id: keyId } });
  assert.equal(k.revokedAt, null, "the key is untouched");
  assert.ok(await T.authenticateHeaders(new Headers({ authorization: `Bearer ${key}` })), "and still works");
  const reqs = await listRequests();
  assert.equal(reqs.find((r) => r.tokenId === oauthId).status, "expired", "the OAuth access's pending request expired");
  assert.equal(reqs.find((r) => r.tokenId === keyId).status, "pending", "the key's request is kept");
  assert.deepEqual([await db.prisma.oAuthClient.count(), await db.prisma.oAuthGrant.count()], [0, 0]);
}

test("emergency exit on the site (restore of a backup): OAuth off, OAuth accesses revoked with their requests, tables emptied, keys untouched", async () => {
  const s = await scene();
  const r = await revokeAllOAuth("camille@example.org");
  assert.deepEqual(r, { accesses: 1, wasOn: true });
  await afterExit(s);
  assert.equal(await db.prisma.auditLog.count({ where: { action: "oauth.reset" } }), 1);
});

test("restore: the OAuth reset runs after a restore (switch back off, accesses removed) and its failure is in the report, never swallowed", async () => {
  const { resetOAuthAfterRestore } = await import("@/core/backup/restore");
  const s = await scene();   // the switch is on and one OAuth access exists, as a backup carrying oauth.enabled would leave it
  assert.equal(await S.oauthSwitchedOn(), true);
  const ok = { failed: [] };
  await resetOAuthAfterRestore(ok, "camille@example.org");
  assert.deepEqual(ok.failed, [], "nothing to report when it works");
  assert.equal(await S.oauthSwitchedOn(), false, "the switch is back off");
  await afterExit(s);
  const bad = { failed: [] };
  const seen = console.error; console.error = () => {};
  try { await resetOAuthAfterRestore(bad, "camille@example.org", async () => { throw new Error("db down"); }); } finally { console.error = seen; }
  assert.deepEqual(bad.failed.map((f) => [f.id, f.note]), [["core.oauthReset", "oauthResetFailed"]], "the failure is in the report");
});

test("register journal: a site-wide hourly cap too (many addresses cannot grow the never-purged journal), the clients are still all written", async () => {
  await S.setOAuthEnabled(true);
  const { LIMITS } = await import("@/core/oauth/limits");
  const n = LIMITS.registerJournal.max + 5;
  for (let i = 0; i < n; i++) assert.equal((await register({ redirect_uris: [CLAUDE], client_name: `C${i}` }, { ...HOST, "x-forwarded-for": `203.0.113.${i + 1}` })).status, 201);
  assert.equal(await db.prisma.oAuthClient.count() >= LIMITS.registerJournal.max, true);
  assert.equal(await db.prisma.auditLog.count({ where: { action: "oauth.client.register" } }) <= LIMITS.registerJournal.max, true, "never more lines than the cap");
});

test("register journal: one line per address and window (the base journal is never purged, so an anonymous visitor cannot grow it), the clients are still all written", async () => {
  await S.setOAuthEnabled(true);
  for (let i = 0; i < 5; i++) assert.equal((await register({ redirect_uris: [CLAUDE], client_name: `Claude ${i}` })).status, 201);
  assert.equal(await db.prisma.oAuthClient.count(), 5);
  assert.equal(await db.prisma.auditLog.count({ where: { action: "oauth.client.register" } }), 1);
});

test("emergency exit over SSH (scripts/oauth-revoke.mjs revoke-all), to run before any downgrade: same result, idempotent", async () => {
  const s = await scene();
  const out = [];
  assert.equal(await oauthRevoke(["status"], { prisma: db.prisma, out: (l) => out.push(l) }), 0);
  assert.match(out[0], /OAuth: on\. OAuth accesses in use: 1\. Applications known: 1\./);
  assert.equal(await oauthRevoke(["revoke-all"], { prisma: db.prisma, out: (l) => out.push(l) }), 0);
  (await import("@/core/settings")).resetSettingsCache();
  await afterExit(s);
  assert.equal(await oauthRevoke(["revoke-all"], { prisma: db.prisma, out: (l) => out.push(l) }), 0);
  assert.match(out.at(-2), /OAuth accesses revoked: 0\. Pending requests expired: 0\./);
  assert.equal(await oauthRevoke(["nope"], { prisma: db.prisma, out: () => {} }), 1);
});

test("secrets: OAuth tokens and parameters are masked in everything shown to an AI", () => {
  const text = redactSecrets(`Bearer-less vio_${"a".repeat(30)} and vir_${"b".repeat(30)} code=abc123&code_verifier=xyz&state=ok refresh_token=r1`);
  assert.doesNotMatch(text, /aaaaaa|bbbbbb|abc123|xyz|r1\b/);
  assert.match(text, /state=ok/);
});

test("route files only delegate to src/core/oauth/http.ts (what the tests above call is what the site serves)", () => {
  const routes = {
    "src/app/.well-known/oauth-protected-resource/route.ts": "protectedResourceMetadata",
    "src/app/.well-known/oauth-protected-resource/api/mcp/route.ts": "protectedResourceMetadata",
    "src/app/.well-known/oauth-authorization-server/route.ts": "authorizationServerMetadata",
    "src/app/api/oauth/register/route.ts": "registerEndpoint",
    "src/app/api/oauth/token/route.ts": "tokenEndpoint",
    "src/app/api/oauth/revoke/route.ts": "revokeEndpoint",
  };
  for (const [file, fn] of Object.entries(routes)) {
    const text = fs.readFileSync(file, "utf8");
    assert.match(text, new RegExp(`return ${fn}\\(request\\);`), file);
    assert.match(text, /export const dynamic = "force-dynamic";/, file);
  }
});
