import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

// (T-095, part 3) Assistant rights by area: the column `ApiToken.categoryLevels` and the branch of `canUse` that reads it.
//  - null (every access today) = the OLD model: `canUse` answers EXACTLY what it answered before. Proved against a frozen baseline made with the code of before the
//    change (tests/fixtures/mcp-old-model/generate.mjs: core tools, the content engine, the test modules and every module of the modules repository, × 168 accesses).
//  - non-null = the NEW model: exception per tool > level of the area > nothing; no area ever opens a reserved tool (C1), a tool pending the owner's agreement, or more
//    than "read" under a read-only access. Nothing converts an access here: only these tests write the column.
const db = await useTestDb();
const { prisma } = db;
const A = await import("@/core/services/mcp/access");
const C = await import("@/core/services/mcp/categories");
const T = await import("@/core/services/mcp/tokens");
const { CORE_TOOL_ROWS } = await import("@/core/services/mcp/coreTools");
const approval = await import("@/core/maintenance/approval");
const { ALWAYS_HUMAN } = await import("@/core/maintenance/level3Registry");
test.after(() => db.close());

const read = (f) => fs.readFileSync(f, "utf8");
const MIGRATION = "20261217090000_access_areas";

// ── The old model: identical ─────────────────────────────────────────────────────────────────────────────────────────────

const baseline = JSON.parse(read("tests/fixtures/mcp-old-model/baseline.json"));
const owner = (k) => ({ ...baseline.owners[k], rights: new Set(baseline.owners[k].rights) });
const tokenOf = (row) => {
  const k = baseline.kinds[row.kind];
  return { scope: row.scope, grants: baseline.grantSets[row.grants], ...(k.fullPowers ? { fullPowers: true } : {}), ...(k.coarse ? { coarse: true } : {}), ...(k.oauth ? { oauth: true } : {}), ...(k.keyPowers ? { keyPowers: true } : {}), ...(k.personal ? { personal: owner(k.personal) } : {}) };
};
const answers = (token) => baseline.tools.map((t) => (A.canUse(t, token) ? "1" : "0")).join("");

test("the frozen baseline is the one of before the change and covers the whole catalogue", () => {
  assert.equal(baseline.base, "f9f33f9c88e4f53ef5ac13df9c5b18e228f033f3");
  const names = new Set(baseline.tools.map((t) => t.name));
  // Every core tool of the time (a core tool added later is simply not in it: the baseline only proves this change).
  assert.ok(baseline.tools.filter((t) => !t.instanceId).length >= 60);
  for (const n of ["site_info", "log_list", "maintenance_status", "maintenance_module_install", "navigation_set"]) assert.ok(names.has(n), n);
  assert.ok(baseline.tools.filter((t) => t.instanceId).length >= 100, "module tools (test modules and the modules repository) are in the baseline");
  assert.ok(baseline.tools.some((t) => t.ackPending) && baseline.tools.some((t) => t.rightIsNew && !t.ackPending) && baseline.tools.some((t) => t.profileDefault));
  assert.equal(baseline.tokens.length, Object.keys(baseline.kinds).length * 2 * Object.keys(baseline.grantSets).length);
  const all = baseline.tokens.map((t) => t.allowed).join("");
  assert.ok(all.includes("0") && all.includes("1"));
});

test("OLD MODEL: with no levels by area, canUse answers exactly what it answered before, for every tool and every kind of access", () => {
  let compared = 0;
  for (const row of baseline.tokens) {
    const token = tokenOf(row);
    const where = `${row.kind} / ${row.scope} / ${row.grants}`;
    assert.equal(answers(token), row.allowed, `${where}: no key`);
    assert.equal(answers({ ...token, categoryLevels: undefined }), row.allowed, `${where}: categoryLevels undefined`);
    // What tokens.ts builds for a row whose column is null.
    assert.equal(answers({ ...token, ...T.areasOf({ categoryLevels: null }) }), row.allowed, `${where}: a null column`);
    compared += row.allowed.length;
  }
  assert.ok(compared > 40_000, `${compared} answers compared`);
});

test("the snapshot is sensitive: the same accesses in the new model with no area do NOT give the old answers", () => {
  const row = baseline.tokens.find((t) => t.kind === "independent" && t.scope === "write" && t.grants === "none");
  assert.notEqual(answers({ ...tokenOf(row), categoryLevels: {} }), row.allowed);
});

test("tokens.ts adds nothing to an access of the old model (the object canUse reads is the one of before)", () => {
  assert.deepEqual(T.areasOf({ categoryLevels: null }), {});
  assert.deepEqual(T.areasOf({}), {});
  assert.equal(Object.hasOwn(T.areasOf({ categoryLevels: null }), "categoryLevels"), false);
  assert.deepEqual(T.areasOf({ categoryLevels: '{"content":"read"}' }), { categoryLevels: { content: "read" } });
});

// ── Reading and writing the column ───────────────────────────────────────────────────────────────────────────────────────

test("parseCategoryLevels: null is the old model; anything unreadable grants nothing by area (fail closed); bad entries are dropped one by one", () => {
  assert.equal(C.parseCategoryLevels(null), undefined);
  assert.equal(C.parseCategoryLevels(undefined), undefined);
  for (const bad of ["", "not json", "[]", '["content"]', '"content"', "null", "42", "true", "{"]) assert.deepEqual(C.parseCategoryLevels(bad), {}, bad);
  assert.deepEqual(C.parseCategoryLevels('{"content":"publish","bogus":"read","live":"admin","people":7,"upkeep":"none","__proto__":"manage"}'), { content: "publish", upkeep: "none" });
  assert.deepEqual(C.parseCategoryLevels('{"content":"read","other":"manage"}'), { content: "read", other: "manage" });
});

test("serializeCategoryLevels: strict, in the fixed order of the areas; a round trip keeps the value", () => {
  assert.equal(C.serializeCategoryLevels({ other: "read", content: "prepare" }), '{"content":"prepare","other":"read"}');
  assert.equal(C.serializeCategoryLevels({}), "{}");
  assert.throws(() => C.serializeCategoryLevels({ bogus: "read" }), /unknown area/);
  assert.throws(() => C.serializeCategoryLevels({ content: "admin" }), /unknown level/);
  const v = { content: "publish", people: "none", upkeep: "read" };
  assert.deepEqual(C.parseCategoryLevels(C.serializeCategoryLevels(v)), v);
});

test("migration: one nullable column, purely additive, after every earlier migration", () => {
  const sql = read(`prisma/migrations/${MIGRATION}/migration.sql`).replace(/--.*$/gm, "");
  assert.ok(!/\bDROP\b|\bRENAME\b|DELETE\s+FROM|UPDATE\s+"|INSERT\b|NOT NULL/i.test(sql), "additive: no rewrite, no NOT NULL");
  assert.equal(sql.trim(), 'ALTER TABLE "ApiToken" ADD COLUMN "categoryLevels" TEXT;');
  const all = fs.readdirSync("prisma/migrations").filter((d) => /^\d{8,}_/.test(d)).sort();
  assert.equal(all.at(-1), MIGRATION);
  assert.match(read("prisma/schema.prisma"), /\n {2}categoryLevels String\?\n/);
});

test("a stored access: null by default, read on every request, written strictly, back to the old model with null; a corrupt value grants nothing by area", async () => {
  await db.reset();
  const key = await T.createToken("Independent", "write", "o");
  const id = await T.findTokenId(key);
  assert.equal((await prisma.apiToken.findUnique({ where: { id } })).categoryLevels, null);
  const auth = () => T.authenticateHeaders(new Headers({ authorization: `Bearer ${key}` }));
  const before = await auth();
  assert.equal(Object.hasOwn(before, "categoryLevels"), false, "old model: the access object is the one of before");
  assert.equal(Object.hasOwn(await T.getTokenGrants(id), "categoryLevels"), false);
  assert.equal(await T.getTokenCategoryLevels(id), undefined);

  await T.saveTokenCategoryLevels(id, { content: "prepare" });
  assert.equal((await prisma.apiToken.findUnique({ where: { id } })).categoryLevels, '{"content":"prepare"}');
  assert.deepEqual((await auth()).categoryLevels, { content: "prepare" });
  assert.deepEqual((await T.getTokenGrants(id)).categoryLevels, { content: "prepare" });
  const draft = { name: "blog__create_draft", readOnly: false, default: true, destructive: false, instanceId: "i1", category: "content" };
  assert.equal(A.canUse(draft, await auth()), true);

  await assert.rejects(T.saveTokenCategoryLevels(id, { content: "everything" }), /unknown level/);
  assert.equal((await prisma.apiToken.findUnique({ where: { id } })).categoryLevels, '{"content":"prepare"}', "nothing written on a refusal");

  await prisma.$executeRawUnsafe(`UPDATE "ApiToken" SET "categoryLevels" = '{not json' WHERE "id" = ?`, id);
  assert.deepEqual((await auth()).categoryLevels, {});
  assert.equal(A.canUse(draft, await auth()), false, "corrupt: no area opens anything");
  await T.saveTokenGrants(id, { [draft.name]: true });
  assert.equal(A.canUse(draft, await auth()), true, "corrupt: an exception per tool still decides");

  await T.saveTokenCategoryLevels(id, null);
  assert.equal((await prisma.apiToken.findUnique({ where: { id } })).categoryLevels, null);
  assert.equal(Object.hasOwn(await auth(), "categoryLevels"), false);
});

test("backups: access rows (and so their levels by area) are never written in a backup nor read back from one", () => {
  for (const f of ["src/core/backup/export.ts", "src/core/backup/restore.ts"]) assert.ok(!/apiToken|ApiToken|categoryLevels/.test(read(f)), f);
});

// ── The new model ────────────────────────────────────────────────────────────────────────────────────────────────────────

const mod = (name, over = {}) => ({ name: `blog__${name}`, readOnly: false, default: false, destructive: false, instanceId: "i-blog", moduleId: "blog", category: "content", ...over });
const TOOLS = {
  read: mod("list_entries", { readOnly: true, default: true }),
  prepare: mod("create_draft", { default: true }),
  publish: mod("publish", { default: true, requires: { right: "core:entries.publish" } }),
  manage: mod("entry_delete", { destructive: true }),
};
const indep = (categoryLevels, over = {}) => ({ scope: "write", grants: {}, categoryLevels, ...over });
const ADMIN = { ownerId: "u1", active: true, tier: "admin", rights: new Set(["core:entries.edit", "core:entries.publish", "contacts:open"]), fingerprint: "a" };

test("levels are cumulative: each level of an area opens the tools at or below it, never above", () => {
  for (const given of C.MCP_LEVELS) {
    for (const [needed, tool] of Object.entries(TOOLS)) {
      assert.equal(C.levelOf(tool), needed, `${tool.name} is ${needed}`);
      assert.equal(A.canUse(tool, indep({ content: given })), C.levelRank(given) >= C.levelRank(needed), `${given} → ${needed}`);
    }
  }
  // Another area, at any level, opens nothing here.
  assert.equal(A.canUse(TOOLS.read, indep({ live: "manage", other: "manage" })), false);
});

test("precedence: the exception per tool > the level of the area > nothing; the module's default and the maintenance profile are not read", () => {
  assert.equal(A.canUse(TOOLS.publish, indep({ content: "none" }, { grants: { [TOOLS.publish.name]: true } })), true, "exception on");
  assert.equal(A.canUse(TOOLS.read, indep({ content: "manage" }, { grants: { [TOOLS.read.name]: false } })), false, "exception off beats the area");
  assert.equal(A.canUse(TOOLS.read, indep({ content: "read" })), true, "the area");
  assert.equal(A.canUse(TOOLS.read, indep({})), false, "nothing: a read with default true is NOT granted");
  const upkeep = { name: "maintenance_status", readOnly: true, default: true, destructive: false, profileDefault: true };
  assert.equal(A.canUse(upkeep, indep({}, { grants: { [A.MAINTENANCE_PROFILE]: true } })), false, "the maintenance profile default is not read");
  assert.equal(A.canUse(upkeep, indep({ upkeep: "read" })), true);
  // The old model, for the same tools: the defaults apply.
  assert.equal(A.canUse(TOOLS.read, { scope: "write", grants: {} }), true);
});

test("C1: no area ever opens a tool tied to a reserved right or a right forbidden to assistants, nor a tool full powers never grant; an exception still can", () => {
  const forbidden = new Set([...C.RESERVED_RIGHTS, ...A.PERSONAL_FORBIDDEN_RIGHTS]);
  const rows = CORE_TOOL_ROWS.filter((r) => typeof r.requires.right === "string" && forbidden.has(r.requires.right));
  assert.ok(rows.length >= 5, `${rows.length} core tools tied to a reserved right`);
  const allManage = Object.fromEntries(C.MCP_CATEGORIES.map((c) => [c, "manage"]));
  for (const r of rows) {
    for (const readOnly of [true, false]) {
      const tool = { name: r.name, readOnly, default: true, destructive: false };
      assert.equal(A.canUse(tool, indep(allManage)), false, `${r.name} (area ${r.category}) is never opened by an area`);
      assert.equal(A.canUse(tool, indep(allManage, { grants: { [r.name]: true } })), true, `${r.name}: an exception per tool can`);
    }
  }
  // A module tool whose name says it manages accesses or secrets, in an open area.
  for (const name of ["blog__token_rotate", "blog__secret_get", "blog__grants_set", "blog__approval_set"]) assert.equal(A.canUse(mod(name.split("__")[1], { readOnly: true, default: true }), indep(allManage)), false, name);
  // Upkeep has no exception: installing, updating, backups stay out of every area, even upkeep at manage.
  for (const name of ["maintenance_module_install", "maintenance_core_update", "maintenance_backup_run", "maintenance_catalog_list"]) {
    if (!CORE_TOOL_ROWS.some((r) => r.name === name)) continue;
    assert.equal(A.canUse({ name, readOnly: false, default: false, destructive: false }, indep({ upkeep: "manage" })), false, name);
  }
});

test("people is never opened by a starting point, and only by its own area", () => {
  const contacts = { name: "contacts__contacts_list", readOnly: true, default: true, destructive: false, instanceId: "i-c", moduleId: "contacts", category: "people" };
  const journal = { name: "log_list", readOnly: true, default: true, destructive: false };
  assert.equal(C.categoryOf(journal), "people");
  for (const tool of [contacts, journal]) {
    assert.equal(A.canUse(tool, indep({ ...C.READ_ALL_START })), false, `${tool.name}: "read everything" leaves people out`);
    // The journal is kept out of every profile in coreTools.ts: level manage.
    const needed = C.levelOf(tool);
    assert.equal(A.canUse(tool, indep({ ...C.READ_ALL_START, people: needed })), true, `${tool.name}: given on purpose (${needed})`);
  }
  assert.equal(A.canUse(journal, indep({ ...C.READ_ALL_START, people: "read" })), false);
  assert.equal(A.canUse(TOOLS.read, indep({ ...C.READ_ALL_START })), true);
  // A tool on the closed list is in people whatever its provider says.
  assert.equal(A.canUse({ ...contacts, category: "content" }, indep({ ...C.READ_ALL_START, content: "manage" })), false);
});

test("two instances of one module are granted together by their area; an exception can still close one", () => {
  const one = mod("create_draft"), two = { ...one, name: "blog-2__create_draft", instanceId: "i-blog-2" };
  assert.deepEqual([one, two].map((t) => A.canUse(t, indep({ content: "prepare" }))), [true, true]);
  assert.deepEqual([one, two].map((t) => A.canUse(t, indep({ content: "prepare" }, { grants: { [two.name]: false } }))), [true, false]);
});

test("scope read: an area never goes beyond read (no write, no sensitive read), whatever its level", () => {
  const sensitive = mod("alert_templates_get", { readOnly: true, default: false });
  assert.equal(C.levelOf(sensitive), "manage");
  const ro = (levels, over) => ({ scope: "read", grants: {}, categoryLevels: levels, ...over });
  assert.equal(A.canUse(TOOLS.read, ro({ content: "manage" })), true);
  assert.equal(A.canUse(sensitive, ro({ content: "manage" })), false, "sensitive read needs manage: capped at read");
  assert.equal(A.canUse(sensitive, indep({ content: "manage" })), true, "the same under a writing access");
  for (const t of [TOOLS.prepare, TOOLS.publish, TOOLS.manage]) assert.equal(A.canUse(t, ro({ content: "manage" }, { grants: { [t.name]: true } })), false, `${t.name}: never a write`);
  assert.equal(A.canUse(TOOLS.read, ro({ content: "none" })), false);
});

test("an area never opens a tool whose declared right waits for the owner's agreement", () => {
  const declared = mod("thing_set", { requires: { right: "blog:open" } });
  const pending = { ...declared, ackPending: true, rightIsNew: true };
  const agreed = { ...declared, rightIsNew: true };
  assert.equal(A.canUse(pending, indep({ content: "manage" })), false, "independent access");
  assert.equal(A.canUse(agreed, indep({ content: "manage" })), true);
  // A legacy personal access whose owner is an administrator: the ceiling lets it through (admin fallback), the area still does not.
  const coarse = { scope: "write", grants: {}, categoryLevels: { content: "manage" }, coarse: true, personal: ADMIN };
  assert.equal(A.canUse(pending, coarse), false);
  assert.equal(A.canUse(pending, { ...coarse, categoryLevels: undefined, grants: { [pending.name]: true } }), true, "old model: unchanged");
});

test("what comes before the areas is unchanged: OAuth refusals, the owner's ceiling, full powers", () => {
  const all = Object.fromEntries(C.MCP_CATEGORIES.map((c) => [c, "manage"]));
  // The owner's ceiling first: a right the owner does not hold.
  const notHeld = mod("create_draft", { requires: { right: "core:entries.delete" } });
  assert.equal(A.canUse(notHeld, { scope: "write", grants: {}, categoryLevels: all, personal: ADMIN }), false);
  const held = mod("create_draft", { requires: { right: "core:entries.edit" } });
  assert.equal(A.canUse(held, { scope: "write", grants: {}, categoryLevels: all, personal: ADMIN }), true);
  assert.equal(A.canUse(held, { scope: "write", grants: {}, categoryLevels: all, personal: { ...ADMIN, active: false } }), false, "inert owner");
  // OAuth: a hard refusal, even with an exception.
  const restore = { name: "maintenance_backup_restore", readOnly: false, default: false, destructive: true };
  assert.equal(A.canUse(restore, { scope: "write", grants: { [restore.name]: true }, categoryLevels: all, oauth: true, personal: { ...ADMIN, tier: "owner" } }), false);
  // Full powers still grant the whole catalogue, minus their exclusions.
  assert.equal(A.canUse(TOOLS.manage, { scope: "write", grants: {}, categoryLevels: {}, fullPowers: true }), true);
  assert.equal(A.canUse(mod("token_rotate"), { scope: "write", grants: {}, categoryLevels: {}, fullPowers: true }), false);
});

test("publishing by area does not bypass approval: the same tools wait for a person exactly as before", () => {
  const personalKey = { scope: "write", grants: {}, categoryLevels: { content: "publish", appearance: "publish" }, personal: ADMIN };
  assert.equal(A.canUse(TOOLS.publish, personalKey), true, "the area opens publishing");
  // Approval is decided elsewhere and never reads the areas.
  assert.equal(approval.toolAlwaysAsks(TOOLS.publish.name, true), true);
  assert.equal(approval.alwaysAsksFirst("entry_publish", true), true);
  assert.equal(approval.alwaysAsksFirst("site_settings_set", true), false, "the white list is unchanged");
  assert.equal(approval.resolveApproval({ personal: true }, false, "direct"), "human");
  assert.ok(ALWAYS_HUMAN.length > 0);
  for (const a of ALWAYS_HUMAN) assert.equal(approval.alwaysAsksFirst(a, false), true, a);
  assert.ok(!/categoryLevels|grantedByAreas/.test(read("src/core/maintenance/approval.ts")));
});
