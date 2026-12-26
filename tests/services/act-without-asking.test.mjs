import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";
import { makeTempDir } from "../helpers/tmp.mjs";

// T-038 "Act without asking": the owner-only site switch (password to turn on, turning off sends everything back to asking first), the choice per personal key (never an OAuth
// connection, also for a key with full powers), full powers for a personal key (owner + password, ceiling first, neverForPersonal), updates and removals that always wait,
// and the firm rule: nothing changes for independent, legacy (coarse) and earlier personal accesses. Real tools, real database.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const T = await import("@/core/services/mcp/tokens");
const A = await import("@/core/services/mcp/access");
const FP = await import("@/core/services/mcp/fullPowers");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const P = await import("@/core/platform");
const D = await import("@/core/maintenance/deps");
const M = await import("@/core/maintenance/actions");
const S = await import("@/core/maintenance/settings");
const AP = await import("@/core/maintenance/approval");
const OPS = await import("@/core/maintenance/operations");
const C = await import("@/core/modules/compat");
const PA = { ...(await import("@/core/personalAi/service")), ...(await import("@/core/personalAi/approvalService")) };
const DIR = await import("@/core/personalAi/direct");
const POL = await import("@/core/personalAi/policy");
const Roles = await import("@/core/auth/roles");
const { columnsOf } = await import("@/core/auth/rights");

const PASSWORD = "correct horse 12";
let U;
const app = makeTempDir("curiosa-app-");
fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ version: "0.1.14" }));
fs.writeFileSync(path.join(app, "release.json"), JSON.stringify({ repo: "owner/repo" }));
const started = [];

beforeEach(async () => {
  await db.reset();
  M.resetMaintenanceState();
  PA.resetPersonalPasswordLimits();
  D.resetMaintenanceDeps();
  C.setCoreVersionForTests("0.2.6");
  started.length = 0;
  D.setMaintenanceDeps({ appDir: app, disk: () => ({ freeBytes: 50 * 2 ** 30, totalBytes: 100 * 2 ** 30 }), latestStable: async () => ({ tag: "v0.1.15", notes: "" }), recheckCore: async () => {}, startCoreUpdate: async (tag) => { started.push(tag); return { ok: true }; } });
  const hash = bcrypt.hashSync(PASSWORD, 4);
  const mk = (name, level) => db.prisma.user.create({ data: { email: `${name}@example.org`, name, passwordHash: hash, ...columnsOf(level) } });
  U = { owner: await mk("etoile_nord", "owner"), admin: await mk("camille", "admin"), editor: await mk("nuage_clair", "editor") };
  await Roles.syncSystemAssignments();
});
after(() => { C.setCoreVersionForTests(null); fs.rmSync(app, { recursive: true, force: true }); return db.close(); });

const rpc = (token, body) => handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), P.listMcpTools);
const names = async (token) => (await (await rpc(token, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json()).result.tools.map((t) => t.name).sort();
async function call(token, name, args = {}) {
  const body = await (await rpc(token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).json();
  if (body.error) return { error: body.error.message };
  const text = body.result.content[0].text;
  let value; try { value = JSON.parse(text); } catch { value = text; }
  return body.result.isError ? { error: text } : { value };
}
const key = async (user, name, level = "maintenance") => { const r = await PA.createPersonalAccess(user.id, { password: PASSWORD, name, level }); assert.equal(r.ok, true, JSON.stringify(r)); return r; };
const oauthRow = (user) => T.createGrantAccessRow({ grantId: "grantabcdefgh1234", clientId: "client-1", identity: "Claude", ownerId: user.id, ownerName: user.name, scope: "write", grants: {}, createdBy: user.email });
const audits = (prefix) => db.prisma.auditLog.findMany({ where: { action: { startsWith: prefix } }, orderBy: { createdAt: "asc" } });
const allow = () => POL.setPersonalPolicy({ allowDirect: true });

/* ───────────── The site switch ───────────── */

test("C-T38-1: the switch is off by default and only the OWNER of the site can turn it on, with the owner's password", async () => {
  assert.equal((await POL.getPersonalPolicy()).allowDirect, false);
  // not the Administration, not an editor, even with the right password
  assert.deepEqual(await DIR.turnActWithoutAskingOn(U.admin.id, PASSWORD), { ok: false, reason: "not_allowed" });
  assert.deepEqual(await DIR.turnActWithoutAskingOn(U.editor.id, PASSWORD), { ok: false, reason: "not_allowed" });
  assert.deepEqual(await DIR.turnActWithoutAskingOff(U.admin.id), { ok: false, reason: "not_allowed" });
  assert.deepEqual(await DIR.turnActWithoutAskingOn("no-such-person", PASSWORD), { ok: false, reason: "not_allowed" });
  // the owner: the password is required
  for (const bad of [undefined, "", "wrong"]) assert.deepEqual(await DIR.turnActWithoutAskingOn(U.owner.id, bad), { ok: false, reason: "password" });
  assert.equal((await POL.getPersonalPolicy()).allowDirect, false, "nothing changed so far");
  assert.deepEqual(await DIR.turnActWithoutAskingOn(U.owner.id, PASSWORD), { ok: true });
  assert.equal((await POL.getPersonalPolicy()).allowDirect, true);
});

test("the password limit of the site switch is the one of creating an access (5 wrong answers per 15 minutes)", async () => {
  for (let i = 0; i < 5; i++) await DIR.turnActWithoutAskingOn(U.owner.id, "wrong");
  assert.deepEqual(await DIR.turnActWithoutAskingOn(U.owner.id, PASSWORD), { ok: false, reason: "limited" });
});

test("C-T38-10: the journal says it in words with the name of the person, and never a password", async () => {
  await DIR.turnActWithoutAskingOn(U.owner.id, PASSWORD);
  const k = await key(U.admin, "Claude", "assistant");
  assert.deepEqual(await PA.setOwnPersonalApproval(U.admin.id, k.id, "direct"), { ok: true });
  await DIR.turnActWithoutAskingOff(U.owner.id);
  const lines = [...(await audits("mcp.personal.policy")), ...(await audits("mcp.personal.approval"))].map((l) => l.target);
  assert.deepEqual(lines, [
    "etoile_nord allowed assistants to act without asking, access by access",
    "etoile_nord stopped assistants from acting without asking; 1 access went back to asking first",
    "camille: Claude now acts without asking",
  ]);
  assert.ok(!JSON.stringify(await db.prisma.auditLog.findMany()).includes(PASSWORD));
  // turning off when it is already off writes nothing
  const before = (await audits("mcp.personal.policy")).length;
  await DIR.turnActWithoutAskingOff(U.owner.id);
  assert.equal((await audits("mcp.personal.policy")).length, before);
});

test("C-T38-7: turning the switch off sends the personal accesses that acted without asking back to 'ask first'; turning it on again brings nothing back", async () => {
  await DIR.turnActWithoutAskingOn(U.owner.id, PASSWORD);
  const a = await key(U.admin, "Claude");
  const b = await key(U.owner, "Mistral");
  for (const [u, k] of [[U.admin, a], [U.owner, b]]) assert.deepEqual(await PA.setOwnPersonalApproval(u.id, k.id, "direct"), { ok: true });
  assert.equal(await S.getApprovalMode(a.id), "direct");
  assert.deepEqual(await DIR.turnActWithoutAskingOff(U.owner.id), { ok: true, reset: 2 });
  assert.equal(await S.getApprovalMode(a.id), "human");
  assert.equal(await S.getApprovalMode(b.id), "human");
  await DIR.turnActWithoutAskingOn(U.owner.id, PASSWORD);
  assert.equal(await S.getApprovalMode(a.id), "human", "switching on again resurrects nothing");
  assert.equal((await names(a.code)).length > 0, true);
});

test("C-T38-1/3: off means no choice at all: 'act without asking' is refused (direct_off); an OAuth connection is refused (direct_oauth) even when the switch is on", async () => {
  const k = await key(U.admin, "Claude");
  assert.deepEqual(await PA.setOwnPersonalApproval(U.admin.id, k.id, "direct"), { ok: false, reason: "direct_off" });
  assert.deepEqual(await PA.setOwnPersonalApproval(U.admin.id, k.id, "human"), { ok: true }, "asking first is always possible");
  const oid = await oauthRow(U.admin);
  assert.deepEqual(await PA.setOwnPersonalApproval(U.admin.id, oid, "direct"), { ok: false, reason: "direct_oauth" });
  await allow();
  assert.deepEqual(await PA.setOwnPersonalApproval(U.admin.id, oid, "direct"), { ok: false, reason: "direct_oauth" });
  assert.equal(await S.getApprovalMode(oid), "human");
  // even a "direct" written by hand for a connection is never followed
  await S.setApprovalMode(oid, "direct");
  assert.equal(await OPS.approvalOf({ personal: {}, coarse: false, oauth: true }, oid), "human");
  assert.equal((await AP.approvalContext(oid)).mode, "human");
});

test("C-T38-8: an access whose person may no longer have one does not change its mode", async () => {
  await allow();
  const k = await key(U.admin, "Claude");
  await db.prisma.user.update({ where: { id: U.admin.id }, data: { personalAi: "deny" } });
  assert.deepEqual(await PA.setOwnPersonalApproval(U.admin.id, k.id, "direct"), { ok: false, reason: "not_allowed" });
  assert.deepEqual(await PA.setOwnPersonalApproval(U.admin.id, k.id, "human"), { ok: false, reason: "not_allowed" });
  assert.equal(await S.getApprovalMode(k.id), "human");
  // another person's access is never reachable
  const other = await key(U.owner, "Mistral");
  assert.deepEqual(await PA.setOwnPersonalApproval(U.admin.id, other.id, "direct"), { ok: false, reason: "missing" });
});

/* ───────────── What "direct" does (and never does) ───────────── */

test("a personal key set to 'act without asking' (switch on) runs a site-identity change at once; switching off applies on the next request", async () => {
  await allow();
  const k = await key(U.owner, "Claude", "assistant");
  assert.deepEqual(await PA.setOwnPersonalApproval(U.owner.id, k.id, "direct"), { ok: true });
  const direct = await call(k.code, "site_settings_set", { name: { en: "Aube" } });
  assert.notEqual(direct.value?.status, "pending_approval", JSON.stringify(direct));
  await DIR.turnActWithoutAskingOff(U.owner.id);
  assert.equal((await call(k.code, "site_settings_set", { name: { en: "Brume" } })).value.status, "pending_approval");
});

test("C-T38-6: core update, module update(s), uninstall and skin removal wait for a person for a strict personal key, even when it acts without asking; an independent key keeps its mode", async () => {
  await allow();
  const k = await key(U.owner, "Claude");
  assert.deepEqual(await PA.setOwnPersonalApproval(U.owner.id, k.id, "direct"), { ok: true });
  assert.deepEqual((await PA.setOwnPersonalGrants(U.owner.id, k.id, { maintenance_core_update: true, maintenance_module_uninstall: true, maintenance_module_update: true, maintenance_skin_remove: true })).ok, true);
  const asked = await call(k.code, "maintenance_core_update");
  assert.equal(asked.value?.status, "pending_approval", JSON.stringify(asked));
  assert.equal(started.length, 0, "nothing started without a person");
  for (const a of ["core_update", "module_update", "modules_update_all", "module_uninstall", "skin_remove", "module_install", "skin_install", "instance_add"]) assert.equal(AP.alwaysAsksFirst(a, true), true, a);
  for (const a of ["site_settings_set", "navigation_set", "home_sections_set"]) assert.equal(AP.alwaysAsksFirst(a, true), false, a);
  // what an assistant is told (maintenance_my_access and the operations list) says the same thing
  const ops = await call(k.code, "maintenance_available_operations", { status: "needs_approval" });
  const asking = ops.value.modules.flatMap((g) => g.operations.map((o) => o.tool));
  for (const n of ["maintenance_core_update", "maintenance_module_uninstall", "maintenance_module_update", "maintenance_skin_remove"]) assert.ok(asking.includes(n), n);
  const mine = await call(k.code, "maintenance_my_access");
  assert.ok(mine.value.approvalSetting.alwaysAskedWhateverTheSetting.includes("maintenance_module_uninstall"));
  // an independent key keeps EXACTLY what it had: its mode runs the core update directly
  const free = await T.createToken("etoile_nord_cle", "write", "owner@example.org", { grants: { maintenance_core_update: true } });
  const freeId = await T.findTokenId(free);
  await S.setApprovalMode(freeId, "direct");
  assert.equal(await OPS.approvalOf({}, freeId), "direct");
  assert.equal(AP.alwaysAsksFirst("core_update", false), false);
  assert.equal(AP.alwaysAsksFirst("module_install", false), true);
  assert.deepEqual(AP.alwaysAskedTools(false), ["maintenance_module_install", "maintenance_skin_install", "maintenance_skin_update", "maintenance_skins_update_all", "maintenance_instance_add"]);
});

test("P1 (coexistence): full powers + 'direct' on a strict personal key: the white list goes without a person, everything else waits, by ONE rule used by the run and by the description", async () => {
  await allow();
  const k = await key(U.owner, "Claude", "assistant");
  assert.equal(await FP.setPersonalKeyFullPowers(k.id), true);
  // act without asking can be chosen for a key that holds full powers
  assert.deepEqual(await PA.setOwnPersonalApproval(U.owner.id, k.id, "direct"), { ok: true });
  assert.equal(await OPS.approvalOf({ personal: {}, coarse: false }, k.id), "direct");
  assert.notEqual((await call(k.code, "site_settings_set", { name: { en: "Aube" } })).value?.status, "pending_approval", "identity goes without asking");
  assert.notEqual((await call(k.code, "navigation_set", { items: [] })).value?.status, "pending_approval", "menu goes without asking");
  // a real level 3 call: updating the core waits for a person, nothing starts
  const core = await call(k.code, "maintenance_core_update");
  assert.equal(core.value?.status, "pending_approval", JSON.stringify(core));
  assert.equal(started.length, 0);
  for (const a of ["core_update", "module_update", "modules_update_all", "module_uninstall", "skin_remove", "entry_publish", "entry_unpublish", "font_set", "skin_activate", "skin_customize", "skin_set_options"]) assert.equal(AP.alwaysAsksFirst(a, true), true, a);
  const asking = (await call(k.code, "maintenance_available_operations", { status: "needs_approval" })).value.modules.flatMap((g) => g.operations.map((o) => o.tool));
  for (const n of ["maintenance_core_update", "maintenance_module_uninstall", "maintenance_skin_remove", "maintenance_font_set"]) assert.ok(asking.includes(n), n);
  assert.ok(!asking.includes("site_settings_set") && !asking.includes("navigation_set"));
  const mine = (await call(k.code, "maintenance_my_access")).value;
  assert.equal(mine.approvalSetting.value, "act_without_asking");
  assert.equal(mine.fullPowers.on, true);
  // an OAuth connection is still refused
  assert.deepEqual(await PA.setOwnPersonalApproval(U.owner.id, await oauthRow(U.owner), "direct"), { ok: false, reason: "direct_oauth" });
  // switch off: everything asks again, even with full powers
  await DIR.turnActWithoutAskingOff(U.owner.id);
  assert.equal(await OPS.approvalOf({ personal: {}, coarse: false }, k.id), "human");
  // the run and the description read the SAME function
  const run = fs.readFileSync("src/core/maintenance/actions.ts", "utf8");
  const ops = fs.readFileSync("src/core/maintenance/operations.ts", "utf8");
  assert.match(run, /approvalContext\(actor\.tokenId\)/);
  assert.match(run, /alwaysAsksFirst\(action, personalAccess\)/);
  assert.match(ops, /resolveApproval\(/);
  assert.ok(!/\bfullPowers\b|full_powers/i.test(run), "the run does not read the switch itself (an existing test pins it)");
});

/* ───────────── Full powers of a personal key ───────────── */

test("C-T38-4: full powers for a personal key: write, active, a KEY only; a plain id written by hand is still ignored", async () => {
  const k = await key(U.admin, "Claude", "assistant");
  const ro = await key(U.admin, "Lecture", "read");
  const oid = await oauthRow(U.admin);
  assert.equal(await FP.setPersonalKeyFullPowers(ro.id), false, "read-only");
  assert.equal(await FP.setPersonalKeyFullPowers(oid), false, "an OAuth connection never");
  assert.equal(await FP.setPersonalKeyFullPowers("no-such-id"), false);
  assert.equal(await FP.setFullPowers(k.id, true), false, "the legacy door still refuses a newer personal access (nothing written before moves)");
  assert.equal(await FP.setPersonalKeyFullPowers(k.id), true);
  assert.equal(await FP.hasFullPowers(k.id), true);
  assert.deepEqual((await FP.accessesWithFullPowers()).map((x) => x.name), [k.name]);
  const authed = await T.authenticate(`Bearer ${k.code}`);
  assert.equal(authed.keyPowers, true);
  assert.equal(authed.fullPowers, false, "the legacy flag is not set for it");
  assert.equal((await T.getTokenGrants(k.id)).keyPowers, true);
  // a plain id on a key that never received them through the new door: ignored
  await db.prisma.setting.upsert({ where: { key_locale: { key: FP.FULL_POWERS_KEY, locale: "" } }, create: { key: FP.FULL_POWERS_KEY, locale: "", value: JSON.stringify([ro.id, oid]) }, update: { value: JSON.stringify([ro.id, oid]) } });
  (await import("@/core/settings")).resetSettingsCache();
  assert.deepEqual(await FP.accessesWithFullPowers(), []);
  // revoking turns it off
  await FP.setPersonalKeyFullPowers(k.id);
  await T.revokeToken(k.id);
  assert.equal(await FP.hasFullPowers(k.id), false);
});

test("C-T38-4: a level change or a pause of the owner's rights ends them: the ceiling is read on every request", async () => {
  const k = await key(U.admin, "Claude", "assistant");
  await FP.setPersonalKeyFullPowers(k.id);
  const wide = await names(k.code);
  assert.ok(wide.length > (await names((await key(U.admin, "Autre", "assistant")).code)).length || wide.length > 0);
  // the person is demoted to an editor: the access shrinks at once (the owner's rights are the ceiling)
  await db.prisma.user.update({ where: { id: U.admin.id }, data: { ...columnsOf("editor"), personalAi: "allow" } });
  await Roles.syncSystemAssignments();
  const narrow = await names(k.code);
  assert.ok(narrow.length < wide.length, `${narrow.length} < ${wide.length}`);
  assert.ok(!narrow.includes("maintenance_module_install"));
  await T.saveTokenLevel(k.id, "write", {});
  assert.equal(await FP.hasFullPowers(k.id), false, "a level change turns full powers off");
});

test("C-T38-5: the ceiling comes first, neverForPersonal is applied to a personal key's full powers, an OAuth connection and a legacy access keep their paths", () => {
  const ceilingOwner = { ownerId: "u", active: true, tier: "admin", rights: new Set(), fingerprint: "f" };
  const ownerOwner = { ...ceilingOwner, tier: "owner" };
  const tool = (name, requires) => ({ name, readOnly: false, default: false, requires });
  const base = { scope: "write", grants: {}, personal: ownerOwner, keyPowers: true };
  assert.equal(A.canUse(tool("x__publish", { tier: "owner" }), { ...base, personal: ceilingOwner }), false, "above the person's ceiling: never");
  assert.equal(A.canUse(tool("x__publish", { tier: "owner" }), base), true);
  assert.equal(A.canUse(tool("x__publish", { tier: "owner" }), { ...base, scope: "read" }), false, "read-only is never raised");
  // names an assistant must never reach: a tool called restore, the switches, access management
  for (const n of ["maintenance_backup_restore", "restore", "mcp_enabled", "maintenance_token_create", "settings__mcp_switch"]) assert.equal(A.canUse(tool(n, { none: true }), base), false, n);
  assert.equal(A.canUse(tool("rights_tool", { right: "core:mcp.tokens" }), base), false, "a right that is never delegated to an assistant");
  assert.equal(A.canUse(tool("x__publish", { none: true }), base), true);
  // a tool nobody classified stays hidden from a personal key (closed by default)
  assert.equal(A.canUse(tool("x__publish", undefined), base), false);
  // an OAuth connection never gets it, whatever the flag says
  assert.equal(A.canUse(tool("x__publish", { none: true }), { ...base, oauth: true }), false);
  // the flag the legacy way changes nothing for a personal key (I4 of the formal tests)...
  assert.equal(A.canUse(tool("x__publish", { none: true }), { scope: "write", grants: {}, fullPowers: true, personal: ownerOwner }), false);
  // ...and a legacy (coarse) access keeps the path it had, including for a tool named restore (invariance)
  const legacy = { scope: "write", grants: {}, fullPowers: true, coarse: true, personal: ownerOwner };
  assert.equal(A.canUse(tool("maintenance_backup_restore", { none: true }), legacy), true);
  assert.equal(A.canUse(tool("maintenance_backup_restore", { none: true }), { ...legacy, keyPowers: true }), true, "the new flag never narrows a legacy access");
});

test("the real catalogue under a key's full powers: every tool it holds is one the person could use, and none is an access-management tool", async () => {
  const k = await key(U.admin, "Claude", "assistant");
  await FP.setPersonalKeyFullPowers(k.id);
  const catalogue = await P.listMcpToolCatalogue();
  const owner = await (await import("@/core/personalAi/owner")).resolvePersonalOwner(U.admin.id);
  const { ownerCeilingAllows } = await import("@/core/services/mcp/ownerCeiling");
  const held = await names(k.code);
  for (const n of held) {
    const t = catalogue.find((x) => x.name === n);
    if (!t || A.ALWAYS_LISTED.has(n)) continue;
    assert.ok(ownerCeilingAllows(t, owner), `${n} is within the person's ceiling`);
    assert.equal(A.neverForPersonal(t), false, `${n} is not an assistant-forbidden tool`);
  }
  assert.ok(held.includes("maintenance_site_settings_set") || held.includes("site_settings_set"), "and it holds more than before");
});

/* ───────────── Firm rule: nothing changes for what existed ───────────── */

test("C-T38-9: an independent access, a legacy (coarse) one and an earlier strict personal one keep their mode, their rights and their full powers through every step of this feature", async () => {
  // BEFORE: one of each kind, set up the way they could exist before this change
  const free = await T.createToken("etoile_nord_cle", "write", "owner@example.org");
  const freeId = await T.findTokenId(free);
  await S.setApprovalMode(freeId, "direct");
  assert.equal(await FP.setFullPowers(freeId, true), true);
  const old = await T.createToken("camille_ancien", "write", "camille@example.org");
  const oldId = await T.findTokenId(old);
  await db.prisma.apiToken.update({ where: { id: oldId }, data: { ownerId: U.admin.id, coarseCeiling: true } });
  await S.setApprovalMode(oldId, "direct");
  assert.equal(await FP.setFullPowers(oldId, true), true);
  const strict = await key(U.owner, "Claude", "assistant");
  const snap = async () => {
    const out = {};
    for (const [label, id, code] of [["free", freeId, free], ["coarse", oldId, old], ["strict", strict.id, strict.code]]) {
      const g = await T.getTokenGrants(id);
      out[label] = { names: await names(code), mode: await S.getApprovalMode(id), approval: await OPS.approvalOf(g, id), fullPowers: await FP.hasFullPowers(id), flag: g.fullPowers, keyPowers: g.keyPowers ?? false, row: await db.prisma.apiToken.findUnique({ where: { id }, select: { scope: true, grants: true, coarseCeiling: true, ownerId: true, kind: true } }) };
    }
    out.banner = (await FP.accessesWithFullPowers()).map((x) => x.name);
    return out;
  };
  const before = await snap();
  assert.equal(before.free.approval, "direct");
  assert.equal(before.coarse.approval, "direct", "a legacy access keeps its stored mode whatever the policy says");
  assert.equal(before.strict.approval, "human");
  assert.deepEqual(before.banner, ["etoile_nord_cle", "camille_ancien"]);
  // AFTER: everything this feature adds, done on OTHER accesses and on the site
  const other = await key(U.admin, "Autre", "assistant");
  await DIR.turnActWithoutAskingOn(U.owner.id, PASSWORD);
  await PA.setOwnPersonalApproval(U.admin.id, other.id, "direct");
  await FP.setPersonalKeyFullPowers(other.id);
  await DIR.turnActWithoutAskingOff(U.owner.id);
  await DIR.turnActWithoutAskingOn(U.owner.id, PASSWORD);
  const after2 = await snap();
  assert.deepEqual({ ...after2, banner: undefined }, { ...before, banner: undefined }, "mode, rights, flags and rows are identical");
  assert.deepEqual(after2.banner, ["etoile_nord_cle", "camille_ancien", "Autre"], "only the new key's full powers are added to the list");
  // and the legacy ones still run what they ran: the independent key updates the core without a person (its stored mode), the personal strict one never does
  const run = await call(free, "maintenance_core_update");
  assert.notEqual(run.value?.status, "pending_approval", JSON.stringify(run));
  assert.equal(started.length, 1);
});

/* ───────────── Nothing reaches the setters but the owner's actions ───────────── */

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk("src").filter((f) => /\.(ts|tsx|mjs)$/.test(f));
const code = (f) => fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const holders = (re) => files.filter((f) => re.test(code(f))).map((f) => f.split(path.sep).join("/")).sort();

test("C-T38-10: no MCP tool, module or assistant-reachable file reaches the switch, the policy setter, the personal full powers setter or the approval setter", () => {
  assert.deepEqual(holders(/\bturnActWithoutAskingOn\b|\bturnActWithoutAskingOff\b/), ["src/app/admin/(panel)/assistants/fullPowersActions.ts", "src/core/personalAi/direct.ts"]);
  assert.deepEqual(holders(/\bsetPersonalPolicy\b/), ["src/core/personalAi/direct.ts", "src/core/personalAi/policy.ts"]);
  assert.deepEqual(holders(/\bsetPersonalKeyFullPowers\b/), ["src/app/admin/(panel)/assistants/fullPowersActions.ts", "src/core/services/mcp/fullPowers.ts"]);
  assert.deepEqual(holders(/\bsetOwnPersonalApproval\b/), ["src/app/admin/(panel)/account/actions.ts", "src/core/personalAi/approvalService.ts"]);
  assert.deepEqual(holders(/setPersonalPolicyAction/), [], "the old action, open to every holder of core:mcp.tokens, is gone");
  for (const f of holders(/personalAi\/direct|personalAi\/policy|setPersonalKeyFullPowers/)) assert.ok(!/src\/core\/(services\/mcp|modules|platform)|\/api\//.test(f.replace("src/core/services/mcp/fullPowers.ts", "")), f);
  // the owner-only actions
  const act = fs.readFileSync("src/app/admin/(panel)/assistants/fullPowersActions.ts", "utf8");
  assert.match(act, /^"use server";/);
  assert.match(act, /export async function setActAloneAction\(on: boolean, password\?: string\): Promise<ActAloneState> \{\n  const \{ user, t \} = await adminCtx\("owner"\);/);
  assert.ok(!/core:mcp\.tokens/.test(act.replace(/\/\*\*[\s\S]*?\*\//g, "")));
  const full = fs.readFileSync("src/app/admin/(panel)/assistants/fullPowersActions.ts", "utf8");
  assert.match(full, /checkPersonalPassword\(user\.id, password\)/);
  assert.match(full, /row\.kind === KEY_KIND/);
  // a catalogue tool never takes part in it
  return P.listMcpToolCatalogue().then((c) => assert.deepEqual(c.filter((t) => /act.?without|allow.?direct|personal.?policy|approval.?mode/i.test(`${t.name} ${t.title}`)).map((t) => t.name), []));
});

test("the screens: the choice is drawn only when the switch is on, for a key that can use it; the pill and the switch are owner-facing", () => {
  const card = fs.readFileSync("src/app/admin/(panel)/account/MyAccessesCard.tsx", "utf8");
  assert.match(card, /allowDirect && o\.key && o\.strict && o\.state !== "inert"/);
  assert.match(card, /o\.fullPowers \? \{ fullPowers:/);
  const tab = fs.readFileSync("src/app/admin/(panel)/assistants/AssistantList.tsx", "utf8");
  assert.match(tab, /\{owner && \(/);
  const page = fs.readFileSync("src/app/admin/(panel)/assistants/page.tsx", "utf8");
  assert.match(page, /owner=\{isOwner\(ctx\.user\)\}/);
  const sheet = fs.readFileSync("src/app/admin/(panel)/assistants/[id]/page.tsx", "utf8");
  assert.match(sheet, /approvalView\(user\.id, row\)/);
  assert.match(sheet, /\{!revoked && \(\s*<section[^\n]*data-testid="maintenance-approval">/, "the choice is drawn under full powers too");
  // the confirmation names the identity list and never the list of what needs no approval
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
  for (const k of ["actalone.dialog.body", "myai.approval.confirm"]) {
    for (const w of [/Name, tagline, presentation and contact e-mail/, /Logos, browser tab icon and share image/, /Animations and background sound/, /Menu and home page/]) assert.match(en[k], w, k);
    assert.doesNotMatch(en[k], /redirect|upload|restart|backup/i, k);
  }
});

test("the personal accesses list tells the screens what to draw: key or connection, strict or legacy, full powers and the stored choice", async () => {
  const k = await key(U.admin, "Claude", "assistant");
  await allow();
  await PA.setOwnPersonalApproval(U.admin.id, k.id, "direct");
  let row = (await PA.ownAccessStates(U.admin.id)).find((r) => r.id === k.id);
  assert.deepEqual([row.key, row.strict, row.fullPowers, row.approval], [true, true, false, "direct"]);
  await FP.setPersonalKeyFullPowers(k.id);
  row = (await PA.ownAccessStates(U.admin.id)).find((r) => r.id === k.id);
  assert.equal(row.fullPowers, true);
});

/* ───────────── Review of #401 ───────────── */

test("R1: a personal key with full powers leaves its journal line for a dangerous action, and maintenance_my_access tells the truth", async () => {
  const k = await key(U.owner, "Claude", "assistant");
  await FP.setPersonalKeyFullPowers(k.id);
  const before = (await audits("mcp.fullpowers.action")).length;
  await call(k.code, "site_settings_set", { name: { en: "Aube" } });
  const lines = await audits("mcp.fullpowers.action");
  assert.equal(lines.length, before + 1, "the line is written before the action runs");
  assert.equal(lines.at(-1).target, "site_settings_set");
  assert.equal(lines.at(-1).actor, `mcp:${k.name}`);
  const mine = (await call(k.code, "maintenance_my_access")).value;
  assert.equal(mine.fullPowers.on, true);
  assert.match(mine.fullPowers.meaning, /except managing accesses, roles, the team and security, and restoring a backup/);
  // a key without full powers: no line, and no claim
  const plain = await key(U.owner, "Mistral", "assistant");
  const n = (await audits("mcp.fullpowers.action")).length;
  await call(plain.code, "site_settings_set", { name: { en: "Brume" } });
  assert.equal((await audits("mcp.fullpowers.action")).length, n);
  assert.equal((await call(plain.code, "maintenance_my_access")).value.fullPowers, undefined);
  // the revision an assistant compares changes when the powers are given
  const L = await import("@/core/services/mcp/listSeen");
  const t0 = { scope: "write", grants: {}, personal: { fingerprint: "f" } };
  assert.notEqual(L.accessRevision({ ...t0, keyPowers: true }, []), L.accessRevision(t0, []));
  const src = (f) => fs.readFileSync(f, "utf8");
  assert.match(src("src/core/services/mcp/server.ts"), /token\.keyPowers && dangerousUnderFullPowers\(tool\)/);
  assert.match(src("src/core/maintenance/moduleTools.ts"), /access\?\.keyPowers === true/);
});

test("R2: 'act without asking' is a white list for a strict personal key: only the identity, the menu and the home page go; everything else, and any future action, waits", async () => {
  const { LEVEL3 } = await import("@/core/maintenance/level3Registry");
  const allowed = ["site_settings_set", "navigation_set", "home_sections_set"];
  assert.deepEqual([...AP.PERSONAL_DIRECT_ALLOWED].sort(), allowed.sort());
  for (const d of LEVEL3) assert.equal(AP.alwaysAsksFirst(d.name, true), !allowed.includes(d.name), d.name);
  for (const a of ["entry_publish", "entry_unpublish", "font_set", "skin_activate", "skin_set_options", "skin_customize", "core_update", "module_uninstall"]) assert.equal(AP.alwaysAsksFirst(a, true), true, a);
  assert.equal(AP.alwaysAsksFirst("some_future_level3_action", true), true, "closed by default");
  assert.equal(AP.toolAlwaysAsks("blog__publish", true), true);
  assert.equal(AP.toolAlwaysAsks("maintenance_font_set", true), true);
  assert.equal(AP.toolAlwaysAsks("site_settings_set", true), false);
  // independent and legacy accesses are unchanged
  for (const d of LEVEL3) assert.equal(AP.alwaysAsksFirst(d.name, false), ["module_install", "skin_install", "skin_update", "skins_update_all", "instance_add"].includes(d.name), d.name);
  assert.equal(AP.toolAlwaysAsks("blog__publish", false), false);
  // real calls: the three go, a direct strict key still waits for the others (the operations list says the same)
  await allow();
  const k = await key(U.owner, "Claude", "assistant");
  await PA.setOwnPersonalApproval(U.owner.id, k.id, "direct");
  assert.notEqual((await call(k.code, "site_settings_set", { name: { en: "Aube" } })).value?.status, "pending_approval");
  assert.notEqual((await call(k.code, "navigation_set", { items: [] })).value?.status, "pending_approval");
  const ops = (await call(k.code, "maintenance_available_operations", { status: "needs_approval" })).value.modules.flatMap((g) => g.operations.map((o) => o.tool));
  assert.ok(!ops.includes("site_settings_set") && !ops.includes("navigation_set"));
  const mine = (await call(k.code, "maintenance_my_access")).value.approvalSetting.alwaysAskedWhateverTheSetting;
  for (const n of ["maintenance_font_set", "maintenance_skin_activate", "maintenance_core_update"]) assert.ok(mine.includes(n), n);
  assert.ok(!mine.includes("maintenance_site_settings_set"));
});

test("R3/R4/R5/R7: honest texts in both languages, one 'help' mark on the full powers pill, identical lines folded into the group's tooltip", () => {
  for (const f of ["src/locales/en.json", "src/locales/fr.json"]) {
    const d = JSON.parse(fs.readFileSync(f, "utf8"));
    for (const k of ["actalone.dialog.body", "myai.approval.actHelp", "myai.approval.confirm"]) {
      assert.match(d[k], /journal/i, `${f} ${k}`);
      assert.doesNotMatch(d[k], /afterwards|ensuite|told/i, `${f} ${k}`);
    }
    for (const k of ["myai.fullpowers.why", "fullpowers.allGrantedPersonal", "fullpowers.dialog.allows.personal", "aim.my.fullPowers.personal"]) assert.doesNotMatch(d[k], /every right you hold|tous les droits que vous avez/i, k);
    assert.match(d["myai.fullpowers.why"], /backup|sauvegarde/);
    assert.match(d["fullpowers.dialog.allows.personal"], /backup|sauvegarde/);
  }
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
  assert.match(en["myai.approval.group"], /^Changes to /);
  const rows = fs.readFileSync("src/components/admin/MyAccesses.tsx", "utf8");
  assert.equal((rows.match(/<HelpTip/g) ?? []).length, 2, "the full powers pill has no mark of its own: its text replaces the ceiling one");
  assert.match(rows, /row\.fullPowers \? row\.fullPowers\.why : labels\.ceiling/);
  const labels = fs.readFileSync("src/app/admin/(panel)/assistants/[id]/grantsLabels.ts", "utf8");
  assert.match(labels, /compact: true/);
  const choice = fs.readFileSync("src/components/admin/ApprovalChoice.tsx", "utf8");
  assert.match(choice, /\{!labels\.compact && <p id=\{`\$\{id\}-h`\}/);
  const win = fs.readFileSync("src/app/admin/(panel)/assistants/fullPowersLabels.ts", "utf8");
  assert.match(win, /opts\.password \? t\("fullpowers\.dialog\.allows\.personal"\)/);
});

test("review of #402: through the action every holder of core:mcp.tokens can reach, a strict personal access only accepts \"ask first\"; \"act without asking\" is the person's own choice", () => {
  const src = fs.readFileSync("src/app/admin/(panel)/assistants/requestsActions.ts", "utf8");
  assert.match(src, /if \(!r\.ok\) throw new Error\(APPROVAL_REFUSED\[r\.reason\]\)/, "refused in words, never a silent ask-first");
  assert.match(fs.readFileSync("src/core/personalAi/approvalService.ts", "utf8"), /if \(await isStrictPersonalToken\(row\.id\)\) return \{ ok: false, reason: "owner_chooses" \}/);
  assert.doesNotMatch(src, /directRefusal|approvalSubject/, "no second copy of the rule here");
});

test("review of #402 (option A of the chef): creating an access never stores \"act without asking\", and the creation form has no such menu", () => {
  const act = fs.readFileSync("src/app/admin/(panel)/assistants/actions.ts", "utf8");
  assert.doesNotMatch(act, /setApprovalMode|getPersonalPolicy|formData\.get\("approval"\)/, "no way to store a mode at creation");
  const form = fs.readFileSync("src/components/admin/McpTokenCreator.tsx", "utf8");
  assert.doesNotMatch(form, /name="approval"|mcp-approval/, "no menu to choose it at creation");
  assert.match(form, /name="notify"/, "the rest of the maintenance options stays");
});

test("review of #402: the access sheet does not offer a choice that the server refuses (a personal key shows its state, and its choice only to the person it belongs to: rendered in ai-approval-screens.test.mjs)", () => {
  const page = fs.readFileSync("src/app/admin/(panel)/assistants/[id]/page.tsx", "utf8");
  assert.match(page, /approval\.control === "read" \? <p [^>]*data-testid="approval-state">/);
  assert.doesNotMatch(page, /<ApprovalChoice|setApprovalAction|setMyAccessApprovalAction/, "only through ApprovalSetting, which follows approvalView");
  const piece = fs.readFileSync("src/app/admin/(panel)/assistants/ApprovalSetting.tsx", "utf8");
  assert.match(piece, /view\.control === "own"\) return <ApprovalChoice current=\{view\.mode\} onChange=\{setMyAccessApprovalAction\.bind\(null, id\)\}/);
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8")), fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  for (const k of ["aim.approval.personalAsk", "aim.approval.personalAct"]) assert.ok(en[k] && fr[k], k);
});
