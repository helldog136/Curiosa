import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

// (T-095, part 4) Converting an access of the old model to rights BY AREA, with the same rights.
//  - pure: `proposeAreas` on the catalogue of the frozen baseline of part 3 (core tools, the content engine ×2, the test modules and every module of the modules
//    repository) × every kind of access × the grant sets of the baseline and random ones: same `canUse`, same rule per tool, and an OLD core reading the converted
//    row never allows more (condition C3: a `false` is never deleted, a tool granted by default and not held is refused in so many words);
//  - accesses whose rights do not go through the boxes (full powers, a key with full powers, legacy, no owner) are left in the old model (condition C-453-2);
//  - the server action: right `core:mcp.tokens`, the preview's fingerprint, one conditional write, idempotent, journal `mcp.areas.convert`, approval untouched.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const A = await import("@/core/services/mcp/access");
const C = await import("@/core/services/mcp/categories");
const V = await import("@/core/services/mcp/areaConversion");
const G = await import("@/core/services/mcp/grantChanges");
const T = await import("@/core/services/mcp/tokens");
const FP = await import("@/core/services/mcp/fullPowers");
const PA = await import("@/core/personalAi/service");
const P = await import("@/core/platform");
const MS = await import("@/core/maintenance/settings");
const Roles = await import("@/core/auth/roles");
const { columnsOf } = await import("@/core/auth/rights");
const { setSetting } = await import("@/core/settings");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const Actions = await import("@/app/admin/(panel)/assistants/actions");
after(() => db.close());

// ── Pure: the baseline catalogue × accesses ──────────────────────────────────────────────────────────────────────────────

const baseline = JSON.parse(fs.readFileSync("tests/fixtures/mcp-old-model/baseline.json", "utf8"));
const tools = baseline.tools;
const owner = (k) => ({ ...baseline.owners[k], rights: new Set(baseline.owners[k].rights) });
const tokenOf = (kind, scope, grants) => {
  const k = baseline.kinds[kind];
  return { scope, grants, ...(k.fullPowers ? { fullPowers: true } : {}), ...(k.coarse ? { coarse: true } : {}), ...(k.oauth ? { oauth: true } : {}), ...(k.keyPowers ? { keyPowers: true } : {}), ...(k.personal ? { personal: owner(k.personal) } : {}) };
};
const CONVERTIBLE = ["strictOwner", "strictAdmin", "strictEditor", "strictInert", "oauth"];
const KEPT = { independent: "noOwner", independentFull: "fullPowers", coarseAdmin: "coarse", coarseEditor: "coarse", coarseFull: "fullPowers", keyPowers: "keyPowers", oauthKeyPowers: "keyPowers", coarseKeyPowers: "keyPowers", strictFullFlag: "fullPowers" };
const converted = (token, p) => ({ ...token, grants: p.grants, categoryLevels: p.levels });

/** Everything the conversion promises, tool by tool, for one access. Returns the number of answers compared. */
function assertSame(token, p, where) {
  assert.equal(p.ok, true, `${where}: ${p.reason}`);
  const after = converted(token, p);
  for (const t of tools) {
    assert.equal(A.canUse(t, after), A.canUse(t, token), `${where}: canUse ${t.name}`);
    // (part 8) Not for a tool listed whatever the rights: no rule ever decided it, `canUse` above is compared.
    if (!A.ALWAYS_LISTED.has(t.name)) assert.equal(A.grantedInModel(t, after), A.isGranted(t, token.grants), `${where}: rule ${t.name}`);
    // An OLD core ignores categoryLevels and reads grants + defaults: never more than before (C3).
    // (part 8) Not for a tool listed whatever the rights: every core lists it, its box never decided anything.
    if (A.isGranted(t, p.grants) && !A.ALWAYS_LISTED.has(t.name)) assert.equal(A.isGranted(t, token.grants), true, `${where}: old core would widen ${t.name}`);
  }
  // C3: every `false` box survives; the maintenance marker too.
  for (const [n, v] of Object.entries(token.grants)) if (v === false && !A.ALWAYS_LISTED.has(n)) assert.equal(p.grants[n], false, `${where}: false box ${n} kept`);
  // (part 8) A `false` on a tool listed whatever the rights is dropped: by area « Never » would refuse it, in the old model it never did anything.
  for (const n of A.ALWAYS_LISTED) assert.notEqual(p.grants[n], false, `${where}: ${n} stays listed`);
  if (token.grants[A.MAINTENANCE_PROFILE] === true) assert.equal(p.grants[A.MAINTENANCE_PROFILE], true);
  assert.equal(p.before, p.after, where);
  return tools.length * 3;
}

test("PROPERTY on the baseline: every convertible access keeps exactly its rights; the others are left in the old model with their reason", () => {
  let compared = 0;
  let converted_ = 0;
  for (const kind of Object.keys(baseline.kinds)) for (const scope of ["read", "write"]) for (const set of Object.keys(baseline.grantSets)) {
    const token = tokenOf(kind, scope, baseline.grantSets[set]);
    const p = V.proposeAreas(token, tools);
    const where = `${kind} / ${scope} / ${set}`;
    if (CONVERTIBLE.includes(kind)) { compared += assertSame(token, p, where); converted_++; }
    else assert.deepEqual(p, { ok: false, reason: KEPT[kind] }, where);
  }
  assert.equal(converted_, CONVERTIBLE.length * 2 * Object.keys(baseline.grantSets).length);
  assert.ok(compared > 50_000, `${compared} answers compared`);
});

/** A small seeded generator: the same random accesses on every run. */
function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0; return s / 2 ** 32; }; }

test("PROPERTY on random accesses: 300 random box sets × convertible kinds × scopes give E' == E", () => {
  const r = rng(95);
  const names = [...new Set(tools.map((t) => t.name))];
  let n = 0;
  for (let i = 0; i < 300; i++) {
    const density = r();
    const grants = {};
    for (const name of names) { const x = r(); if (x < density / 2) grants[name] = true; else if (x < density) grants[name] = false; }
    if (r() < 0.2) grants[A.MAINTENANCE_PROFILE] = true;
    const kind = CONVERTIBLE[Math.floor(r() * CONVERTIBLE.length)];
    const scope = r() < 0.3 ? "read" : "write";
    const token = tokenOf(kind, scope, grants);
    assertSame(token, V.proposeAreas(token, tools), `random #${i} ${kind}/${scope}`);
    n++;
  }
  assert.equal(n, 300);
});

test("the levels: the highest level whose every tool is held, never above the highest tool of the area here, never above read for a read-only access", () => {
  const content = (name, extra = {}) => ({ name: `blog__${name}`, readOnly: false, default: false, destructive: false, instanceId: "i-blog", category: "content", ...extra });
  const cat = [content("list_entries", { readOnly: true, default: true }), content("create_draft"), content("publish"), content("delete_entry", { destructive: true })];
  const personal = owner("owner");
  const levels = (grants, scope = "write") => V.proposeAreas({ scope, grants, personal }, cat);
  assert.deepEqual(levels({}).levels, { content: "read" });
  assert.deepEqual(levels({ "blog__create_draft": true }).levels, { content: "prepare" });
  assert.deepEqual(levels({ "blog__create_draft": true, "blog__publish": true }).levels, { content: "publish" });
  assert.deepEqual(levels({ "blog__create_draft": true, "blog__publish": true, "blog__delete_entry": true }).levels, { content: "manage" });
  // Publishing held without drafting: the area stays at read, publishing is an exception.
  const gap = levels({ "blog__publish": true });
  assert.deepEqual([gap.levels, gap.allowedApart], [{ content: "read" }, ["blog__publish"]]);
  assert.deepEqual(levels({ "blog__create_draft": true, "blog__publish": true, "blog__delete_entry": true }, "read").levels, { content: "read" }, "read-only access: read at most");
  // No evidence, no level: an area with only reads here stays at read even when everything is held.
  assert.deepEqual(V.proposeAreas({ scope: "write", grants: {}, personal }, [cat[0]]).levels, { content: "read" });
  // Nothing held in an area whose only tool is of a high level: "none", never the levels below it given on no evidence (people, upkeep).
  const onlyManage = [content("delete_entry", { destructive: true })];
  assert.deepEqual(V.proposeAreas({ scope: "write", grants: {}, personal }, onlyManage).levels, {});
  assert.deepEqual(V.proposeAreas({ scope: "write", grants: { "blog__delete_entry": true }, personal }, onlyManage).levels, { content: "manage" });
  const logList = tools.find((t) => t.name === "log_list");
  assert.equal(C.levelOf(logList) === "read" || C.levelOf(logList) === "manage", true);
  assert.equal(V.proposeAreas({ scope: "write", grants: { log_list: false }, personal }, [logList]).levels.people, undefined, "people: nothing held, nothing opened");
  // An area with no tool on the site is not given any level (a module added later in it gets nothing).
  const p = levels({});
  assert.deepEqual(p.areas, [{ area: "content", level: "read" }]);
  assert.equal(p.levels.live, undefined);
});

test("people: the area is never opened beyond what the access held; a revoked read of people stays refused", () => {
  const people = tools.filter((t) => C.categoryOf(t) === "people");
  assert.ok(people.length >= 5);
  const personal = owner("owner");
  const off = { [people[0].name]: false };
  const p = V.proposeAreas({ scope: "write", grants: off, personal }, tools);
  assert.equal(p.ok, true);
  assert.equal(p.grants[people[0].name], false);
  for (const t of people) assert.equal(A.grantedInModel(t, { scope: "write", grants: p.grants, categoryLevels: p.levels }), A.isGranted(t, off), t.name);
  // Holding nothing at all (every box off): no area is opened, people included.
  const none = Object.fromEntries(tools.map((t) => [t.name, false]));
  const q = V.proposeAreas({ scope: "write", grants: none, personal }, tools);
  assert.deepEqual(q.levels, {});
});

test("C3: a `false` box is never deleted, a tool granted by default that the access does not hold is refused in so many words, and an OLD core re-reading the row refuses it", () => {
  const read = { name: "notes__notes_read", readOnly: true, default: true, destructive: false, instanceId: "i-n", category: "audience" };
  const write = { name: "notes__notes_write", readOnly: false, default: true, destructive: false, instanceId: "i-n", category: "audience" };
  const personal = owner("owner");
  // The owner revoked a default:true read: the area cannot be at read; the false box stays.
  const p = V.proposeAreas({ scope: "write", grants: { [read.name]: false }, personal }, [read, write]);
  assert.equal(p.grants[read.name], false);
  // OLD core emulation: it ignores categoryLevels and reads the boxes and the defaults.
  assert.equal(A.isGranted(read, p.grants), false, "an old core keeps it refused");
  assert.equal(A.canUse(read, { scope: "write", grants: p.grants, personal }), A.canUse(read, { scope: "write", grants: { [read.name]: false }, personal }));
  // Even when the `false` equals what the area gives (setGrant would delete it, "override = default"), the conversion keeps it.
  const none = V.proposeAreas({ scope: "write", grants: { [read.name]: false, [write.name]: false }, personal }, [read, write]);
  assert.deepEqual(none.levels, {});
  assert.deepEqual([none.grants[read.name], none.grants[write.name]], [false, false]);
  // The maintenance profile: module defaults are off for it. Not held, granted by default → an explicit false, so that the row says it without the marker too.
  const m = V.proposeAreas({ scope: "write", grants: { [A.MAINTENANCE_PROFILE]: true }, personal }, [read, write]);
  assert.deepEqual([m.grants[read.name], m.grants[write.name], m.grants[A.MAINTENANCE_PROFILE]], [false, false, true]);
  assert.deepEqual(m.refusedApart, [read.name, write.name]);
  for (const t of [read, write]) assert.equal(A.isGranted(t, { [A.MAINTENANCE_PROFILE]: true }), false);
});

test("a redundant `true` box is dropped (the area gives it), never one the area does not give", () => {
  const draft = { name: "blog__create_draft", readOnly: false, default: false, destructive: false, instanceId: "i-blog", category: "content" };
  const list = { name: "blog__list_entries", readOnly: true, default: true, destructive: false, instanceId: "i-blog", category: "content" };
  const install = tools.find((t) => t.name === "maintenance_module_install");
  const personal = owner("owner");
  const p = V.proposeAreas({ scope: "write", grants: { [draft.name]: true, [install.name]: true }, personal }, [draft, list, install]);
  assert.equal(p.levels.content, "prepare");
  assert.equal(Object.hasOwn(p.grants, draft.name), false, "given by the area");
  assert.equal(p.grants[install.name], true, "no area may give it (C1): it stays an exception");
  assert.deepEqual(p.allowedApart, [install.name]);
});

test("sameRights refuses a proposal that would widen, narrow, or let an old core widen; proposeAreas on a converted access says so", () => {
  const draft = { name: "blog__create_draft", readOnly: false, default: false, destructive: false, instanceId: "i-blog", category: "content" };
  const token = { scope: "write", grants: {}, personal: owner("owner") };
  assert.equal(V.sameRights(token, { ...token, categoryLevels: {} }, [draft]), true);
  assert.equal(V.sameRights(token, { ...token, categoryLevels: { content: "prepare" } }, [draft]), false, "wider");
  assert.equal(V.sameRights(token, { ...token, grants: { [draft.name]: true }, categoryLevels: {} }, [draft]), false, "an exception that widens");
  assert.equal(V.sameRights(token, { ...token }, [draft]), false, "not converted");
  const p = V.proposeAreas(token, [draft]);
  assert.deepEqual(V.proposeAreas({ ...token, grants: p.grants, categoryLevels: p.levels }, [draft]), { ok: false, reason: "converted" });
});

test("the fingerprint changes when the boxes or the catalogue change, never otherwise", () => {
  const token = tokenOf("strictAdmin", "write", baseline.grantSets.everyThirdOn);
  const a = V.proposeAreas(token, tools);
  assert.equal(V.proposeAreas(token, tools).fingerprint, a.fingerprint);
  assert.notEqual(V.proposeAreas({ ...token, grants: { ...token.grants, "blog__publish": false } }, tools).fingerprint, a.fingerprint);
  assert.notEqual(V.proposeAreas(token, [...tools, { name: "late__late_read", readOnly: true, default: true, instanceId: "i-late", category: "live" }]).fingerprint, a.fingerprint);
});

test("in the new model, a change on the rights page is an exception written in so many words, never a removed box", () => {
  const read = { name: "x__read", readOnly: true, default: true, destructive: false, instanceId: "i" };
  assert.deepEqual(G.applyGrantChanges({ [read.name]: false }, "write", [read], { [read.name]: true }).grants, {}, "old model: back to the default");
  assert.deepEqual(G.applyGrantChanges({ [read.name]: false }, "write", [read], { [read.name]: true }, true).grants, { [read.name]: true });
  assert.deepEqual(G.applyGrantChanges({}, "write", [read], { [read.name]: false }, true).grants, { [read.name]: false });
});

// ── Stored accesses and the server action ────────────────────────────────────────────────────────────────────────────────

const PASSWORD = "correct horse 12";
let U;
beforeEach(async () => {
  await db.reset();
  PA.resetPersonalPasswordLimits();
  globalThis.curiosaTestSession = null;
  await setSetting("i18n.default", "en");
  await setSetting("i18n.enabled", ["en", "fr"]);
  await setSetting("setup.completed", true);
  const hash = bcrypt.hashSync(PASSWORD, 4);
  const mk = (name, level) => prisma.user.create({ data: { email: `${name}@example.org`, name, passwordHash: hash, ...columnsOf(level) } });
  U = { owner: await mk("etoile_nord", "owner"), editor: await mk("lune_douce", "editor") };
  await Roles.syncSystemAssignments();
});
const as = (u) => { globalThis.curiosaTestSession = { user: { id: u.id, sv: u.sessionVersion ?? 0 } }; };
const rpc = (token, method, params = {}) => handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), P.listMcpTools);
const listed = async (code) => (await (await rpc(code, "tools/list")).json()).result.tools.map((t) => t.name).sort();
const form = (fingerprint) => { const f = new FormData(); f.set("fingerprint", fingerprint); return f; };
async function preview(id) { return V.proposeAreas(await T.getTokenGrants(id), await P.listMcpToolCatalogue()); }
/** (T-095 part 7) A new access is born by area: the conversion is for accesses of the OLD model, so the row is put back into it (the rights the old model gave the level). */
async function personal(name, level = "assistant") {
  const r = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level, name });
  assert.equal(r.ok, true, r.reason);
  const old = await PA.legacyLevelRights(U.owner.id, level);
  await prisma.apiToken.update({ where: { id: r.id }, data: { scope: old.scope, grants: JSON.stringify(old.grants), categoryLevels: null } });
  return r;
}

test("the action converts with the same tools listed, writes once, journals, keeps the approval setting, and a second click changes nothing", async () => {
  const a = await personal("Strict");
  // Hand-picked boxes, including a `false` on a tool granted by default.
  const before = JSON.parse((await prisma.apiToken.findUnique({ where: { id: a.id } })).grants);
  await T.saveTokenGrants(a.id, { ...before, site_info: false, maintenance_status: true });
  await MS.setApprovalMode(a.id, "direct");
  const listedBefore = await listed(a.code);
  const p = await preview(a.id);
  assert.equal(p.ok, true, p.reason);
  as(U.owner);
  assert.deepEqual(await Actions.convertToAreasAction(a.id, null, form(p.fingerprint)), { ok: "Converted: the access now follows its areas." });
  const row = await prisma.apiToken.findUnique({ where: { id: a.id } });
  assert.deepEqual(C.parseCategoryLevels(row.categoryLevels), p.levels);
  assert.deepEqual(JSON.parse(row.grants), p.grants);
  assert.equal(JSON.parse(row.grants).site_info, false, "C3: the false box is in the stored row");
  assert.deepEqual(await listed(a.code), listedBefore, "the assistant sees exactly the same tools");
  assert.equal(await MS.getApprovalMode(a.id), "direct", "approval untouched");
  const line = await prisma.auditLog.findFirst({ where: { action: "mcp.areas.convert" } });
  assert.equal(line?.actor, "etoile_nord@example.org");
  assert.match(line.target, new RegExp(`^Strict: ${p.before} allowed before, ${p.after} after; `));
  // Idempotent: said done, nothing written again, no second line.
  assert.deepEqual(await Actions.convertToAreasAction(a.id, null, form(p.fingerprint)), { ok: "Converted: the access now follows its areas." });
  assert.equal((await prisma.apiToken.findUnique({ where: { id: a.id } })).grants, row.grants);
  assert.equal(await prisma.auditLog.count({ where: { action: "mcp.areas.convert" } }), 1);
  // (T-095 part 7) A change of level is a fresh start FROM THE PRESET of the new level: the access stays set by area, nothing of the old levels is kept.
  assert.equal((await PA.setOwnAccessLevel(U.owner.id, a.id, "read")).ok, true);
  const after = await prisma.apiToken.findUnique({ where: { id: a.id } });
  assert.equal(after.scope, "read");
  assert.deepEqual(C.parseCategoryLevels(after.categoryLevels), Object.fromEntries(Object.entries(C.PRESET_TABLE.read.levels).filter(([, l]) => l !== "none")));
});

test("the action: right core:mcp.tokens checked on the server; a preview that changed writes nothing", async () => {
  const a = await personal("Strict");
  const p = await preview(a.id);
  as(U.editor);
  await assert.rejects(Actions.convertToAreasAction(a.id, null, form(p.fingerprint)));
  assert.equal((await prisma.apiToken.findUnique({ where: { id: a.id } })).categoryLevels, null, "an editor converts nothing");
  as(U.owner);
  assert.deepEqual(await Actions.convertToAreasAction(a.id, null, form("stale")), { error: "The rights changed since the preview. Open it again, then convert." });
  // The boxes changed after the preview was drawn: the old fingerprint is refused.
  await T.saveTokenGrants(a.id, { ...JSON.parse((await prisma.apiToken.findUnique({ where: { id: a.id } })).grants), site_info: false });
  assert.ok((await Actions.convertToAreasAction(a.id, null, form(p.fingerprint))).error);
  assert.equal((await prisma.apiToken.findUnique({ where: { id: a.id } })).categoryLevels, null);
  assert.equal(await prisma.auditLog.count({ where: { action: "mcp.areas.convert" } }), 0);
  // The row changed between the check and the write: the single conditional statement writes nothing.
  const row = await prisma.apiToken.findUnique({ where: { id: a.id } });
  assert.equal(await T.convertTokenToAreas(a.id, { scope: row.scope, grants: "{}", ownerId: row.ownerId }, { content: "read" }, {}), false);
  assert.equal((await prisma.apiToken.findUnique({ where: { id: a.id } })).categoryLevels, null);
});

test("full powers, a key with full powers, a legacy access and an access without owner are left in the old model, untouched", async () => {
  const powers = await personal("Powers");
  assert.equal(await FP.setPersonalKeyFullPowers(powers.id), true);
  const legacyKey = await T.createToken("Legacy", "write", "etoile_nord@example.org");
  const legacy = await T.findTokenId(legacyKey);
  await prisma.apiToken.update({ where: { id: legacy }, data: { ownerId: U.owner.id, coarseCeiling: true } });
  const loneKey = await T.createToken("Lone", "write", "etoile_nord@example.org");
  const lone = await T.findTokenId(loneKey);
  await FP.setFullPowers(lone, true);
  const bare = await T.findTokenId(await T.createToken("Bare", "write", "etoile_nord@example.org"));
  as(U.owner);
  const expected = { [powers.id]: "keyPowers", [legacy]: "coarse", [lone]: "fullPowers", [bare]: "noOwner" };
  for (const [id, reason] of Object.entries(expected)) {
    const access = await T.getTokenGrants(id);
    const p = V.proposeAreas(access, await P.listMcpToolCatalogue());
    assert.deepEqual(p, { ok: false, reason }, id);
    const rowBefore = await prisma.apiToken.findUnique({ where: { id } });
    const answer = await Actions.convertToAreasAction(id, null, form("anything"));
    assert.ok(answer.error, id);
    const rowAfter = await prisma.apiToken.findUnique({ where: { id } });
    assert.deepEqual([rowAfter.categoryLevels, rowAfter.grants], [null, rowBefore.grants], `${id} untouched`);
  }
  assert.equal(V.conversionRefusal({ scope: "write", grants: {}, fullPowers: true }), "fullPowers");
  assert.equal(await prisma.auditLog.count({ where: { action: "mcp.areas.convert" } }), 0);
});

test("a converted access: rights page changes are exceptions, 'back to defaults' is refused, 'turn everything off' still works", async () => {
  const a = await personal("Strict");
  as(U.owner);
  const p = await preview(a.id);
  await Actions.convertToAreasAction(a.id, null, form(p.fingerprint));
  const r = await Actions.applyGrantsAction(a.id, { site_info: false });
  assert.deepEqual(r.applied, ["site_info"]);
  assert.equal(JSON.parse((await prisma.apiToken.findUnique({ where: { id: a.id } })).grants).site_info, false);
  await Actions.applyGrantsAction(a.id, { site_info: true });
  assert.equal(JSON.parse((await prisma.apiToken.findUnique({ where: { id: a.id } })).grants).site_info, true, "written, not removed");
  assert.ok((await Actions.resetGrantsAction(a.id, null, "defaults")).error);
  assert.ok((await Actions.resetGrantsAction(a.id, null, "none")).ok);
  assert.deepEqual(await listed(a.code), ["maintenance_available_operations", "maintenance_my_access"]);
});
