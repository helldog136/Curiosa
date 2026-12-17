// T-022, part 2 of OAuth for AI assistants: the armed window, /authorize, the approval, /token (code + PKCE S256, refresh with rotation), /revoke, the OAuth access
// check on /api/mcp, the life cycle, and the conditions C1–C7 of the design review (note §18). Every security proof of the brief has a test here; the existing accesses
// (keys, secret addresses) are proven unchanged here and in oauth-existing-access.test.mjs.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

const db = await useTestDb();
const SITE = "https://site.example";
process.env.SITE_URL = SITE;
const H = await import("@/core/oauth/http");
const F = await import("@/core/oauth/flow");
const G = await import("@/core/oauth/grants");
const T = await import("@/core/services/mcp/tokens");
const A = await import("@/core/services/mcp/access");
const S = await import("@/core/services/mcp/oauthSwitch");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const { setSetting } = await import("@/core/settings");
const { resetOAuthLimits } = await import("@/core/oauth/limits");
const { resetOAuthJournalThrottle } = await import("@/core/oauth/journal");
const C = await import("@/core/oauth/cimd");
const { revokeAllOAuth } = await import("@/core/oauth/revoke");
const { getApprovalMode } = await import("@/core/maintenance/settings");
const { setPersonalPolicy, setPersonOverride } = await import("@/core/personalAi/policy");
const P = await import("@/core/personalAi/service");
const { revokeSessions } = await import("@/core/auth/sessions");
const { listMcpToolCatalogue } = await import("@/core/platform");
const { PROFILE_EXCLUDED } = await import("@/core/services/mcp/profiles");

const PASSWORD = "correct horse battery staple";
const HASH = await bcrypt.hash(PASSWORD, 4);
const LOOP = "http://127.0.0.1:43123/callback";
const HOST = { host: "site.example", "x-forwarded-for": "203.0.113.7" };
const RESOURCE = `${SITE}/api/mcp`;

beforeEach(async () => {
  await db.reset();
  process.env.SITE_URL = SITE;
  resetOAuthLimits();
  resetOAuthJournalThrottle();
  T.resetRateLimits();
  P.resetPersonalPasswordLimits();
  C.resetCimdCache();
});
after(() => db.close());

const on = () => S.setOAuthEnabled(true);
const sha = (v) => crypto.createHash("sha256").update(v).digest("hex");
const pkce = () => { const verifier = crypto.randomBytes(32).toString("base64url"); return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") }; };
const person = (email = "camille@example.org", role = "owner", name = "Camille") => db.prisma.user.create({ data: { email, name, role, passwordHash: HASH } });
const sv = async (u) => (await db.prisma.user.findUnique({ where: { id: u.id } })).sessionVersion;
const postForm = (p, params, headers = HOST) => new Request(`http://127.0.0.1:3000${p}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(params).toString() });
const token = (params, headers) => H.tokenEndpoint(postForm("/api/oauth/token", params, headers));
const revoke = (params) => H.revokeEndpoint(postForm("/api/oauth/revoke", params));
const tools = async () => [
  { name: "lire", title: "Lire", description: "d", readOnly: true, default: true, destructive: false, requires: { none: true }, input: { type: "object", properties: {} }, source: "core", call: async () => ({ ok: 1 }) },
];
const mcp = (headers = {}, url = "http://127.0.0.1:3000/api/mcp") => handleMcpRequest(new Request(url, { method: "POST", headers: { "content-type": "application/json", host: "site.example", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }), tools);
const bearer = (v) => ({ authorization: `Bearer ${v}` });

async function registerLoopback() {
  const r = await H.registerEndpoint(new Request("http://127.0.0.1:3000/api/oauth/register", { method: "POST", headers: { "content-type": "application/json", ...HOST }, body: JSON.stringify({ redirect_uris: [LOOP], client_name: "Claude Code", grant_types: ["authorization_code", "refresh_token"] }) }));
  assert.equal(r.status, 201);
  return (await r.json()).client_id;
}

async function arm(user, identity = "loopback", password = PASSWORD) {
  const r = await F.armWindow({ userId: user.id, sessionVersion: await sv(user), identity, password });
  assert.ok(r.ok, `arm: ${r.reason}`);
  return r.cookie;
}

function authorizeUrl(clientId, challenge, over = {}) {
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: LOOP, code_challenge: challenge, code_challenge_method: "S256", state: "st-123", resource: RESOURCE, scope: "mcp:read", ...over });
  for (const [k, v] of Object.entries(over)) if (v === null) q.delete(k);
  return `/api/oauth/authorize?${q}`;
}
async function authorize(url, cookie, headers = HOST) {
  const r = await H.authorizeAnswer(new Request(`http://127.0.0.1:3000${url}`, { headers: { ...headers, ...(cookie ? { cookie: `other=1; ${F.ARM_COOKIE}=${cookie}` } : {}) } }));
  return { r, location: r.headers.get("location") ?? "" };
}

/** The whole happy path up to the code. */
async function approvedCode(user, { level, days, clientId } = {}) {
  await on();
  clientId ??= await registerLoopback();
  const cookie = await arm(user);
  const { verifier, challenge } = pkce();
  const { location } = await authorize(authorizeUrl(clientId, challenge), cookie);
  const req = new URL(location).searchParams.get("req");
  assert.ok(req, location);
  const pending = await F.pendingApproval({ userId: user.id, sessionVersion: await sv(user), cookie, requestId: req });
  assert.ok(pending.ok);
  const d = await F.decideRequest({ userId: user.id, sessionVersion: await sv(user), cookie, requestId: req, csrf: pending.view.csrf, allow: true, level, days });
  assert.ok(d.ok, d.reason);
  const back = new URL(d.redirect);
  return { clientId, verifier, code: back.searchParams.get("code"), back, cookie, req };
}
async function connected(user, opts) {
  const c = await approvedCode(user, opts);
  const r = await token({ grant_type: "authorization_code", code: c.code, redirect_uri: LOOP, client_id: c.clientId, code_verifier: c.verifier, resource: RESOURCE });
  assert.equal(r.status, 200);
  return { ...c, tokens: await r.json() };
}

// ── The whole path ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test("full path: arm → authorize → approve → code (state, iss) → token (vio_ 1 h, vir_) → /api/mcp → revoke; only hashes stored; journal names the assistant and the person", async () => {
  const u = await person();
  const { back, clientId, tokens: tk } = await connected(u);
  assert.equal(back.origin + back.pathname, LOOP);
  assert.equal(back.searchParams.get("state"), "st-123");
  assert.equal(back.searchParams.get("iss"), SITE, "RFC 9207");
  assert.match(tk.access_token, /^vio_[A-Za-z0-9_-]{43}$/);
  assert.match(tk.refresh_token, /^vir_[A-Za-z0-9_-]{43}$/);
  assert.equal(tk.token_type, "Bearer");
  assert.equal(tk.expires_in, 3600);
  assert.equal(tk.scope, "mcp:read", "C1: read by default");
  // Only hashes in the database; nothing in clear anywhere.
  const dump = JSON.stringify([await db.prisma.oAuthAccessToken.findMany(), await db.prisma.oAuthRefreshToken.findMany(), await db.prisma.oAuthCode.findMany(), await db.prisma.auditLog.findMany()]);
  for (const secret of [tk.access_token, tk.refresh_token, back.searchParams.get("code")]) assert.ok(!dump.includes(secret), "a token or code in clear in the database or the journal");
  assert.equal((await db.prisma.oAuthAccessToken.findFirst()).hash, sha(tk.access_token));
  // One access row per grant, kind oauth, owned by the person.
  const row = await db.prisma.apiToken.findFirst({ where: { kind: "oauth" } });
  assert.equal(row.ownerId, u.id);
  assert.equal(row.scope, "read");
  assert.equal(row.coarseCeiling, false);
  const grant = await db.prisma.oAuthGrant.findFirst();
  assert.equal(grant.apiTokenId, row.id);
  assert.equal(grant.resource, RESOURCE);
  assert.ok(Math.abs(grant.absoluteExpiresAt.getTime() - Date.now() - 90 * 86_400_000) < 60_000, "90 days by default");
  // /api/mcp
  const r = await mcp(bearer(tk.access_token));
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).result.tools.map((t) => t.name), ["lire"]);
  // Journal
  const lines = await db.prisma.auditLog.findMany({ orderBy: { id: "asc" } });
  const actions = lines.map((l) => l.action);
  for (const a of ["oauth.arm", "oauth.approve", "oauth.grant"]) assert.ok(actions.includes(a), a);
  assert.match(lines.find((l) => l.action === "oauth.grant").target, /^assistant a program on this computer, for Camille: connected \(level read, ends in 90 days\)$/);
  // /revoke the refresh token → the whole access goes; the access token answers 401 at once.
  assert.equal((await revoke({ token: tk.refresh_token, client_id: clientId })).status, 200);
  assert.equal((await mcp(bearer(tk.access_token))).status, 401);
  assert.ok((await db.prisma.apiToken.findUnique({ where: { id: row.id } })).revokedAt);
});

// ── C1, C2, C5: what a consent gives ──────────────────────────────────────────────────────────────────────────────────────

test("C1: 'read' unless the person picks more; a level above what the person can do is refused; the screen uses the SAME selector as a new access, 'read' preselected", async () => {
  const editor = await person("lune@example.org", "editor", "Lune");
  await db.prisma.user.update({ where: { id: editor.id }, data: { personalAi: "allow" } });
  assert.deepEqual(await P.levelsFor(editor.id), ["read", "assistant"]);
  await on();
  const clientId = await registerLoopback();
  const cookie = await arm(editor);
  const { challenge } = pkce();
  const req = new URL((await authorize(authorizeUrl(clientId, challenge), cookie)).location).searchParams.get("req");
  const pending = await F.pendingApproval({ userId: editor.id, sessionVersion: await sv(editor), cookie, requestId: req });
  assert.deepEqual(pending.view.levels, ["read", "assistant"], "the levels of levelsFor");
  const d = await F.decideRequest({ userId: editor.id, sessionVersion: await sv(editor), cookie, requestId: req, csrf: pending.view.csrf, allow: true, level: "maintenance" });
  assert.deepEqual(d, { ok: false, reason: "not_allowed" });
  // (part 3) the screen lives in ApprovalView.tsx; each level carries its description in a "?" (consent review §21 a)
  const page = fs.readFileSync("src/app/admin/(panel)/account/connect/ApprovalView.tsx", "utf8");
  // (T-095 part 7) the « ? » of a level also lists the areas and levels it gives
  assert.match(page, /const levelOptions = view\.levels\.map\(\(l\) => \(\{ value: l, label: t\(`myai\.level\.\$\{l\}`\), tip: \[t\(`connect\.level\.\$\{l\}`\), areas\[l\] \? t\(PRESET_TIP_KEY/);
  assert.match(page, /<Segmented label=\{t\("myai\.level"\)\} name="level" options=\{levelOptions\} defaultValue="read" \/>/);
  assert.match(fs.readFileSync("src/app/admin/(panel)/account/connect/page.tsx", "utf8"), /<ApprovalView /);
  assert.match(fs.readFileSync("src/components/admin/MyAccesses.tsx", "utf8"), /<Segmented label=\{labels\.level\} name="level" options=\{levels\} defaultValue="read" \/>/, "the same control as creating an access");
  assert.doesNotMatch(page, /grants|checkbox/i, "never tool by tool at consent");
  // An explicit higher level.
  const u = await person();
  const { tokens: tk } = await connected(u, { level: "assistant", days: "30" });
  assert.equal(tk.scope, "mcp:read mcp:write");
  const g = await db.prisma.oAuthGrant.findFirst({ where: { userId: u.id } });
  assert.ok(Math.abs(g.absoluteExpiresAt.getTime() - Date.now() - 30 * 86_400_000) < 60_000, "30 days chosen");
});

test("C2: a new OAuth access is ALWAYS 'ask me first', even when the site allows 'act without asking'; nothing in the approval path can set 'direct'", async () => {
  await setPersonalPolicy({ allowDirect: true });
  const u = await person();
  await connected(u, { level: "assistant" });
  const row = await db.prisma.apiToken.findFirst({ where: { kind: "oauth" } });
  assert.equal(await getApprovalMode(row.id), "human");
  for (const f of ["src/core/oauth/flow.ts", "src/core/oauth/grants.ts", "src/app/admin/(panel)/account/connect/actions.ts", "src/app/admin/(panel)/account/connect/page.tsx"]) {
    assert.doesNotMatch(fs.readFileSync(f, "utf8"), /setApprovalMode\([^)]*"direct"|setOwnPersonalApproval/, f);
  }
});

test("C5: a consent never gives a right outside its level (the rights are exactly those of a new key of that level; no 'excluded' tool)", async () => {
  const u = await person();
  for (const level of ["read", "assistant", "maintenance"]) {
    await db.prisma.oAuthArm.deleteMany({});
    await connected(u, { level });
    const row = await db.prisma.apiToken.findFirst({ where: { kind: "oauth" }, orderBy: { createdAt: "desc" } });
    const expected = await P.personalLevelGrants(u.id, level);
    assert.equal(row.scope, expected.scope, level);
    assert.deepEqual(JSON.parse(row.grants), expected.grants, level);
    // (T-095 part 7) Born by area, with the levels of a new key of that level.
    assert.ok(expected.categoryLevels, level);
    assert.equal(row.categoryLevels, JSON.stringify(Object.fromEntries(Object.entries(expected.categoryLevels))), level);
    const catalogue = await listMcpToolCatalogue();
    const token = { scope: row.scope, grants: JSON.parse(row.grants), categoryLevels: expected.categoryLevels };
    const granted = catalogue.filter((t) => A.grantedInModel(t, token) && A.withinCeiling(t, row.scope));
    for (const t of granted) assert.ok(!Object.hasOwn(PROFILE_EXCLUDED, t.name), `${level}: ${t.name} is excluded from every profile`);
  }
});

// ── C3: the armed window ───────────────────────────────────────────────────────────────────────────────────────────────────

test("C3: /authorize is refused without a window, with an expired one, a used one, another browser's, or for another assistant than the one chosen", async () => {
  const u = await person();
  await on();
  const clientId = await registerLoopback();
  const { challenge } = pkce();
  const url = authorizeUrl(clientId, challenge);
  const page = (loc) => (loc.startsWith(`${SITE}/admin/account/connect?`) ? new URL(loc).searchParams.get("error") : `not the site: ${loc}`);
  assert.equal(page((await authorize(url, null)).location), "window", "no window");
  assert.equal(page((await authorize(url, crypto.randomBytes(32).toString("base64url"))).location), "window", "a cookie of no window");
  const wrongId = await arm(u, "claude.ai");
  assert.equal(page((await authorize(url, wrongId)).location), "identity", "window armed for claude.ai, a local program asks");
  const cookie = await arm(u);
  assert.equal(page((await authorize(url, wrongId)).location), "window", "arming again replaced the previous window");
  await db.prisma.oAuthArm.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
  assert.equal(page((await authorize(url, cookie)).location), "window", "expired (10 minutes)");
  const fresh = await arm(u);
  assert.ok((await authorize(url, fresh)).location.includes("req="));
  await db.prisma.oAuthArm.updateMany({ data: { usedAt: new Date() } });
  assert.equal(page((await authorize(url, fresh)).location), "window", "used once");
  const armLines = await db.prisma.auditLog.findMany({ where: { action: "oauth.arm" } });
  assert.equal(armLines.length, 3, "one journal line per arming");
  assert.match(armLines[0].target, /^assistant claude\.ai, for Camille: connection window open for 10 minutes$/);
  assert.equal(armLines[0].actor, "camille@example.org");
});

test("C3: arming needs the password again (limited), a person who may own an access, OAuth on; the window belongs to that person, that session, that browser, and is consumed once", async () => {
  const a = await person();
  const b = await person("lune@example.org", "admin", "Lune");
  const c = await person("etoile@example.org", "admin", "Etoile");
  assert.deepEqual(await F.armWindow({ userId: a.id, sessionVersion: 0, identity: "loopback", password: PASSWORD }), { ok: false, reason: "off" });
  await on();
  assert.deepEqual(await F.armWindow({ userId: a.id, sessionVersion: 0, identity: "loopback", password: "wrong" }), { ok: false, reason: "password" });
  for (let i = 0; i < 4; i++) await F.armWindow({ userId: a.id, sessionVersion: 0, identity: "loopback", password: "wrong" });
  assert.deepEqual(await F.armWindow({ userId: a.id, sessionVersion: 0, identity: "loopback", password: PASSWORD }), { ok: false, reason: "limited" });
  P.resetPersonalPasswordLimits();
  await setPersonOverride(c.id, "deny");
  assert.deepEqual(await F.armWindow({ userId: c.id, sessionVersion: 0, identity: "loopback", password: PASSWORD }), { ok: false, reason: "not_allowed" });
  const clientId = await registerLoopback();
  const cookie = await arm(a);
  const { challenge } = pkce();
  const req = new URL((await authorize(authorizeUrl(clientId, challenge), cookie)).location).searchParams.get("req");
  const as = async (user, over = {}) => F.pendingApproval({ userId: user.id, sessionVersion: await sv(user), cookie, requestId: req, ...over });
  assert.equal((await as(b)).ok, false, "another person, even with the cookie, cannot see it");
  assert.equal((await as(a, { cookie: crypto.randomBytes(32).toString("base64url") })).ok, false, "another browser");
  assert.equal((await as(a, { sessionVersion: (await sv(a)) + 1 })).ok, false, "another session");
  const ok = await as(a);
  assert.ok(ok.ok);
  assert.equal(ok.view.identity, "loopback");
  assert.equal(ok.view.destinationHost, "127.0.0.1", "the destination host is shown");
  assert.equal(ok.view.clientName, "Claude Code", "the name the application gave, second");
  assert.equal(ok.view.firstTime, true);
  const decide = async (user, over = {}) => F.decideRequest({ userId: user.id, sessionVersion: await sv(user), cookie, requestId: req, csrf: ok.view.csrf, allow: true, ...over });
  assert.deepEqual(await decide(b), { ok: false, reason: "window" }, "the person who arms is the person who approves");
  assert.deepEqual(await decide(a, { csrf: "x".repeat(43) }), { ok: false, reason: "csrf" });
  assert.deepEqual(await decide(a, { csrf: undefined }), { ok: false, reason: "csrf" });
  assert.ok((await decide(a)).ok);
  assert.deepEqual(await decide(a), { ok: false, reason: "window" }, "used once");
  // Sign out everywhere closes a window in progress.
  const cookie2 = await arm(a);
  const req2 = new URL((await authorize(authorizeUrl(clientId, pkce().challenge), cookie2)).location).searchParams.get("req");
  await revokeSessions(a.id);
  assert.equal((await F.pendingApproval({ userId: a.id, sessionVersion: await sv(a), cookie: cookie2, requestId: req2 })).ok, false);
});

test("C3: one pending request at a time: a second one replaces the first, which can no longer be approved, and the screen says so", async () => {
  const u = await person();
  await on();
  const clientId = await registerLoopback();
  const cookie = await arm(u);
  const first = new URL((await authorize(authorizeUrl(clientId, pkce().challenge), cookie)).location).searchParams.get("req");
  const second = new URL((await authorize(authorizeUrl(clientId, pkce().challenge, { state: "other" }), cookie)).location).searchParams.get("req");
  assert.notEqual(first, second);
  assert.equal((await F.pendingApproval({ userId: u.id, sessionVersion: await sv(u), cookie, requestId: first })).ok, false);
  const p = await F.pendingApproval({ userId: u.id, sessionVersion: await sv(u), cookie, requestId: second });
  assert.equal(p.view.replaced, 1);
  assert.match(fs.readFileSync("src/app/admin/(panel)/account/connect/ApprovalView.tsx", "utf8"), /view\.replaced > 0 && <Callout tone="warn" role="alert"/);
});

test("refusing: the client gets access_denied with state and iss; no code, no access; the window is used", async () => {
  const u = await person();
  await on();
  const clientId = await registerLoopback();
  const cookie = await arm(u);
  const req = new URL((await authorize(authorizeUrl(clientId, pkce().challenge), cookie)).location).searchParams.get("req");
  const p = await F.pendingApproval({ userId: u.id, sessionVersion: await sv(u), cookie, requestId: req });
  const d = await F.decideRequest({ userId: u.id, sessionVersion: await sv(u), cookie, requestId: req, csrf: p.view.csrf, allow: false });
  const back = new URL(d.redirect);
  assert.equal(back.searchParams.get("error"), "access_denied");
  assert.equal(back.searchParams.get("state"), "st-123");
  assert.equal(back.searchParams.get("iss"), SITE);
  assert.equal(await db.prisma.oAuthCode.count(), 0);
  assert.ok((await db.prisma.auditLog.findMany()).some((l) => l.action === "oauth.refuse"));
});

// ── /authorize: client, redirect, PKCE, resource ───────────────────────────────────────────────────────────────────────────

test("/authorize: a client_id off the list or a hijacked redirect address is NEVER redirected to (error page of this site); PKCE absent or plain and a wrong resource go back as errors", async () => {
  const u = await person();
  await on();
  const clientId = await registerLoopback();
  const cookie = await arm(u);
  const { challenge } = pkce();
  const sitePage = async (url) => { const { r, location } = await authorize(url, cookie); assert.equal(r.status, 303); assert.ok(location.startsWith(`${SITE}/admin/account/connect?error=`), `${url} → ${location}`); return new URL(location).searchParams.get("error"); };
  assert.equal(await sitePage(authorizeUrl("unknown-client", challenge)), "client");
  assert.equal(await sitePage(authorizeUrl("https://evil.example/client.json", challenge)), "client", "a CIMD address off the exact list: no fetch, no redirect");
  for (const bad of ["https://evil.example/callback", "http://127.0.0.1:43123/callbackx", "http://127.0.0.1:43123/callback/../x", "http://127.0.0.1.evil.example:43123/callback", "http://user@127.0.0.1:43123/callback", "http://127.0.0.1:43123/callback#f", "https://127.0.0.1:43123/callback", "http://127.0.0.1:43123/callback?x=1", null]) {
    assert.equal(await sitePage(authorizeUrl(clientId, challenge, { redirect_uri: bad })), "client", String(bad));
  }
  assert.equal(await sitePage(`${authorizeUrl(clientId, challenge)}&state=twice`), "request", "a repeated parameter");
  const toClient = async (over) => { const { location } = await authorize(authorizeUrl(clientId, challenge, over), cookie); const u2 = new URL(location); assert.equal(u2.origin + u2.pathname, LOOP); assert.equal(u2.searchParams.get("state"), over.state ?? "st-123"); return u2.searchParams.get("error"); };
  assert.equal(await toClient({ code_challenge_method: null }), "invalid_request", "PKCE method absent");
  assert.equal(await toClient({ code_challenge_method: "plain" }), "invalid_request", "plain refused");
  assert.equal(await toClient({ code_challenge: null }), "invalid_request", "no challenge");
  assert.equal(await toClient({ code_challenge: "short" }), "invalid_request");
  assert.equal(await toClient({ response_type: "token" }), "unsupported_response_type");
  assert.equal(await toClient({ resource: null }), "invalid_target");
  assert.equal(await toClient({ resource: "https://other.example/api/mcp" }), "invalid_target");
  // The same resource in another spelling is accepted (MCP "Canonical Server URI").
  assert.ok((await authorize(authorizeUrl(clientId, challenge, { resource: "HTTPS://SITE.EXAMPLE/api/mcp/" }), cookie)).location.includes("req="));
  assert.equal(await db.prisma.oAuthCode.count(), 0);
});

test("/authorize: never in a frame, no referrer, never cached; 404 when off and under a forged Host; (part 3) the route answers exactly like the core function", async () => {
  const u = await person();
  await on();
  const clientId = await registerLoopback();
  const cookie = await arm(u);
  const { r } = await authorize(authorizeUrl(clientId, pkce().challenge), cookie);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.equal(r.headers.get("content-security-policy"), "frame-ancestors 'none'");
  assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal((await authorize(authorizeUrl(clientId, pkce().challenge), cookie, { host: "evil.example" })).r.status, 404, "forged Host");
  const viaRoute = await H.authorizeEndpoint(new Request(`http://127.0.0.1:3000${authorizeUrl(clientId, pkce().challenge)}`, { headers: { ...HOST, cookie } }));
  assert.equal(viaRoute.status, 303, "(part 3) the route is the core function: the approval page");
  assert.match(viaRoute.headers.get("location") ?? "", /^https:\/\/site\.example\/admin\/account\/connect\?/);
  assert.equal(viaRoute.headers.get("x-frame-options"), "DENY");
  assert.equal((await H.authorizeEndpoint(new Request(`http://127.0.0.1:3000${authorizeUrl(clientId, pkce().challenge)}`, { headers: { host: "evil.example", cookie } }))).status, 404, "the route: forged Host");
  await S.setOAuthEnabled(false);
  assert.equal((await authorize(authorizeUrl(clientId, pkce().challenge), cookie)).r.status, 404);
  assert.equal((await H.authorizeEndpoint(new Request(`http://127.0.0.1:3000${authorizeUrl(clientId, pkce().challenge)}`, { headers: { ...HOST, cookie } }))).status, 404, "the route: 404 while the owner has not turned it on");
  const config = fs.readFileSync("next.config.mjs", "utf8");
  assert.match(config, /source: "\/admin\/account\/connect", headers: \[\{ key: "X-Frame-Options", value: "DENY" \}, \{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" \}, \{ key: "Referrer-Policy", value: "no-referrer" \}/);
  assert.ok(config.indexOf('source: "/admin/account/connect"') > config.indexOf('value: "SAMEORIGIN"'), "after the general rule, so that DENY wins");
  assert.match(config, /source: "\/api\/oauth\/:path\*", headers: \[\{ key: "X-Frame-Options", value: "DENY" \}, \{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" \}, \{ key: "Referrer-Policy", value: "no-referrer" \}\] \}/, "a route's own header is replaced by the general rule: repeated in the config");
  assert.ok(config.indexOf('source: "/api/oauth/:path*"') > config.indexOf('value: "SAMEORIGIN"'));
});

// ── /token: code ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test("/token code: replay refused AND the access born from it revoked; PKCE verifier wrong/absent, other redirect_uri, other client, expired code, secret sent: refused", async () => {
  const u = await person();
  const c = await approvedCode(u);
  const base = { grant_type: "authorization_code", code: c.code, redirect_uri: LOOP, client_id: c.clientId, code_verifier: c.verifier };
  const err = async (params, headers) => { const r = await token(params, headers); return [r.status, (await r.json()).error]; };
  assert.deepEqual(await err({ ...base, client_secret: "s" }), [401, "invalid_client"]);
  assert.deepEqual(await err(base, { ...HOST, authorization: "Basic eDp5" }), [401, "invalid_client"]);
  assert.deepEqual(await err({ ...base, code_verifier: undefined }), [400, "invalid_request"]);
  const ok = await token(base);
  assert.equal(ok.status, 200);
  const tk = await ok.json();
  assert.equal((await mcp(bearer(tk.access_token))).status, 200);
  assert.deepEqual(await err(base), [400, "invalid_grant"], "replay");
  assert.equal((await mcp(bearer(tk.access_token))).status, 401, "the replay revoked what the code gave");
  assert.ok((await db.prisma.oAuthGrant.findFirst()).revokedAt);
  assert.ok((await db.prisma.auditLog.findMany()).some((l) => l.action === "oauth.code.replay"));
  // One code per case (a code is burnt by any attempt).
  const tryOnce = async (mutate) => { await db.prisma.oAuthArm.deleteMany({}); const k = await approvedCode(u, { clientId: c.clientId }); return err(mutate({ ...base, code: k.code, code_verifier: k.verifier })); };
  assert.deepEqual(await tryOnce((p) => ({ ...p, code_verifier: pkce().verifier })), [400, "invalid_grant"], "wrong verifier");
  assert.deepEqual(await tryOnce((p) => ({ ...p, redirect_uri: "http://127.0.0.1:9999/callback" })), [400, "invalid_grant"], "another redirect_uri (even an allowed one)");
  assert.deepEqual(await tryOnce((p) => ({ ...p, client_id: "another-client" })), [400, "invalid_grant"]);
  assert.deepEqual(await tryOnce((p) => ({ ...p, resource: "https://other.example/api/mcp" })), [400, "invalid_target"]);
  await db.prisma.oAuthArm.deleteMany({});
  const late = await approvedCode(u, { clientId: c.clientId });
  await db.prisma.oAuthCode.updateMany({ where: { usedAt: null }, data: { expiresAt: new Date(Date.now() - 1) } });
  assert.deepEqual(await err({ ...base, code: late.code, code_verifier: late.verifier }), [400, "invalid_grant"], "expired (60 s)");
  assert.equal(await db.prisma.apiToken.count({ where: { kind: "oauth", revokedAt: null } }), 0, "no access from any refused exchange");
});

test("/token: failed exchanges wait per (client, address), never per client alone", async () => {
  await on();
  const clientId = await registerLoopback();
  for (let i = 0; i < 10; i++) assert.equal((await token({ grant_type: "authorization_code", code: "x".repeat(43), redirect_uri: LOOP, client_id: clientId, code_verifier: "v".repeat(43) })).status, 400);
  assert.equal((await token({ grant_type: "authorization_code", code: "x".repeat(43), redirect_uri: LOOP, client_id: clientId, code_verifier: "v".repeat(43) })).status, 429);
  assert.equal((await token({ grant_type: "authorization_code", code: "x".repeat(43), redirect_uri: LOOP, client_id: clientId, code_verifier: "v".repeat(43) }, { ...HOST, "x-forwarded-for": "198.51.100.9" })).status, 400, "another address is not locked out");
});

// ── /token: refresh ────────────────────────────────────────────────────────────────────────────────────────────────────────

test("refresh: rotation (the old one is used up); a refresh token used AGAIN revokes the whole family at once (N1, no grace window)", async () => {
  const u = await person();
  const { clientId, tokens: t0 } = await connected(u);
  const r1 = await token({ grant_type: "refresh_token", refresh_token: t0.refresh_token, client_id: clientId, scope: "mcp:read mcp:write" });
  assert.equal(r1.status, 200);
  const t1 = await r1.json();
  assert.notEqual(t1.refresh_token, t0.refresh_token);
  assert.equal(t1.scope, "mcp:read", "scope asked is ignored: never more than the grant");
  assert.equal((await mcp(bearer(t1.access_token))).status, 200);
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: t1.refresh_token, client_id: "other" })).status, 400, "another client");
  const reuse = await token({ grant_type: "refresh_token", refresh_token: t0.refresh_token, client_id: clientId });
  assert.equal((await reuse.json()).error, "invalid_grant");
  assert.equal((await mcp(bearer(t1.access_token))).status, 401, "family revoked");
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: t1.refresh_token, client_id: clientId })).status, 400, "the newest refresh is dead too");
  assert.equal((await db.prisma.oAuthGrant.findFirst()).revokedReason, "reuse");
  assert.ok((await db.prisma.auditLog.findMany()).some((l) => l.action === "oauth.refresh.reuse" && /^assistant a program on this computer, for Camille: /.test(l.target)));
});

test("refresh: sliding end (30 days unused) and absolute end refuse; a person who lost the right gets the access REVOKED at refresh", async () => {
  const u = await person("lune@example.org", "admin", "Lune");
  const { clientId, tokens: t0 } = await connected(u);
  await db.prisma.oAuthRefreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: t0.refresh_token, client_id: clientId })).status, 400);
  await db.prisma.oAuthRefreshToken.updateMany({ data: { expiresAt: new Date(Date.now() + 86_400_000) } });
  await db.prisma.oAuthGrant.updateMany({ data: { absoluteExpiresAt: new Date(Date.now() - 1) } });
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: t0.refresh_token, client_id: clientId })).status, 400);
  assert.equal((await mcp(bearer(t0.access_token))).status, 401, "past the absolute end, the access token is refused too");
  await db.prisma.oAuthGrant.updateMany({ data: { absoluteExpiresAt: new Date(Date.now() + 86_400_000) } });
  await db.prisma.user.update({ where: { id: u.id }, data: { personalAi: "deny" } });   // written directly: no hook, the refresh is the backstop
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: t0.refresh_token, client_id: clientId })).status, 400);
  assert.ok((await db.prisma.apiToken.findFirst({ where: { kind: "oauth" } })).revokedAt, "revoked, not inert");
});

// ── /api/mcp ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("/api/mcp: revoked from the admin → 401 at the next request (N3); paused or right withdrawn → 403 (N4); expired → 401 with error=invalid_token and resource_metadata", async () => {
  const u = await person("lune@example.org", "admin", "Lune");
  const { tokens: tk } = await connected(u);
  const row = await db.prisma.apiToken.findFirst({ where: { kind: "oauth" } });
  await db.prisma.apiToken.update({ where: { id: row.id }, data: { pausedAt: new Date() } });
  assert.equal((await mcp(bearer(tk.access_token))).status, 403, "paused: 403, so the client does not loop on refresh");
  await db.prisma.apiToken.update({ where: { id: row.id }, data: { pausedAt: null } });
  await db.prisma.user.update({ where: { id: u.id }, data: { personalAi: "deny" } });
  assert.equal((await mcp(bearer(tk.access_token))).status, 403, "the owner's ceiling is re-read on every request: effect at once");
  await db.prisma.user.update({ where: { id: u.id }, data: { personalAi: "" } });
  assert.equal((await mcp(bearer(tk.access_token))).status, 200);
  await P.revokePersonalAccessById(row.id, "admin@example.org");
  const r = await mcp(bearer(tk.access_token));
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("www-authenticate"), `Bearer error="invalid_token", resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp"`);
  const u2 = await person("etoile@example.org", "admin", "Etoile");
  await db.prisma.oAuthArm.deleteMany({});
  const { tokens: t2 } = await connected(u2);
  await db.prisma.oAuthAccessToken.updateMany({ where: { hash: sha(t2.access_token) }, data: { expiresAt: new Date(Date.now() - 1) } });
  assert.equal((await mcp(bearer(t2.access_token))).status, 401, "expired");
});

test("/api/mcp: N3 checks made by the OAuth path itself (row revoked, wrong kind, other grant, other owner, other audience, mcp.enabled off)", async () => {
  const u = await person();
  const { tokens: tk } = await connected(u);
  const row = await db.prisma.apiToken.findFirst({ where: { kind: "oauth" } });
  const at = await db.prisma.oAuthAccessToken.findFirst();
  const check = async (mutate, undo, label) => { await mutate(); assert.equal(await T.authenticateOAuth(tk.access_token), null, label); await undo(); assert.ok(await T.authenticateOAuth(tk.access_token), `${label} (undone)`); };
  await check(() => db.prisma.apiToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } }), () => db.prisma.apiToken.update({ where: { id: row.id }, data: { revokedAt: null } }), "row revoked (grant still live)");
  await check(() => db.prisma.apiToken.update({ where: { id: row.id }, data: { kind: "key" } }), () => db.prisma.apiToken.update({ where: { id: row.id }, data: { kind: "oauth" } }), "kind");
  await check(() => db.prisma.apiToken.update({ where: { id: row.id }, data: { ownerId: "someone-else" } }), () => db.prisma.apiToken.update({ where: { id: row.id }, data: { ownerId: u.id } }), "owner");
  await check(() => db.prisma.oAuthAccessToken.update({ where: { id: at.id }, data: { resource: "https://other.example/api/mcp" } }), () => db.prisma.oAuthAccessToken.update({ where: { id: at.id }, data: { resource: RESOURCE } }), "audience");
  await check(() => setSetting("mcp.enabled", false), () => setSetting("mcp.enabled", true), "mcp.enabled");
  await check(() => S.setOAuthEnabled(false), () => S.setOAuthEnabled(true), "switch off");
  await check(() => db.prisma.oAuthGrant.updateMany({ data: { revokedAt: new Date() } }), () => db.prisma.oAuthGrant.updateMany({ data: { revokedAt: null } }), "grant revoked");
  process.env.SITE_URL = "https://other.example";
  assert.equal(await T.authenticateOAuth(tk.access_token), null, "a token for another site's address");
  process.env.SITE_URL = SITE;
});

test("C4: the access tokens of one grant SHARE the 120 requests per minute (the counter is the access row's)", async () => {
  const u = await person();
  const { clientId, tokens: t0 } = await connected(u);
  let current = t0;
  const seen = [];
  for (let i = 0; i < 10; i++) {
    for (let k = 0; k < 12; k++) assert.equal((await mcp(bearer(current.access_token))).status, 200, `token ${i}, call ${k}`);
    seen.push(current.access_token);
    current = await (await token({ grant_type: "refresh_token", refresh_token: current.refresh_token, client_id: clientId })).json();
  }
  assert.equal(new Set(seen).size, 10, "ten different vio_ tokens");
  assert.equal((await mcp(bearer(current.access_token))).status, 429, "the 121st request of the grant, with an eleventh token");
  const authed = await T.authenticateOAuth(current.access_token);
  assert.equal(authed.id, (await db.prisma.apiToken.findFirst({ where: { kind: "oauth" } })).id);
});

test("N6: a vio_ with any other credential is refused (400); a vio_ outside Authorization: Bearer (401) or in the secret address (404) is never accepted; two keys keep their behaviour", async () => {
  const u = await person();
  const { tokens: tk } = await connected(u);
  const key = await T.createToken("Clé", "read", "o");
  const key2 = await T.createToken("Clé 2", "read", "o");
  const r = await mcp({ ...bearer(tk.access_token), "x-api-key": key });
  assert.equal(r.status, 400);
  assert.equal(r.headers.get("www-authenticate"), `Bearer error="invalid_request", resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp"`);
  assert.equal((await mcp({ ...bearer(key), "x-auth-token": tk.access_token })).status, 400);
  assert.equal((await mcp({ "x-api-key": tk.access_token })).status, 401, "vio_ only in Authorization: Bearer");
  assert.equal((await mcp({ "x-auth-token": tk.access_token })).status, 401);
  assert.equal((await mcp({ authorization: tk.access_token })).status, 401, "without the word Bearer");
  const { handleMcpRequest: h } = await import("@/core/services/mcp/server");
  assert.equal((await h(new Request("http://127.0.0.1:3000/api/mcp/x", { method: "POST", headers: { host: "site.example" }, body: "{}" }), tools, { token: tk.access_token })).status, 404, "never by the secret address");
  assert.equal((await mcp({ ...bearer(key), "x-api-key": key2 })).status, 200, "two keys: unchanged (the first known one wins)");
  assert.equal((await mcp({ "x-api-key": key })).status, 200);
});

test("a key that CONTAINS 'vio_' (middle or end) stays a key, authenticated exactly as before, in every header (review of the code: prefix, never substring)", async () => {
  await on();
  const sha256 = (v) => crypto.createHash("sha256").update(v).digest("hex");
  const owner = await person();
  for (const key of [`vit_${"a".repeat(20)}vio_${"b".repeat(19)}`, `vit_${"c".repeat(39)}vio_`, `vit_vio_${"d".repeat(39)}`]) {
    await db.prisma.apiToken.create({ data: { name: key.slice(-12), hash: sha256(key), prefix: key.slice(0, 8), scope: "read", createdBy: owner.email } });
    T.resetRateLimits();
    assert.deepEqual(T.oauthCredential(new Headers({ authorization: `Bearer ${key}`, "x-api-key": key })), { kind: "none" }, key);
    for (const headers of [{ authorization: `Bearer ${key}` }, { "x-api-key": key }, { "x-auth-token": key }, { "x-api-key": `Bearer ${key}` }]) assert.equal((await mcp(headers)).status, 200, `${key} ${Object.keys(headers)[0]}`);
  }
  assert.equal(T.oauthCredential(new Headers({ "x-api-key": "Bearer vio_xxxxxxxxxxxxxxxxxxxxxxxx" })).kind, "misplaced");
});

test("'bearer' in lower case: accepted for an OAuth token (RFC 9110 §11.1), still refused for a key as before", async () => {
  const u = await person();
  const { tokens: tk } = await connected(u);
  const key = await T.createToken("Clé", "read", "o");
  assert.equal((await mcp({ authorization: `bearer ${tk.access_token}` })).status, 200);
  assert.equal((await mcp({ authorization: `BEARER ${tk.access_token}` })).status, 200);
  assert.equal((await mcp({ authorization: `bearer ${key}` })).status, 401, "a key keeps the strict form of before");
  assert.equal((await mcp({ authorization: `Bearer ${key}` })).status, 200);
});

test("switch off: every OAuth endpoint is 404 again and OAuth accesses stop at once; keys keep working; switching on again does not bring them back after revokeAllOAuth", async () => {
  const u = await person();
  const { clientId, tokens: tk } = await connected(u);
  const key = await T.createToken("Clé", "read", "o");
  await S.setOAuthEnabled(false);
  const r = await mcp(bearer(tk.access_token));
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("www-authenticate"), "Bearer", "off: exactly the answer of before");
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: tk.refresh_token, client_id: clientId })).status, 404);
  assert.equal((await revoke({ token: tk.refresh_token, client_id: clientId })).status, 404);
  assert.equal((await mcp(bearer(key))).status, 200);
  await revokeAllOAuth("owner@example.org");
  await S.setOAuthEnabled(true);
  assert.equal((await mcp(bearer(tk.access_token))).status, 401);
  assert.equal((await mcp(bearer(key))).status, 200);
});

test("Host forged on /token and /revoke: 404", async () => {
  await on();
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: "vir_x", client_id: "c" }, { host: "evil.example" })).status, 404);
  assert.equal((await H.revokeEndpoint(postForm("/api/oauth/revoke", { token: "vir_x", client_id: "c" }, { host: "evil.example" }))).status, 404);
});

test("/revoke an access token: that token stops, the access (and its refresh) live on", async () => {
  const u = await person();
  const { clientId, tokens: tk } = await connected(u);
  assert.equal((await revoke({ token: tk.access_token, client_id: clientId })).status, 200);
  assert.equal((await mcp(bearer(tk.access_token))).status, 401);
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: tk.refresh_token, client_id: clientId })).status, 200);
});

// ── Life cycle ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("life cycle: sign out everywhere / password change / suspension REVOKE the person's OAuth accesses; their KEYS are paused exactly as before (never revoked)", async () => {
  const u = await person("lune@example.org", "admin", "Lune");
  const { tokens: tk } = await connected(u);
  const key = await P.createPersonalAccess(u.id, { password: PASSWORD, name: "Ma clé" });
  await revokeSessions(u.id);
  const rows = await db.prisma.apiToken.findMany({ where: { ownerId: u.id } });
  const oauthRow = rows.find((r) => r.kind === "oauth");
  const keyRow = rows.find((r) => r.kind === "key");
  assert.ok(oauthRow.revokedAt, "OAuth: revoked");
  assert.equal(keyRow.revokedAt, null, "key: not revoked");
  assert.ok(keyRow.pausedAt, "key: paused, as before");
  assert.equal((await mcp(bearer(tk.access_token))).status, 401);
  assert.ok(key.ok);
  const { suspendMember } = await import("@/core/auth/members");
  const owner = await person("owner@example.org", "owner", "Owner");
  const u2 = await person("etoile@example.org", "admin", "Etoile");
  await db.prisma.oAuthArm.deleteMany({});
  const { tokens: t2 } = await connected(u2);
  assert.equal((await suspendMember(owner.id, u2.id)).ok, true);
  assert.ok((await db.prisma.apiToken.findFirst({ where: { ownerId: u2.id, kind: "oauth" } })).revokedAt);
  assert.equal((await mcp(bearer(t2.access_token))).status, 401);
});

test("life cycle: losing the right (per-person override, a role's rights) REVOKES the OAuth access at once; a key of the same person is left as before (inert, not revoked)", async () => {
  const u = await person("lune@example.org", "admin", "Lune");
  await connected(u);
  await P.createPersonalAccess(u.id, { password: PASSWORD, name: "Ma clé" });
  assert.equal(await setPersonOverride(u.id, "deny"), true);
  const rows = await db.prisma.apiToken.findMany({ where: { ownerId: u.id } });
  assert.ok(rows.find((r) => r.kind === "oauth").revokedAt);
  assert.equal(rows.find((r) => r.kind === "key").revokedAt, null);
  assert.equal(rows.find((r) => r.kind === "key").pausedAt, null);
  const roles = fs.readFileSync("src/core/auth/roles.ts", "utf8");
  assert.equal((roles.match(/await sweepOAuth\(\);/g) ?? []).length, 3, "updateRole, deleteRole, setUserRoles");
});

// ── C6, C7 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("C6 (option A): a hard refusal for an OAUTH access of restore, access management, oauth.* and mcp.enabled tools, by name and by declared right", () => {
  const owner = { ownerId: "o", active: true, tier: "owner", rights: new Set(), fingerprint: "f" };
  const oauth = { scope: "write", grants: {}, personal: owner, oauth: true };
  const forged = [
    { name: "maintenance_backup_restore" }, { name: "site_restore" }, { name: "oauth_enable" }, { name: "mcp_enabled_set" }, { name: "access_create" }, { name: "tokens_list" },
    { name: "mymod__grant_rights" }, { name: "team_add", requires: { right: "core:team" } }, { name: "x_set", requires: { right: "core:mcp.tokens" } }, { name: "roles_edit", requires: { right: "core:roles" } },
  ].map((t) => ({ readOnly: false, default: true, requires: { none: true }, ...t }));
  for (const t of forged) {
    assert.equal(A.canUse(t, oauth), false, t.name);
    assert.equal(A.canUse(t, { ...oauth, grants: { [t.name]: true } }), false, `${t.name}: even ticked`);
  }
  assert.equal(A.neverForPersonal({ name: "maintenance_my_access" }), false);
  assert.match(fs.readFileSync("src/core/services/mcp/tokens.ts", "utf8"), /coarse: false, oauth: true, personal:/, "authenticateOAuth marks the access");
});

test("C6 (option A): a personal KEY ticked for an access-management tool stays allowed, exactly as before; keys and independent accesses never get the OAuth refusal", async () => {
  const owner = { ownerId: "o", active: true, tier: "owner", rights: new Set(), fingerprint: "f" };
  const tool = { name: "token_create", readOnly: false, default: false, requires: { tier: "owner" } };
  assert.equal(A.canUse(tool, { scope: "write", grants: { token_create: true }, personal: owner }), true, "personal key, ticked: allowed as before");
  assert.equal(A.canUse(tool, { scope: "write", grants: { token_create: true } }), true, "independent access: allowed as before");
  assert.equal(A.canUse({ ...tool, name: "site_restore", requires: { none: true } }, { scope: "write", grants: { site_restore: true }, personal: owner }), true);
  // The flag comes only from an OAuth row: a key read back by id has none.
  const u = await person("lune@example.org", "admin", "Lune");
  const created = await P.createPersonalAccess(u.id, { password: PASSWORD, name: "Ma clé" });
  assert.equal((await T.getTokenGrants(created.id)).oauth, undefined);
  assert.equal((await T.authenticateHeaders(new Headers({ authorization: `Bearer ${created.code}` }))).oauth, undefined);
  await connected(u);
  const row = await db.prisma.apiToken.findFirst({ where: { kind: "oauth" } });
  assert.equal((await T.getTokenGrants(row.id)).oauth, true);
});

test("C6: NO tool known today is refused by the new rule — every core tool, every content tool, every module tool of the test catalogue and of curiosa-extras when present", async () => {
  await db.fixture("contacts").catch(() => null);
  const catalogue = await listMcpToolCatalogue();
  assert.ok(catalogue.length > 40, `${catalogue.length} tools`);
  assert.deepEqual(catalogue.filter((t) => A.neverForPersonal(t)).map((t) => t.name), []);
  const roots = [path.resolve("tests/fixtures/extras/modules"), path.resolve("../curiosa-extras/modules"), "/home/user/curiosa-extras/modules"].filter((d) => fs.existsSync(d));
  let n = 0;
  for (const dir of roots) for (const id of fs.readdirSync(dir)) {
    const file = path.join(dir, id, "module.json");
    if (!fs.existsSync(file)) continue;
    for (const tool of JSON.parse(fs.readFileSync(file, "utf8")).mcp ?? []) {
      n++;
      const right = typeof tool.right === "string" ? { right: tool.right.includes(":") ? tool.right : `${id}:${tool.right}` } : undefined;
      assert.equal(A.neverForPersonal({ name: `${id}__${tool.name}`, requires: right }), false, `${id}__${tool.name}`);
    }
  }
  assert.ok(n > 0, "module tools were looked at");
});

test("C7 (option A): the request shows 'old → new'; a change by an OAUTH access tells the OLD address and the owner's ACCOUNT address; a change by a KEY sends no new mail", async () => {
  const M = await import("@/core/services/mail");
  const outbox = [];
  M.setMailTransportFactory(() => ({ sendMail: async (msg) => { outbox.push(msg); } }));
  M.resetMailLimits();
  try {
    await M.saveMailConfig({ host: "smtp.example.com", port: 587, secure: false, user: "u", pass: "p", from: "Site <site@example.org>" });
    const u = await person("owner@example.org", "owner", "Owner");
    const SS = await import("@/core/maintenance/siteSettings");
    // A key (personal): exactly as before, no mail.
    const key = await P.createPersonalAccess(u.id, { password: PASSWORD, name: "Ma clé" });
    await setSetting("site.contactEmail", "old@example.org");
    const byKey = await SS.prepareSiteSettings({ contactEmail: "new@example.net" });
    assert.match(byKey.site.names, /contact e-mail: "old@example\.org" → "new@example\.net"/, "the request shows both addresses");
    assert.equal((await SS.executeSiteSettings(byKey, `mcp:${key.name}`, key.id)).ok, true);
    assert.deepEqual(outbox, [], "a key: no new mail");
    // An OAuth access: both mails.
    await connected(u);
    const row = await db.prisma.apiToken.findFirst({ where: { kind: "oauth" } });
    const byOAuth = await SS.prepareSiteSettings({ contactEmail: "other@example.net" });
    assert.equal((await SS.executeSiteSettings(byOAuth, `mcp:${row.name}`, row.id)).ok, true);
    assert.deepEqual(outbox.map((m) => m.to).sort(), ["new@example.net", "owner@example.org"], "the OLD address (here the one set before) and the owner's account");
    assert.ok(outbox.every((m) => m.text.includes("new@example.net") && m.text.includes("other@example.net")));
    // A KEY named exactly like the OAuth access: found by id, so no mail.
    outbox.length = 0;
    const twin = await T.createToken(row.name, "write", "owner@example.org", { ownerId: u.id });
    const byTwin = await SS.prepareSiteSettings({ contactEmail: "third@example.net" });
    assert.equal((await SS.executeSiteSettings(byTwin, `mcp:${row.name}`, await T.findTokenId(twin))).ok, true);
    assert.deepEqual(outbox, [], "a key with the same name as an OAuth access: no mail");
    // The level 3 executor hands the id over (never the name alone).
    assert.match(fs.readFileSync("src/core/maintenance/siteSettings.ts", "utf8"), /execute: \(\{ plan, by, tokenId \}\) => executeSiteSettings\(plan, by, tokenId\)/);
    assert.match(fs.readFileSync("src/core/maintenance/level3Registry.ts", "utf8"), /return def\.execute\(\{ plan, fresh, by, ctx, tokenId \}\);/);
    // A failure of the warning never stops the journal line nor the answer.
    const realFind = db.prisma.apiToken.findFirst;
    db.prisma.apiToken.findFirst = async () => { throw new Error("database down"); };
    let out;
    try { out = await SS.executeSiteSettings(await SS.prepareSiteSettings({ contactEmail: "fourth@example.net" }), `mcp:${row.name}`, row.id); } finally { db.prisma.apiToken.findFirst = realFind; }
    assert.equal(out.ok, true);
    const lines = await db.prisma.auditLog.findMany({ where: { action: "settings.update" } });
    assert.equal(lines.length, 4, "every change has its journal line, the failed warning included");
  } finally { M.setMailTransportFactory(); }
});

// ── What stays hidden, what stays unchanged ────────────────────────────────────────────────────────────────────────────────

test("one constant commands every visible part: OAUTH_CARD_READY (true since part 3) is defined once, and read by the switch card, the account button, the approval page and /authorize", () => {
  const files = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name)) files.push(p.split(path.sep).join("/")); } };
  walk("src");
  const defining = files.filter((f) => /OAUTH_CARD_READY\s*=/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(defining, ["src/core/oauth/ready.ts"]);
  assert.match(fs.readFileSync("src/core/oauth/ready.ts", "utf8"), /export const OAUTH_CARD_READY = true;/, "(part 3) shown; the switch itself stays off by default (oauth-pr1)");
  const readers = files.filter((f) => fs.readFileSync(f, "utf8").includes("OAUTH_CARD_READY") && f !== "src/core/oauth/ready.ts").sort();
  assert.deepEqual(readers, ["src/app/admin/(panel)/account/ConnectAssistantCard.tsx", "src/app/admin/(panel)/account/actions.ts", "src/app/admin/(panel)/account/connect/actions.ts", "src/app/admin/(panel)/account/connect/page.tsx", "src/app/admin/(panel)/assistants/AccessTab.tsx", "src/app/admin/(panel)/assistants/oauthActions.ts", "src/core/oauth/http.ts"]);
  assert.match(fs.readFileSync("src/app/admin/(panel)/account/connect/page.tsx", "utf8"), /if \(!OAUTH_CARD_READY\) notFound\(\);/);
  assert.match(fs.readFileSync("src/app/admin/(panel)/account/ConnectAssistantCard.tsx", "utf8"), /if \(!OAUTH_CARD_READY\) return null;/);
  assert.match(fs.readFileSync("src/core/oauth/http.ts", "utf8"), /if \(!OAUTH_CARD_READY\) return notFound\(\);/);
});

test("the word OAuth is never shown: no visible text of part 2 contains it, and FR/EN have the same keys and variables", () => {
  const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
  const mine = Object.keys(en).filter((k) => k.startsWith("connect.") || k.startsWith("site.contactChanged."));
  assert.ok(mine.length >= 30);
  for (const k of mine) {
    assert.ok(k in fr, k);
    for (const text of [fr[k], en[k]]) assert.doesNotMatch(text, /oauth|jeton|token|\bcl[ée]\b|identifiant|\bAPI\b|webhook/i, k);
    const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    assert.equal(vars(fr[k]), vars(en[k]), k);
  }
});

test("only rows of kind 'oauth' get the OAuth rules: no 90-day end, no revocation instead of pause, no window, no forced approval for a key", async () => {
  const u = await person("lune@example.org", "admin", "Lune");
  const created = await P.createPersonalAccess(u.id, { password: PASSWORD, name: "Ma clé", level: "assistant" });
  const row = await db.prisma.apiToken.findUnique({ where: { id: created.id } });
  assert.equal(row.kind, "key");
  assert.equal(await db.prisma.oAuthGrant.count(), 0, "a key has no grant, so no end");
  await on();
  const { revokeOAuthOfUser, sweepOAuthOfLostOwners } = await import("@/core/oauth/lifecycle");
  assert.equal(await revokeOAuthOfUser(u.id, "test"), 0);
  await db.prisma.user.update({ where: { id: u.id }, data: { personalAi: "deny" } });
  assert.equal(await sweepOAuthOfLostOwners(), 0);
  const after = await db.prisma.apiToken.findUnique({ where: { id: row.id } });
  assert.equal(after.revokedAt, null);
  assert.equal(after.pausedAt, null);
  assert.equal((await mcp(bearer(created.code))).status, 403, "inert key, exactly as before (lost right = 403)");
});
