import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

// (T-095, part 5) The screen BY AREA of an access already in the new model.
//  - pure: the rows (only areas with tools, largest first), the count « n of m » for each level (a tool waiting for the owner's agreement is never counted as allowed,
//    an exception counts as it says), the starting points (« Read everything » never opens `people`: condition C2), the ceilings (read-only access, the owner's
//    rights, an access without owner only goes down) and the clipping on the server;
//  - the server action `setAreaLevelsAction`: right `core:mcp.tokens`, stale fingerprint refused, levels clipped, « Manage » only with its confirmation, journal
//    `mcp.areas.set` with the counts before and after, the exceptions (`grants`) never touched, and publishing by area still waits for a person.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const C = await import("@/core/services/mcp/categories");
const S = await import("@/core/services/mcp/areaScreen");
const T = await import("@/core/services/mcp/tokens");
const PA = await import("@/core/personalAi/service");
const P = await import("@/core/platform");
const MS = await import("@/core/maintenance/settings");
const POL = await import("@/core/personalAi/policy");
const Roles = await import("@/core/auth/roles");
const { columnsOf } = await import("@/core/auth/rights");
const { setSetting } = await import("@/core/settings");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const Actions = await import("@/app/admin/(panel)/assistants/actions");
after(() => db.close());

// ── Pure ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const ownerAll = { ownerId: "u1", active: true, tier: "owner", rights: new Set(), fingerprint: "x" };
const ownerEditor = { ownerId: "u2", active: true, tier: "editor", rights: new Set(), fingerprint: "y" };
const blog = (name, extra = {}) => ({ name: `blog__${name}`, title: name, readOnly: false, default: false, destructive: false, instanceId: "i-blog", moduleId: "blog", category: "content", requires: { tier: "editor" }, ...extra });
const live = (name, extra = {}) => ({ name: `bot__${name}`, title: name, readOnly: true, default: true, destructive: false, instanceId: "i-bot", moduleId: "bot", category: "live", requires: { tier: "editor" }, ...extra });
const CAT = [
  blog("list_entries", { readOnly: true, default: true }), blog("get_entry", { readOnly: true, default: true }), blog("create_draft"), blog("publish"),
  blog("delete_entry", { destructive: true, requires: { tier: "admin" } }),
  live("commands_list"), live("timers_list", { ackPending: true }),
  { name: "contacts__contacts_list", title: "contacts", readOnly: true, default: true, destructive: false, instanceId: "i-contacts", moduleId: "contacts", category: "people", requires: { tier: "editor" } },
  { name: "old__hidden", title: "hidden", readOnly: true, default: true, destructive: false, instanceId: "i-old", moduleId: "old", category: "audience", instanceOptedOut: true, requires: { tier: "editor" } },
];
const access = (levels, extra = {}) => ({ scope: "write", grants: {}, personal: ownerAll, categoryLevels: levels, ...extra });
const row = (rows, area) => rows.find((r) => r.area === area);

test("rows: only areas with tools on this site (a withdrawn instance counts nowhere), the largest first; each row counts « n of m » for every level", () => {
  const rows = S.areaRows(access({ content: "read" }), CAT);
  assert.deepEqual(rows.map((r) => r.area), ["content", "live", "people"], "audience (only a withdrawn tool) is not shown; content (5) before live (2) before people (1)");
  const content = row(rows, "content");
  assert.deepEqual(C.MCP_LEVELS.map((l) => S.areaCount(content, l).allowed), [0, 2, 3, 4, 5]);
  assert.deepEqual(S.areaCount(content, "read"), { allowed: 2, total: 5, exceptions: 0, pending: 0 });
  assert.equal(content.level, "read");
});

test("a tool waiting for the owner's agreement is shown as pending, never counted as allowed, whatever the level", () => {
  const l = row(S.areaRows(access({ live: "manage" }), CAT), "live");
  for (const level of C.MCP_LEVELS.slice(1)) assert.deepEqual(S.areaCount(l, level), { allowed: 1, total: 2, exceptions: 0, pending: 1 }, level);
  assert.equal(l.tools.find((t) => t.name === "bot__timers_list").pending, true);
});

test("an exception counts as it says, whatever the level of its area, and is counted as an exception", () => {
  const rows = S.areaRows(access({ content: "manage" }, { grants: { "blog__delete_entry": false, "blog__publish": true } }), CAT);
  const content = row(rows, "content");
  assert.equal(S.areaCount(content, "manage").allowed, 4, "delete refused by its exception");
  assert.equal(S.areaCount(content, "none").allowed, 1, "publish allowed by its exception");
  assert.equal(S.areaCount(content, "none").exceptions, 2);
});

test("starting points: « Read everything » and « Prepare » never open `people` (C2); « Nothing » closes every area", () => {
  const rows = S.areaRows(access({ people: "read", content: "manage" }), CAT);
  assert.deepEqual(S.startingRowLevels("readAll", rows), { content: "read", live: "read", people: "none" });
  assert.deepEqual(S.startingRowLevels("prepare", rows), { content: "prepare", live: "prepare", people: "none" });
  assert.deepEqual(S.startingRowLevels("none", rows), { content: "none", live: "none", people: "none" });
  assert.equal(C.READ_ALL_START.people, "none");
  for (const s of C.STARTING_POINTS) assert.equal(C.startingLevels(s).people, "none", s);
});

test("ceilings: a read-only access offers Read at most; the owner's rights stop the list; an access without owner only goes down", () => {
  const ro = S.areaRows(access({ content: "read" }, { scope: "read" }), CAT);
  assert.deepEqual([row(ro, "content").max, row(ro, "content").reason], ["read", "scope"]);
  assert.equal(S.clipLevel(row(ro, "content"), "publish"), "read");
  assert.deepEqual(S.levelsToWrite(access({ content: "read" }, { scope: "read" }), ro, { content: "manage", live: "prepare" }), { content: "read", live: "read" });
  // An editor may not delete entries (admin): the list stops at Publish in Content, the server clips "manage" to it.
  const ed = S.areaRows(access({ content: "read" }, { personal: ownerEditor }), CAT);
  assert.deepEqual([row(ed, "content").max, row(ed, "content").reason], ["publish", "owner"]);
  assert.equal(S.clipLevel(row(ed, "content"), "manage"), "publish");
  assert.equal(row(ed, "live").max, "manage", "no tool of a higher level here: nothing stops it");
  // No owner: never above the stored level.
  const lone = S.areaRows(access({ content: "prepare" }, { personal: undefined }), CAT);
  assert.deepEqual([row(lone, "content").max, row(lone, "content").reason], ["prepare", "noOwner"]);
  assert.equal(S.clipLevel(row(lone, "content"), "publish"), "prepare");
  assert.equal(S.clipLevel(row(lone, "content"), "read"), "read");
  // A stored level above what the owner may give now is kept as is, or lowered, never raised.
  const above = row(S.areaRows(access({ content: "manage" }, { personal: ownerEditor }), CAT), "content");
  assert.equal(S.clipLevel(above, "manage"), "manage");
  assert.equal(S.clipLevel(above, "prepare"), "prepare");
});

test("« Manage » names the actions it would newly open; the fingerprint changes with the stored levels, the exceptions and the catalogue", () => {
  const rows = S.areaRows(access({ content: "publish" }), CAT);
  assert.deepEqual(S.newlyManaged(row(rows, "content")).map((t) => t.name), ["blog__delete_entry"]);
  const a = S.screenFingerprint(access({ content: "publish" }), rows);
  assert.equal(S.screenFingerprint(access({ content: "publish" }), S.areaRows(access({ content: "publish" }), CAT)), a);
  assert.notEqual(S.screenFingerprint(access({ content: "read" }), S.areaRows(access({ content: "read" }), CAT)), a);
  assert.notEqual(S.screenFingerprint(access({ content: "publish" }, { grants: { x: true } }), rows), a);
  assert.notEqual(S.screenFingerprint(access({ content: "publish" }), S.areaRows(access({ content: "publish" }), [...CAT, live("late")])), a);
});

// ── The server action ────────────────────────────────────────────────────────────────────────────────────────────────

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
  U = { owner: await mk("etoile_nord", "owner"), admin: await mk("camille", "admin"), editor: await mk("lune_douce", "editor") };
  await Roles.syncSystemAssignments();
});
const as = (u) => { globalThis.curiosaTestSession = { user: { id: u.id, sv: u.sessionVersion ?? 0 } }; };
const rpc = (token, body) => handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), P.listMcpTools);
const listed = async (code) => (await (await rpc(code, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json()).result.tools.map((t) => t.name).sort();
async function call(code, name, args = {}) {
  const body = await (await rpc(code, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).json();
  if (body.error) return { error: body.error.message };
  const text = body.result.content[0].text;
  let value; try { value = JSON.parse(text); } catch { value = text; }
  return body.result.isError ? { error: text } : { value };
}
async function byArea(user, levels, name = "Claude") {
  const r = await PA.createPersonalAccess(user.id, { password: PASSWORD, level: "assistant", name });
  assert.equal(r.ok, true, r.reason);
  await T.saveTokenCategoryLevels(r.id, levels);
  return r;
}
/** (T-095 part 7) An access of the OLD model (a new access is born by area): the rights the old model gave the level, levels cleared. */
async function oldAccess(user, level, name) {
  const r = await PA.createPersonalAccess(user.id, { password: PASSWORD, level, name });
  assert.equal(r.ok, true, r.reason);
  const old = await PA.legacyLevelRights(user.id, level);
  await prisma.apiToken.update({ where: { id: r.id }, data: { scope: old.scope, grants: JSON.stringify(old.grants), categoryLevels: null } });
  return r;
}
async function screenOf(id) {
  const token = await T.getTokenGrants(id);
  const acc = { ...token, categoryLevels: token.categoryLevels };
  const rows = S.areaRows(acc, await P.listMcpToolCatalogue());
  return { rows, fingerprint: S.screenFingerprint(acc, rows), access: acc };
}
const form = (levels, confirm = "") => { const f = new FormData(); for (const [a, l] of Object.entries(levels)) f.set(`level.${a}`, l); f.set("confirmManage", confirm); f.set("start", "readAll"); return f; };
const stored = async (id) => C.parseCategoryLevels((await prisma.apiToken.findUnique({ where: { id } })).categoryLevels);

test("the action: right core:mcp.tokens checked on the server; a stale screen writes nothing; nothing is written before the save", async () => {
  const a = await byArea(U.owner, { content: "read" });
  const { fingerprint } = await screenOf(a.id);
  as(U.editor);
  await assert.rejects(Actions.setAreaLevelsAction(a.id, fingerprint, null, form({ appearance: "read" })));
  assert.deepEqual(await stored(a.id), { content: "read" }, "an editor changes nothing");
  as(U.owner);
  assert.deepEqual(await Actions.setAreaLevelsAction(a.id, "stale", null, form({ appearance: "read" })), { error: "The rights of this access changed in the meantime. Reload the page, then try again." });
  // The exceptions changed after the screen was drawn: the old fingerprint is refused.
  await T.saveTokenGrants(a.id, { ...JSON.parse((await prisma.apiToken.findUnique({ where: { id: a.id } })).grants), site_info: false });
  assert.ok((await Actions.setAreaLevelsAction(a.id, fingerprint, null, form({ appearance: "read" }))).error);
  assert.deepEqual(await stored(a.id), { content: "read" });
  assert.equal(await prisma.auditLog.count({ where: { action: "mcp.areas.set" } }), 0);
  // The row changed between the check and the write: the single conditional statement writes nothing.
  const row_ = await prisma.apiToken.findUnique({ where: { id: a.id } });
  assert.equal(await T.saveAreaLevelsIfUnchanged(a.id, { scope: row_.scope, grants: row_.grants, categoryLevels: "{}" }, { appearance: "read" }), false);
  // An access of the old model has no screen by area.
  const old = await oldAccess(U.owner, "assistant", "Old");
  assert.ok((await Actions.setAreaLevelsAction(old.id, fingerprint, null, form({ appearance: "read" }))).error);
  assert.equal((await prisma.apiToken.findUnique({ where: { id: old.id } })).categoryLevels, null);
});

test("the action writes the levels, keeps the exceptions, journals the counts before and after, and the assistant sees exactly what the screen counted", async () => {
  const a = await byArea(U.owner, { content: "read" });
  const grantsBefore = (await prisma.apiToken.findUnique({ where: { id: a.id } })).grants;
  const s = await screenOf(a.id);
  const before = (await listed(a.code)).length;
  as(U.owner);
  const wanted = { content: "prepare", appearance: "read" };
  const expected = s.rows.reduce((n, r) => n + S.areaCount(r, wanted[r.area] ?? r.level).allowed, 0);
  const answer = await Actions.setAreaLevelsAction(a.id, s.fingerprint, null, form(wanted));
  assert.deepEqual(answer, { ok: `Areas saved: ${expected} actions allowed.` });
  assert.deepEqual(await stored(a.id), { content: "prepare", appearance: "read" });
  assert.equal((await prisma.apiToken.findUnique({ where: { id: a.id } })).grants, grantsBefore, "the exceptions are never touched");
  assert.equal((await listed(a.code)).length, expected, "what the screen counted is what the assistant gets");
  const line = await prisma.auditLog.findFirst({ where: { action: "mcp.areas.set" } });
  assert.equal(line?.actor, "etoile_nord@example.org");
  assert.equal(line.target, `Claude: ${before} allowed before, ${expected} after; appearance=none>read, content=read>prepare`);
  // The same levels again: said saved, no second line.
  const again = await screenOf(a.id);
  assert.ok((await Actions.setAreaLevelsAction(a.id, again.fingerprint, null, form(wanted))).ok);
  assert.equal(await prisma.auditLog.count({ where: { action: "mcp.areas.set" } }), 1);
});

test("« Read everything » sent by the page never opens people; a pending tool is never counted, and « Manage » needs its confirmation", async () => {
  const a = await byArea(U.owner, {});
  const s = await screenOf(a.id);
  as(U.owner);
  const start = S.startingRowLevels("readAll", s.rows);
  assert.equal(start.people ?? "none", "none");
  assert.ok((await Actions.setAreaLevelsAction(a.id, s.fingerprint, null, form(start))).ok);
  assert.equal((await stored(a.id)).people, undefined, "people stays at None");
  assert.ok(!(await listed(a.code)).includes("log_list"), "the site journal is not opened");
  // Manage on upkeep opens actions that cannot be undone: refused without the confirmation, written with it.
  const s2 = await screenOf(a.id);
  const upkeep = s2.rows.find((r) => r.area === "upkeep");
  assert.ok(S.newlyManaged(upkeep).length > 0);
  const refused = await Actions.setAreaLevelsAction(a.id, s2.fingerprint, null, form({ upkeep: "manage" }));
  assert.deepEqual(refused, { error: "Confirm the level Manage for Site upkeep, then save." });
  assert.equal((await stored(a.id)).upkeep, "read");
  assert.ok((await Actions.setAreaLevelsAction(a.id, s2.fingerprint, null, form({ upkeep: "manage" }, "upkeep"))).ok);
  assert.equal((await stored(a.id)).upkeep, "manage");
  // A tool whose right waits for the owner's agreement is not counted as allowed by its area.
  const pend = { name: "late__late_write", title: "late", readOnly: false, default: false, destructive: false, instanceId: "i-late", moduleId: "late", category: "upkeep", ackPending: true, requires: { tier: "editor" } };
  const r = S.areaRows({ ...s2.access, categoryLevels: { upkeep: "manage" } }, [pend]);
  assert.deepEqual(S.areaCount(r[0], "manage"), { allowed: 0, total: 1, exceptions: 0, pending: 1 });
});

test("an editor's access: the owner's ceiling clips the levels on the server, never above what the editor may give", async () => {
  await POL.setPersonOverride(U.editor.id, "allow");
  const a = await byArea(U.editor, { upkeep: "read" });
  const s = await screenOf(a.id);
  const upkeep = s.rows.find((r) => r.area === "upkeep");
  assert.equal(upkeep.reason, "owner");
  assert.notEqual(upkeep.max, "manage");
  as(U.owner);
  assert.ok((await Actions.setAreaLevelsAction(a.id, s.fingerprint, null, form({ upkeep: "manage" }, "upkeep"))).ok);
  assert.equal((await stored(a.id)).upkeep ?? "none", upkeep.max === "none" ? "none" : upkeep.max, "clipped to what the owner may give");
});

test("a read-only access: every area at Read at most, whatever is sent", async () => {
  const r = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level: "read", name: "Lecteur" });
  assert.equal(r.ok, true);
  await T.saveTokenCategoryLevels(r.id, { content: "read" });
  const s = await screenOf(r.id);
  assert.ok(s.rows.every((x) => x.max === "read" && x.reason === "scope"));
  as(U.owner);
  assert.ok((await Actions.setAreaLevelsAction(r.id, s.fingerprint, null, form({ content: "manage", appearance: "publish" }, "content,appearance"))).ok);
  assert.deepEqual(await stored(r.id), { content: "read", appearance: "read" });
});

test("publishing by area never bypasses approval: after the screen gives Publish to Appearance, a change of the site identity waits for a person", async () => {
  const a = await byArea(U.owner, {});
  await MS.setApprovalMode(a.id, "direct");
  const s = await screenOf(a.id);
  as(U.owner);
  assert.ok((await Actions.setAreaLevelsAction(a.id, s.fingerprint, null, form({ appearance: "publish" }))).ok);
  assert.equal(await MS.getApprovalMode(a.id), "direct", "the approval setting is untouched");
  assert.ok((await listed(a.code)).includes("site_settings_set"), "the area opened it");
  // The site policy does not let a personal access act without asking: the change is a request a person approves.
  const asked = await call(a.code, "site_settings_set", { name: { en: "Brume" } });
  assert.equal(asked.value?.status, "pending_approval", JSON.stringify(asked));
  assert.ok(!/categoryLevels|grantedByAreas|areaScreen/.test(fs.readFileSync("src/core/maintenance/approval.ts", "utf8")), "approval reads no area");
});

test("N-455-1: the person's own rights change on an access set by area adds exceptions on top of the stored ones, never drops a refusal", async () => {
  const a = await byArea(U.owner, { upkeep: "read" });
  await T.saveTokenGrants(a.id, { site_info: false, maintenance_status: true });
  const r = await PA.setOwnPersonalGrants(U.owner.id, a.id, { maintenance_check_updates: false, redirects_list: true });
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse((await prisma.apiToken.findUnique({ where: { id: a.id } })).grants), { site_info: false, maintenance_status: true, maintenance_check_updates: false, redirects_list: true });
  assert.deepEqual(await stored(a.id), { upkeep: "read" }, "the levels are untouched");
  assert.ok(!(await listed(a.code)).includes("site_info"), "the stored refusal still holds");
  // The old model keeps its rule: the boxes sent replace the stored ones.
  const old = await oldAccess(U.owner, "assistant", "Old");
  await PA.setOwnPersonalGrants(U.owner.id, old.id, { site_info: false });
  assert.deepEqual(JSON.parse((await prisma.apiToken.findUnique({ where: { id: old.id } })).grants), { site_info: false });
});

// ── Texts: FR/EN parity and the ergonomics kit (R9, R10, R11, R13, R29) ─────────────────────────────────────────────────

test("texts of the screen: same keys and variables in French and English, no forbidden word, tone, short labels and helps out of the '?'", async () => {
  const { forbiddenWords, toneProblems, labelProblems, HELP_INLINE_MAX } = await import("../../testsupport/ergonomics.mjs");
  const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
  const keys = Object.keys(fr).filter((k) => k.startsWith("assistants.areas.screen.")).sort();
  assert.deepEqual(Object.keys(en).filter((k) => k.startsWith("assistants.areas.screen.")).sort(), keys);
  assert.ok(keys.length >= 30, `${keys.length} keys`);
  const vars = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  // Labels (a list, a header, a button, a choice) and texts shown without a "?" (the rest goes in a "?" bubble: the help of a level, of a starting point, of a limit).
  const LABELS = /\.(title|start|readAll|prepare|none|level|allowed|save|more|manageConfirm|manageCancel|selectName)$/;
  const INLINE = /\.(count|countTitle|exceptions|exceptions\.one|pending|preview|saved|changed|confirmNeeded)$/;
  for (const [lang, d] of [["fr", fr], ["en", en]]) for (const k of keys) {
    assert.equal(vars(d[k]), vars(fr[k]), `${lang} ${k}: variables`);
    assert.deepEqual(forbiddenWords(d[k], "core"), [], `${lang} ${k}: forbidden word`);
    assert.deepEqual(toneProblems(d[k], lang), [], `${lang} ${k}: tone`);
    if (LABELS.test(k)) assert.deepEqual(labelProblems(d[k]), [], `${lang} ${k}: label`);
    if (INLINE.test(k) && !/\.(preview|saved|changed|confirmNeeded)$/.test(k)) assert.ok(d[k].length <= HELP_INLINE_MAX, `${lang} ${k}: short`);
  }
  // Never « thème » nor « catégorie » on screen: the words are « Domaine » / « Area ».
  for (const k of keys) assert.ok(!/thème|catégorie/i.test(fr[k]) && !/\b(theme|category)\b/i.test(en[k]), k);
  assert.equal(fr["assistants.areas.screen.title"], "Par domaine");
  assert.deepEqual(["none", "read", "prepare", "publish", "manage"].map((l) => fr[`aim.areaLevel.${l}`]), ["Aucun", "Lire", "Préparer", "Publier", "Administrer"]);
});

test("R4 (C-456-1): at most 5 visible fields: the starting point and 4 level lists; every other area is folded under « Other areas (n) »", () => {
  const src = fs.readFileSync("src/components/admin/AreaLevelsEditor.tsx", "utf8");
  assert.match(src, /export const OPEN_ROWS = 4;/);
  assert.match(src, /const open = rows\.slice\(0, OPEN_ROWS\);/);
  assert.match(src, /const rest = rows\.slice\(OPEN_ROWS\);/);
  assert.match(src, /fill\(labels\.more, \{ n: rest\.length \}\)/, "the count of the fold is the number of folded areas");
});
