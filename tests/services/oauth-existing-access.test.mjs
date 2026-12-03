// T-022 part 2, the user's firm rule: NO existing access changes its behaviour, its rights or its address. Accesses written in a database at the schema of BEFORE
// OAuth (every migration older than 20261202090000_oauth), then the two OAuth migrations applied, are compared with the same accesses created today: same authentication
// (Authorization: Bearer, x-api-key, x-auth-token, secret address), same tools, same owner ceiling, same 120 requests per minute, same answers of /api/mcp.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { makeTempDir } from "../helpers/tmp.mjs";

const Database = createRequire(path.resolve("package.json"))("better-sqlite3");
const dir = makeTempDir("curiosa-oauth-existing-");
const file = path.join(dir, "test.db");
const migrations = fs.readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort();
const OAUTH_FIRST = "20261202090000_oauth";
const raw = new Database(file);
for (const d of migrations.filter((d) => d < OAUTH_FIRST)) raw.exec(fs.readFileSync(`prisma/migrations/${d}/migration.sql`, "utf8"));
assert.ok(!raw.prepare("PRAGMA table_info(ApiToken)").all().some((c) => c.name === "kind"), "the database really is at the schema of before OAuth");

// Accesses as an older core wrote them (the columns of before only).
const sha = (v) => crypto.createHash("sha256").update(v).digest("hex");
const keyOf = (c) => `vit_${c.repeat(43)}`;
const now = new Date().toISOString();
const user = raw.prepare(`INSERT INTO "User" ("id", "email", "name", "role", "passwordHash", "updatedAt") VALUES (?, ?, ?, ?, 'x', ?)`);
user.run("u-owner", "owner@example.org", "Owner", "owner", now);
user.run("u-admin", "lune@example.org", "Lune", "admin", now);
const token = raw.prepare(`INSERT INTO "ApiToken" ("id", "name", "hash", "prefix", "scope", "grants", "createdBy", "createdAt", "ownerId", "coarseCeiling") VALUES (?, ?, ?, ?, ?, ?, 'owner@example.org', ?, ?, ?)`);
token.run("old-independent", "Old independent", sha(keyOf("I")), "vit_IIII", "write", "{}", now, null, 0);
token.run("old-personal", "Old personal", sha(keyOf("P")), "vit_PPPP", "write", "{}", now, "u-admin", 0);
token.run("old-legacy", "Old legacy", sha(keyOf("L")), "vit_LLLL", "write", "{}", now, "u-owner", 1);
raw.prepare(`INSERT INTO "Setting" ("key", "locale", "value") VALUES ('mcp.urlTokens', '', ?)`).run(JSON.stringify(["old-legacy", "old-independent"]));
for (const d of migrations.filter((d) => d >= OAUTH_FIRST)) raw.exec(fs.readFileSync(`prisma/migrations/${d}/migration.sql`, "utf8"));
raw.close();

process.env.DATABASE_URL = `file:${file}?connection_limit=1`;
process.env.DATA_DIR = dir;
process.env.SITE_URL = "https://site.example";
process.env.CURIOSA_CATALOGUE_REPO ??= "file:///nonexistent/curiosa-extras";
const { prisma } = await import("@/core/db");
const T = await import("@/core/services/mcp/tokens");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const S = await import("@/core/services/mcp/oauthSwitch");
const { setSetting } = await import("@/core/settings");
await import("@/core/personalAi/owner");   // registers the owner resolver, as the site does
after(async () => { await prisma.$disconnect(); fs.rmSync(dir, { recursive: true, force: true }); });

const tools = async () => [
  { name: "lire", title: "Lire", description: "d", readOnly: true, default: true, destructive: false, requires: { none: true }, input: { type: "object", properties: {} }, source: "core", call: async () => ({ ok: "read" }) },
  { name: "ecrire", title: "Ecrire", description: "d", readOnly: false, default: true, destructive: false, requires: { tier: "admin" }, input: { type: "object", properties: {} }, source: "core", audited: true, call: async () => ({ ok: "written" }) },
  { name: "mod__voir", title: "Voir", description: "d", readOnly: true, default: true, destructive: false, moduleId: "mod", instanceId: "mod", input: { type: "object", properties: {} }, source: "mod", call: async () => ({ ok: "module" }) },
];
const rpc = (body, headers = {}, url = "http://127.0.0.1:3000/api/mcp", viaUrl) =>
  handleMcpRequest(new Request(url, { method: "POST", headers: { "content-type": "application/json", host: "site.example", ...headers }, body: JSON.stringify(body) }), tools, viaUrl);
const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
const call = (name) => ({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: {} } });

/** Everything an access shows from the outside: statuses and bodies by each header, by the secret address, tools listed, every call. */
async function behaviour(key) {
  const out = {};
  for (const [name, headers] of [["bearer", { authorization: `Bearer ${key}` }], ["x-api-key", { "x-api-key": key }], ["x-auth-token", { "x-auth-token": key }]]) {
    const r = await rpc(list, headers);
    out[name] = [r.status, r.status === 200 ? (await r.json()).result.tools.map((t) => t.name) : await r.json()];
  }
  const byUrl = await rpc(list, {}, `http://127.0.0.1:3000/api/mcp/${key}`, { token: key });
  out.url = [byUrl.status, byUrl.status === 200 ? (await byUrl.json()).result.tools.map((t) => t.name) : null];
  for (const name of ["lire", "ecrire", "mod__voir"]) out[name] = await (await rpc(call(name), { authorization: `Bearer ${key}` })).json();
  return out;
}

test("migrated rows are keys (kind 'key', no client, no grant), untouched otherwise", async () => {
  for (const id of ["old-independent", "old-personal", "old-legacy"]) {
    const row = await prisma.apiToken.findUnique({ where: { id } });
    assert.equal(row.kind, "key", id);
    assert.equal(row.clientId, null);
    assert.equal(row.grantId, null);
    assert.equal(row.revokedAt, null);
    assert.equal(row.pausedAt, null);
  }
});

test("an access written BEFORE OAuth behaves exactly like the same access created today, with OAuth off AND on (headers, secret address, tools, calls)", async () => {
  // Controls: the same three accesses, created by today's code on the migrated database.
  const ind = await T.createToken("New independent", "write", "owner@example.org", { byUrl: true });
  const per = await T.createToken("New personal", "write", "owner@example.org", { ownerId: "u-admin" });
  const leg = await T.createToken("New legacy", "write", "owner@example.org", { ownerId: "u-owner" });
  const legId = await T.findTokenId(leg);
  await prisma.apiToken.update({ where: { id: legId }, data: { coarseCeiling: true } });
  await setSetting("mcp.urlTokens", [...(await T.urlAccessIds()), legId]);
  for (const oauth of [false, true]) {
    await S.setOAuthEnabled(oauth);
    for (const [old, fresh] of [[keyOf("I"), ind], [keyOf("P"), per], [keyOf("L"), leg]]) {
      T.resetRateLimits();
      assert.deepEqual(await behaviour(old), await behaviour(fresh), `OAuth ${oauth ? "on" : "off"}: ${old.slice(0, 5)}`);
    }
  }
  // What that behaviour is, written out (the rules of 0.46.0/0.47.0, unchanged).
  const legacy = await behaviour(keyOf("L"));
  assert.deepEqual(legacy.url, [200, ["lire", "ecrire", "mod__voir"]], "an old access keeps its secret address and the coarse ceiling for undeclared module tools");
  const personal = await behaviour(keyOf("P"));
  assert.deepEqual(personal.bearer, [200, ["lire", "ecrire"]], "a strict personal access: the undeclared module tool stays hidden");
  assert.equal(personal.url[0], 404, "a personal access never had a secret address");
  assert.deepEqual((await behaviour(keyOf("I"))).bearer, [200, ["lire", "ecrire", "mod__voir"]]);
});

test("the owner ceiling of an existing access, the pause and the 120 requests per minute are unchanged", async () => {
  await S.setOAuthEnabled(true);
  T.resetRateLimits();
  await prisma.user.update({ where: { id: "u-admin" }, data: { personalAi: "deny" } });
  assert.equal((await rpc(list, { authorization: `Bearer ${keyOf("P")}` })).status, 403, "right withdrawn: 403, as before");
  await prisma.user.update({ where: { id: "u-admin" }, data: { personalAi: "" } });
  assert.equal((await prisma.apiToken.findUnique({ where: { id: "old-personal" } })).revokedAt, null, "a key is never revoked by the OAuth life cycle");
  await prisma.apiToken.update({ where: { id: "old-personal" }, data: { pausedAt: new Date() } });
  assert.equal((await rpc(list, { authorization: `Bearer ${keyOf("P")}` })).status, 403);
  await prisma.apiToken.update({ where: { id: "old-personal" }, data: { pausedAt: null } });
  T.resetRateLimits();
  for (let i = 0; i < 120; i++) assert.equal((await rpc(list, { "x-api-key": keyOf("I") })).status, 200, `call ${i}`);
  assert.equal((await rpc(list, { authorization: `Bearer ${keyOf("I")}` })).status, 429, "the 121st");
  // Two keys in one request: the first known one wins, as before (N6 only concerns an OAuth token).
  T.resetRateLimits();
  assert.equal((await rpc(list, { authorization: `Bearer ${keyOf("P")}`, "x-api-key": keyOf("I") })).status, 200);
  assert.equal((await rpc(list, { authorization: "Bearer vit_unknownunknownunknownunknown", "x-api-key": keyOf("I") })).status, 200);
  const r = await rpc(list, { authorization: "Bearer vit_unknownunknownunknownunknown" });
  assert.equal(r.status, 401);
  assert.deepEqual(await r.json(), { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing or invalid token." } });
});

test("(part 3) the lists and the removal of a connection leave existing keys as they were: same row in the person's list, same behaviour after a connection is removed", async () => {
  const P = await import("@/core/personalAi/service");
  const { revokeAccess } = await import("@/core/personalAi/revoke");
  await S.setOAuthEnabled(true);
  T.resetRateLimits();
  const behaviourBefore = await behaviour(keyOf("P"));
  const used = (rows) => rows.map(({ lastUsedAt, ...rest }) => rest);   // a call updates lastUsedAt: that is the use, not the display
  const before = used(await P.ownAccessStates("u-admin"));
  // A connection of the same person, as part 2 creates it (one access row per grant).
  const grantId = "g".repeat(16);
  const rowId = await T.createGrantAccessRow({ grantId, clientId: "client-1", identity: "claude.ai", ownerId: "u-admin", ownerName: "Lune", scope: "read", grants: {}, createdBy: "lune@example.org" });
  await prisma.oAuthGrant.create({ data: { id: grantId, clientId: "client-1", apiTokenId: rowId, userId: "u-admin", identity: "claude.ai", resource: "https://site.example/api/mcp", scope: "read", absoluteExpiresAt: new Date(Date.now() + 86_400_000) } });
  const withConnection = await P.ownAccessStates("u-admin");
  assert.deepEqual(used(withConnection.filter((a) => a.id !== rowId)), before, "the keys of the person read exactly as before (no new field)");
  assert.equal(withConnection.find((a) => a.id === rowId).connection.identity, "claude.ai");
  for (const a of withConnection.filter((x) => x.id !== rowId)) assert.ok(!("connection" in a), "a key never carries connection details");
  await revokeAccess(rowId);   // "Remove the connection"
  T.resetRateLimits();
  assert.deepEqual(await behaviour(keyOf("P")), behaviourBefore, "the key answers the same after the connection is removed");
  assert.equal((await prisma.apiToken.findUnique({ where: { id: "old-personal" } })).revokedAt, null);
  assert.deepEqual(used(await P.ownAccessStates("u-admin")), before);
});
