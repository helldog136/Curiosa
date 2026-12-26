import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

// (T-095, part 8) The assistant side and the install side of rights by area.
//  - pure: `refusalOf` (the reason both description tools give) is, for every access of the OLD model, exactly the reason they gave before this part, on the frozen
//    catalogue of part 3 × every kind of access × every grant set × both scopes; for an access set by AREA, every reason is true (the sentence it gives opens the tool);
//  - « Never » (an exception `false`) on an access set by area refuses every tool, the two that describe the access included, and is reported as refused;
//  - the real MCP server: `maintenance_my_access` and `maintenance_available_operations` for an access by area (levels in words, the sentence to ask, the reason of a
//    pending agreement) and an access of the old model (the same answer as before: no field of the areas);
//  - the module sheet: « N actions in the area X (level), granted to M assistants » (under « What this module adds ») computed before the install, checked against what the real
//    server lists to each access right after the real install, then after the owner's agreement; the update line (added and moved actions);
//  - the agreement card's line and the texts (parity, no « thème » / « catégorie », tone).
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const A = await import("@/core/services/mcp/access");
const C = await import("@/core/services/mcp/categories");
const R = await import("@/core/services/mcp/areaReasons");
const RA = await import("@/core/services/mcp/rightAck");
const RS = await import("@/core/modules/mcpRightAck");
const REACH = await import("@/core/modules/mcpReach");
const REACHS = await import("@/core/modules/mcpReachServer");
const TXT = await import("@/core/modules/reachText");
const T = await import("@/core/services/mcp/tokens");
const FP = await import("@/core/services/mcp/fullPowers");
const PA = await import("@/core/personalAi/service");
const P = await import("@/core/platform");
const M = await import("@/core/maintenance/actions");
const Roles = await import("@/core/auth/roles");
const { columnsOf } = await import("@/core/auth/rights");
const { setSetting } = await import("@/core/settings");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const { parseManifest } = await import("@/core/modules/manifest");
const { createInstance } = await import("@/core/instanceService");
const { installFixtureFiles } = await import("../helpers/fixtureModules.mjs");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
after(() => db.close());

// ── Pure: the reasons ────────────────────────────────────────────────────────────────────────────────────────────────────

const baseline = JSON.parse(fs.readFileSync("tests/fixtures/mcp-old-model/baseline.json", "utf8"));
const tools = baseline.tools;
const owner = (k) => ({ ...baseline.owners[k], rights: new Set(baseline.owners[k].rights) });
const tokenOf = (kind, scope, grants, extra = {}) => {
  const k = baseline.kinds[kind];
  return { scope, grants, ...(k.fullPowers ? { fullPowers: true } : {}), ...(k.coarse ? { coarse: true } : {}), ...(k.oauth ? { oauth: true } : {}), ...(k.keyPowers ? { keyPowers: true } : {}), ...(k.personal ? { personal: owner(k.personal) } : {}), ...extra };
};
const OC = await import("@/core/services/mcp/ownerCeiling");
/** The reason both tools gave BEFORE this part (copied from maintenance/operations.ts and myAccess.ts of the base, dev b623cde9). */
function reasonBefore(tool, token) {
  if (tool.areaPending === true && A.canUse({ ...tool, areaPending: false }, token)) return "awaiting_owner_ack";
  if (token.personal && tool.ackPending === true && !OC.ownerCeilingAllows(tool, token.personal, { coarse: token.coarse }) && OC.ownerCeilingAllows({ ...tool, ackPending: false }, token.personal, { coarse: token.coarse })) return "awaiting_owner_ack";
  if (token.personal && !OC.ownerCeilingAllows(tool, token.personal, { coarse: token.coarse })) return "above_owner_rights";
  return A.withinCeiling(tool, token.scope) ? "box_not_ticked" : "access_is_read_only";
}
let seed = 95;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (list) => list[Math.floor(rand() * list.length)];
// A few tools flagged as moved since the owner agreed (the frozen catalogue has none), so that every branch is met.
const flagged = tools.map((t, i) => (i % 17 === 5 ? { ...t, areaPending: true } : t));

test("old model: the reason of every refused tool is exactly the one given before, for every kind of access, grant set and scope", () => {
  let n = 0;
  for (const kind of Object.keys(baseline.kinds)) for (const scope of ["read", "write"]) for (const set of Object.keys(baseline.grantSets)) {
    const token = tokenOf(kind, scope, baseline.grantSets[set]);
    for (const t of flagged) {
      if (A.canUse(t, token)) continue;
      assert.equal(R.refusalOf(t, token).why, reasonBefore(t, token), `${kind}/${scope}/${set}: ${t.name}`);
      n++;
    }
  }
  assert.ok(n > 10000, `${n} refusals compared`);
});

test("by area: every reason is true; the sentence « give the level L to the area X » opens the tool; « Never » refuses everything and says so; never « box not ticked »", () => {
  const kinds = ["strictOwner", "strictAdmin", "strictEditor", "strictInert", "oauth", "independent"];
  let opened = 0; let n = 0;
  for (let round = 0; round < 40; round++) for (const kind of kinds) for (const scope of ["read", "write"]) {
    const levels = Object.fromEntries(C.MCP_CATEGORIES.filter(() => rand() < 0.7).map((c) => [c, pick(C.MCP_LEVELS)]));
    const grants = Object.fromEntries(flagged.filter(() => rand() < 0.05).map((t) => [t.name, rand() < 0.5]));
    const token = tokenOf(kind, scope, grants, { categoryLevels: levels });
    for (const t of flagged) {
      if (A.canUse(t, token)) continue;
      n++;
      const r = R.refusalOf(t, token);
      assert.notEqual(r.why, "box_not_ticked", `${kind}: ${t.name}`);
      if (r.why === "never_for_this_access") assert.equal(grants[t.name], false);
      if (r.why === "awaiting_owner_ack") assert.ok(A.canUse({ ...t, ackPending: false, areaPending: false }, token), `${t.name}: the agreement opens it`);
      if (r.why === "no_area_opens") {
        assert.equal(C.isThemeDelegable(t), false);
        assert.equal(A.canUse(t, { ...token, categoryLevels: Object.fromEntries(C.MCP_CATEGORIES.map((c) => [c, "manage"])) }), false, `${t.name}: no level opens it`);
      }
      if (r.why === "area_level_too_low") {
        assert.equal(r.area, C.categoryOf(t));
        assert.ok(C.levelRank(r.level) > C.levelRank(r.given));
        // The sentence opens it, or what is left is only the owner's agreement (a moved action whose area was below its level too: the first thing first).
        const raised = { ...token, categoryLevels: { ...levels, [r.area]: r.level } };
        assert.ok(A.canUse(t, raised) || ((t.areaPending === true || t.ackPending === true) && R.refusalOf(t, raised).why === "awaiting_owner_ack"), `${kind}/${scope}: ${t.name} opens at ${r.area}=${r.level}`);
        opened++;
      }
      if (r.why === "access_is_read_only") assert.equal(scope, "read");
    }
  }
  assert.ok(opened > 1000 && n > 5000, `${opened} sentences checked, ${n} refusals`);
});

test("« Never » refuses the two tools that describe the access by area only; the old model keeps them listed whatever its boxes say", () => {
  for (const name of A.ALWAYS_LISTED) {
    const t = tools.find((x) => x.name === name);
    for (const kind of ["strictOwner", "oauth", "independent"]) {
      assert.equal(A.canUse(t, tokenOf(kind, "read", { [name]: false })), true, `${kind}: old model, still listed`);
      assert.equal(A.canUse(t, tokenOf(kind, "read", {}, { categoryLevels: {} })), true, `${kind}: by area, no level needed`);
      assert.equal(A.canUse(t, tokenOf(kind, "read", { [name]: false }, { categoryLevels: { upkeep: "manage" } })), false, `${kind}: by area, « Never » refuses`);
      assert.equal(R.refusalOf(t, tokenOf(kind, "read", { [name]: false }, { categoryLevels: {} })).why, "never_for_this_access");
    }
  }
});

test("no lockout: only the owner's explicit « Never » in the editor refuses the self-description tools; presets, the conversion and « turn everything off » never write it, and « Never » can always be undone", async () => {
  const V = await import("@/core/services/mcp/areaConversion");
  const PS = await import("@/core/services/mcp/presets");
  const Pr = await import("@/core/services/mcp/profiles");
  const X = await import("@/core/services/mcp/toolExceptions");
  const core = (await P.listMcpToolCatalogue()).filter((t) => !t.instanceId);
  const catalogue = [...core, ...tools.filter((t) => t.instanceId)];
  const self = [...A.ALWAYS_LISTED];
  const listedFor = (acc) => self.every((n) => A.canUse(catalogue.find((t) => t.name === n), acc));
  // 1. Presets (PR 7), every preset × owner: no `false` on them, both listed.
  const reference = { read: () => Pr.applyProfile("read", catalogue, {}, "read").grants, assistant: () => Pr.applyProfile("assistant", catalogue, {}, "write").grants, maintenance: () => ({ [A.MAINTENANCE_PROFILE]: true }) };
  let n = 0;
  for (const preset of C.AREA_PRESETS) for (const owner of Object.keys(baseline.owners)) {
    const b = PS.buildPreset(preset, catalogue, reference[preset](), { personal: tokenOf(owner === "admin" ? "strictAdmin" : "strictOwner", "write", {}).personal });
    if (!b) continue;
    for (const name of self) assert.notEqual(b.grants[name], false, `${preset}: ${name}`);
    assert.ok(listedFor({ scope: b.scope, grants: b.grants, categoryLevels: b.levels }), preset);
    n++;
  }
  assert.ok(n >= 3);
  // 2. The conversion (PR 4), even from an old access whose boxes say `false` on them (no core ever read those): dropped, both listed.
  for (const kind of ["strictOwner", "strictEditor", "oauth"]) for (const set of Object.keys(baseline.grantSets)) {
    const token = tokenOf(kind, "write", { ...baseline.grantSets[set], maintenance_my_access: false, maintenance_available_operations: false });
    const p = V.proposeAreas(token, tools);
    assert.ok(p.ok, `${kind}/${set}: ${p.reason}`);
    for (const name of self) assert.notEqual(p.grants[name], false);
    assert.ok(listedFor({ ...token, grants: p.grants, categoryLevels: p.levels }), `${kind}/${set}`);
  }
  // 3. The editor (PR 6): from « Never », « Follows the area » and « Always » are both offered (never blocked by `protects`): the owner can always undo it.
  const acc = { ...tokenOf("strictOwner", "write", { maintenance_my_access: false }), categoryLevels: {} };
  const view = X.exceptionToolOf(acc, catalogue, "maintenance_my_access");
  assert.equal(view.state, "never");
  assert.equal(view.effect, "refused");
  assert.deepEqual(view.blocked, {}, "nothing blocks going back");
});

// ── The real server ──────────────────────────────────────────────────────────────────────────────────────────────────────

const MOD = "demo-rightack";
const PASSWORD = "correct horse 12";
let U;
beforeEach(async () => {
  await db.reset();
  M.resetMaintenanceState();
  PA.resetPersonalPasswordLimits();
  globalThis.curiosaTestSession = null;
  await setSetting("i18n.default", "fr");
  await setSetting("i18n.enabled", ["fr", "en"]);
  await setSetting("setup.completed", true);
  const hash = bcrypt.hashSync(PASSWORD, 4);
  const mk = (name, level) => prisma.user.create({ data: { email: `${name}@example.org`, name, passwordHash: hash, ...columnsOf(level) } });
  U = { owner: await mk("etoile_nord", "owner"), admin: await mk("camille", "admin"), editor: await mk("lune_douce", "editor") };
  await Roles.syncSystemAssignments();
});

const rpc = (token, method, params = {}) => handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), P.listMcpTools);
const listed = async (code) => (await (await rpc(code, "tools/list")).json()).result.tools.map((t) => t.name);
async function call(code, name, args = {}) {
  const body = await (await rpc(code, "tools/call", { name, arguments: args })).json();
  if (body.error) return { error: body.error.message };
  return body.result.isError ? { error: body.result.content[0].text } : { value: JSON.parse(body.result.content[0].text) };
}
const POL = await import("@/core/personalAi/policy");
const personal = async (user, extra = {}) => { await POL.setPersonOverride(user.id, "allow"); const made = await PA.createPersonalAccess(user.id, { password: PASSWORD, profile: "full", ...extra }); assert.equal(made.ok, true, JSON.stringify(made)); return { code: made.code, id: made.id }; };
const setAreas = (id, levels, grants = {}) => prisma.apiToken.update({ where: { id }, data: { categoryLevels: JSON.stringify(levels), grants: JSON.stringify(grants) } });

const manifestFile = () => path.join(db.dir, "modules", MOD, "module.json");
const READ = { name: "notes_read", description: "Reads the notes.", readOnly: true, right: "open" };
const WRITE = { name: "notes_write", description: "Writes a note.", default: true, right: "notes.edit" };
const WIPE = { name: "notes_wipe", description: "Wipes the notes.", destructive: true, right: "notes.edit" };
/** The test module's manifest in a given version, with its tools. */
const manifestWith = (version, mcp, extra = {}) => ({ ...JSON.parse(fs.readFileSync(path.join("tests/fixtures/extras/modules", MOD, "module.json"), "utf8")), version, mcp, ...extra });
const parsed = (m) => { const p = parseManifest(m); assert.ok(p.ok, p.error); return p.manifest; };
/** Puts the files of the module on disk in a given version (not installed: no row). */
function files(m) { installFixtureFiles(db.dir, MOD); fs.writeFileSync(manifestFile(), JSON.stringify(m)); }
/** The module tools each access gets now, by the real server (`tools/list`): { access: [short names] }. */
async function moduleTools(codes, key) {
  const out = {};
  for (const [label, code] of Object.entries(codes)) out[label] = (await listed(code)).filter((n) => n.startsWith(`${key}__`)).map((n) => n.slice(key.length + 2)).sort();
  return out;
}
/** How many accesses get at least one of `names` (the number the sheet promises for a group). */
const countOf = (byAccess, names) => Object.values(byAccess).filter((got) => got.some((n) => names.includes(n))).length;

test("my_access and available_operations, access by area: levels in words, the sentence to ask, « Never » refused with its reason; the old model answers as before", async () => {
  await db.fixture(MOD);
  const key = (await createInstance(prisma, { manifest: parsed(JSON.parse(fs.readFileSync(manifestFile(), "utf8"))), names: { fr: "Notes" } })).key;
  const areas = await personal(U.owner, { name: "Par domaine" });
  await setAreas(areas.id, { content: "read", upkeep: "read", other: "read" }, { site_info: false });
  const old = await personal(U.owner, { name: "Ancien" });
  await prisma.apiToken.update({ where: { id: old.id }, data: { grants: JSON.stringify({ maintenance_my_access: false, site_info: false }) } });

  const me = (await call(areas.code, "maintenance_my_access")).value;
  assert.ok(me.areas.levels.some((l) => l.says === "Contenu : Lire"), JSON.stringify(me.areas.levels));
  assert.ok(me.areas.levels.some((l) => l.says === "Entretien du site : Lire"));
  assert.match(me.areas.meaning, /réglé par domaine/);
  const ng = Object.fromEntries(me.notGranted.map((x) => [x.tool, x]));
  assert.equal(ng.site_info.why, "never_for_this_access", "« Never » is refused, and says why");
  assert.match(ng.site_info.rightToTick, /« Jamais »/);
  const draft = me.notGranted.find((x) => x.why === "area_level_too_low");
  assert.ok(draft, "a write of an area at « Lire »");
  assert.match(draft.rightToTick, /^Donner le niveau (Lire|Préparer|Publier|Administrer) au domaine [^ ].*$/);
  assert.ok(draft.area && draft.level, "with its area and level in words");
  assert.match(me.howToGetMore, /rightToTick/);
  assert.equal(me.granted.find((g) => g.tool === "maintenance_my_access")?.area, "Entretien du site");

  const ops = (await call(areas.code, "maintenance_available_operations")).value;
  const all = Object.fromEntries(ops.modules.flatMap((m) => m.operations.map((o) => [o.tool, o])));
  assert.equal(all.site_info.status, "not_granted");
  assert.equal(all.site_info.why, "never_for_this_access", "the operation set to « Never » is not « allowed »");
  assert.ok(ops.access.areas.levels.length > 0);
  assert.ok(ops.modules.some((m) => /Donner le niveau/.test(m.howToGrant ?? "")), "the group says the sentence");
  const low = Object.values(all).find((o) => o.why === "area_level_too_low");
  assert.equal(low.ask, `Donner le niveau ${low.level} au domaine ${low.area}`, "the operation says its area, its level and the sentence");
  // A module tool without a declared right stays above a personal access, whatever the areas (the owner ceiling comes first).
  assert.equal(all[`${key}__notes_write`].status, "above_owner_ceiling");

  // « Never » on the tool that describes the access: refused for the access by area, reported as such by the other one.
  await setAreas(areas.id, { content: "read", upkeep: "read" }, { maintenance_my_access: false });
  assert.ok(!(await listed(areas.code)).includes("maintenance_my_access"));
  assert.ok((await call(areas.code, "maintenance_my_access")).error);
  const ops2 = (await call(areas.code, "maintenance_available_operations")).value;
  const mine = ops2.modules.flatMap((m) => m.operations).find((o) => o.tool === "maintenance_my_access");
  assert.deepEqual([mine.status, mine.why], ["not_granted", "never_for_this_access"]);

  // « Turn everything off » (the real action) on an access by area: every other action refused, the two that describe the access stay listed.
  globalThis.curiosaTestSession = { user: { id: U.owner.id, sv: U.owner.sessionVersion ?? 0 } };
  const { resetGrantsAction } = await import("@/app/admin/(panel)/assistants/actions");
  await setAreas(areas.id, { content: "read", upkeep: "read" });
  assert.ok((await resetGrantsAction(areas.id, null, "none")).ok);
  const off = JSON.parse((await prisma.apiToken.findUnique({ where: { id: areas.id } })).grants);
  assert.equal(off.site_info, false);
  assert.equal(off.maintenance_my_access, undefined);
  assert.ok((await listed(areas.code)).includes("maintenance_my_access") && (await listed(areas.code)).includes("maintenance_available_operations"));
  globalThis.curiosaTestSession = null;

  // The old model: the same answer as before, no field of the areas, and a `false` on the description tool changes nothing.
  const oldMe = (await call(old.code, "maintenance_my_access")).value;
  assert.equal(oldMe.areas, undefined);
  assert.ok(oldMe.notGranted.every((x) => ["access_is_read_only", "box_not_ticked", "above_owner_rights", "awaiting_owner_ack"].includes(x.why) && x.area === undefined && x.pendingReason === undefined));
  assert.equal(oldMe.notGranted.find((x) => x.tool === "site_info")?.why, "box_not_ticked");
  assert.doesNotMatch(oldMe.howToGetMore, /domaine/);
  const oldOps = (await call(old.code, "maintenance_available_operations")).value;
  assert.equal(oldOps.access.areas, undefined);
  for (const o of oldOps.modules.flatMap((m) => m.operations)) assert.ok(o.area === undefined && o.ask === undefined && o.why !== "never_for_this_access", o.tool);
  assert.equal(oldOps.modules.flatMap((m) => m.operations).find((o) => o.tool === "maintenance_my_access").status, "allowed");
});

test("a pending agreement is reported with its area and level by area: a moved action waits, the reason says where it is now", async () => {
  await db.fixture(MOD);
  fs.writeFileSync(manifestFile(), JSON.stringify(manifestWith("1.0.1", [{ ...READ, category: "content" }, { ...WRITE, category: "content" }])));
  await prisma.module.update({ where: { id: MOD }, data: { version: "1.0.1" } });
  const key = (await createInstance(prisma, { manifest: parsed(JSON.parse(fs.readFileSync(manifestFile(), "utf8"))), names: { fr: "Notes" } })).key;
  assert.equal(await RS.recordRightBaselineOnce(), true);
  const areas = await personal(U.owner, { name: "Par domaine" });
  await setAreas(areas.id, { content: "prepare", live: "prepare" });
  fs.writeFileSync(manifestFile(), JSON.stringify(manifestWith("1.1.0", [{ ...READ, category: "content" }, { ...WRITE, category: "live" }])));
  await prisma.module.update({ where: { id: MOD }, data: { version: "1.1.0" } });
  const me = (await call(areas.code, "maintenance_my_access")).value;
  const w = me.notGranted.find((x) => x.tool === `${key}__notes_write`);
  assert.deepEqual([w.why, w.pendingReason], ["awaiting_owner_ack", "area_or_level_changed"]);
  assert.match(w.rightToTick, /domaine En direct, niveau Préparer/);
  const op = (await call(areas.code, "maintenance_available_operations", { module: MOD })).value.modules[0].operations.find((o) => o.tool === `${key}__notes_write`);
  assert.deepEqual([op.status, op.why, op.area, op.level], ["not_granted", "awaiting_owner_ack", "En direct", "Préparer"]);
  assert.match(op.ask, /En direct/);
});

/** Accesses of every kind (independent and personal, old model and by area, legacy, with full powers), each with its code. */
async function everyKind() {
  const codes = {};
  const ids = {};
  const key = async (label, scope, extra) => { const code = await T.createToken(label, scope, "t", extra); ids[label] = await T.findTokenId(code); codes[label] = code; };
  await key("independentOld", "write", {});
  await key("independentRead", "read", {});
  await key("independentFull", "write", {});
  await key("independentAreas", "write", {});
  await setAreas(ids.independentAreas, { live: "prepare" });
  await FP.setFullPowers(ids.independentFull, true);
  for (const [label, user] of [["ownerOld", U.owner], ["adminOld", U.admin], ["editorOld", U.editor], ["ownerAreas", U.owner], ["adminAreas", U.admin], ["editorAreas", U.editor], ["ownerAreasRead", U.owner], ["coarse", U.admin], ["keyPowers", U.owner]]) {
    const a = await personal(user, { name: label });
    codes[label] = a.code; ids[label] = a.id;
  }
  await setAreas(ids.ownerAreas, { live: "prepare", content: "read" });
  await setAreas(ids.adminAreas, { live: "manage" });
  await setAreas(ids.editorAreas, { live: "publish" });
  await setAreas(ids.ownerAreasRead, { live: "read" });
  await prisma.apiToken.update({ where: { id: ids.coarse }, data: { coarseCeiling: true } });
  assert.equal(await FP.setPersonalKeyFullPowers(ids.keyPowers), true);
  return codes;
}

test("the install line: counted before the install by the real rule, then checked against what each access gets right after the real install and after the owner's click", async () => {
  // A site with the guard already in place and nothing of this module.
  assert.equal(await RS.recordRightBaselineOnce(), true);
  const codes = await everyKind();
  // The read declares no right (an action of a module not yet updated for owners): it opens at once where the old rules open it, by area too for an independent access.
  const target = manifestWith("2.0.0", [{ name: "notes_read", description: "Reads the notes.", readOnly: true }, { ...WRITE, category: "live" }, { ...WIPE, category: "live" }], { mcpCategory: "live" });
  files(target);
  const fr = makeTranslator("fr", "fr");
  const reach = await REACHS.moduleReach(parsed(target));
  assert.equal(reach.mode, "install");
  const by = Object.fromEntries(reach.groups.map((g) => [`${g.change}|${g.area}|${g.level}`, g]));
  assert.deepEqual(Object.keys(by).sort(), ["add|live|manage", "add|live|prepare", "add|live|read"]);
  assert.deepEqual(by["add|live|read"].names, ["notes_read"]);

  // The real install: the row, an instance, the real server.
  await prisma.module.create({ data: { id: MOD, source: "bundled", version: "2.0.0" } });
  const key = (await createInstance(prisma, { manifest: parsed(target), names: { fr: "Notes" } })).key;
  const now = await moduleTools(codes, key);
  for (const g of reach.groups) assert.equal(g.now, countOf(now, g.names), `now ${g.area}/${g.level}: ${JSON.stringify(now)}`);
  // Installing is never an agreement: an access by area gets nothing with a declared right before the click.
  assert.deepEqual(now.ownerAreas, [], "a personal access by area: nothing before the click");
  assert.deepEqual(now.independentAreas, ["notes_read"], "an independent access by area: only the action without a declared right opens at once");
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_wipe", "notes_write"], "installing is never an agreement");
  // The owner's click.
  assert.equal((await RS.agreeToPending(RA.pendingFingerprint(await RS.pendingAcks())))?.length, 2);
  const afterClick = await moduleTools(codes, key);
  for (const g of reach.groups) assert.equal(g.after, countOf(afterClick, g.names), `after ${g.area}/${g.level}: ${JSON.stringify(afterClick)}`);
  assert.deepEqual(afterClick.ownerAreas, ["notes_write"], "live at prepare: no wipe; the read declares no right, a personal access never gets it");
  assert.deepEqual(afterClick.independentAreas, ["notes_read", "notes_write"]);
  assert.ok(by["add|live|prepare"].after > by["add|live|prepare"].now, "the write opens for more assistants after the click");

  // The words.
  const line = TXT.reachLine(by["add|live|prepare"], "install", fr);
  assert.match(line, /^1 action au domaine En direct \(Préparer\), accordée à \d+ assistants? après votre accord\.$|^1 action au domaine En direct \(Préparer\), accordée à \d+ assistants?, dont \d+ assistants? sans attendre votre accord\.$/);
  assert.match(TXT.reachHelp(by["add|live|read"], fr, "fr", "fr"), /Actions : [^_]+\.$/, "never the code name");
});

test("the update line: only the actions this version adds or changes, with the same counts as the real server after the update and after the click", async () => {
  const v1 = manifestWith("1.0.0", [{ ...READ, category: "content" }, { ...WRITE, category: "content" }]);
  files(v1);
  await prisma.module.create({ data: { id: MOD, source: "bundled", version: "1.0.0" } });
  const key = (await createInstance(prisma, { manifest: parsed(v1), names: { fr: "Notes" } })).key;
  assert.equal(await RS.recordRightBaselineOnce(), true);
  const codes = await everyKind();
  // Same version: no line.
  assert.equal(await REACHS.moduleReach(parsed(v1)), null);
  const v2 = manifestWith("1.1.0", [{ ...READ, category: "content" }, { ...WRITE, category: "live" }, { ...WIPE, category: "live" }]);
  const reach = await REACHS.moduleReach(parsed(v2));
  assert.equal(reach.mode, "update");
  assert.deepEqual(reach.groups.map((g) => `${g.change}|${g.area}|${g.level}|${g.names.join(",")}`), ["add|live|manage|notes_wipe", "change|live|prepare|notes_write"], "the read did not change: no line");
  fs.writeFileSync(manifestFile(), JSON.stringify(v2));
  await prisma.module.update({ where: { id: MOD }, data: { version: "1.1.0" } });
  const now = await moduleTools(codes, key);
  for (const g of reach.groups) assert.equal(g.now, countOf(now, g.names), `now ${g.change}: ${JSON.stringify(now)}`);
  await RS.agreeToPending(RA.pendingFingerprint(await RS.pendingAcks()));
  const afterClick = await moduleTools(codes, key);
  for (const g of reach.groups) assert.equal(g.after, countOf(afterClick, g.names), `after ${g.change}: ${JSON.stringify(afterClick)}`);
  const fr = makeTranslator("fr", "fr");
  assert.match(TXT.reachLine(reach.groups[1], "update", fr), /^Cette version modifie 1 action, désormais au domaine En direct \(Préparer\), accordée à /);
  assert.match(TXT.reachLine(reach.groups[0], "update", fr), /^Cette version ajoute 1 action au domaine En direct \(Administrer\), accordée à /);
});

test("the catalogue sheet for an assistant set by area: each tool says its area, its level, and what opens it for this access (by the real rule)", async () => {
  const v1 = manifestWith("1.0.0", [{ ...READ, category: "live" }, { ...WRITE, category: "live" }, { ...WIPE, category: "live" }]);
  files(v1);
  await prisma.module.create({ data: { id: MOD, source: "bundled", version: "1.0.0" } });
  await createInstance(prisma, { manifest: parsed(v1), names: { fr: "Notes" } });
  assert.equal(await RS.recordRightBaselineOnce(), true);
  const areas = await personal(U.owner, { name: "Par domaine" });
  await setAreas(areas.id, { live: "prepare", upkeep: "read" });
  const { catalogGet } = await import("@/core/maintenance/catalog");
  const sheet = await catalogGet({ module: MOD }, { name: "Par domaine", tokenId: areas.id });
  const by = Object.fromEntries(sheet.toolsForYourAssistant.map((x) => [x.name, x]));
  assert.deepEqual([by.notes_read.forYourAccess, by.notes_read.area, by.notes_read.level], ["granted_once_installed", "En direct", "Lire"]);
  assert.equal(by.notes_write.forYourAccess, "granted_once_installed");
  assert.deepEqual([by.notes_wipe.forYourAccess, by.notes_wipe.rightToTick], ["owner_must_tick", "Donner le niveau Administrer au domaine En direct"]);
  assert.match(sheet.toolsForYourAssistantInfo.sayToTheOwner, /Donner le niveau Administrer au domaine En direct/);
  // The old model: the same sheet as before (no area, no level).
  const old = await personal(U.owner, { name: "Ancien" });
  const oldSheet = await catalogGet({ module: MOD }, { name: "Ancien", tokenId: old.id });
  assert.ok(oldSheet.toolsForYourAssistant.every((x) => x.area === undefined && x.level === undefined && x.forYourAccess !== "awaiting_owner_ack"));
});

test("the line's words: none, all at once, after the agreement, part of them at once; singular and plural; EN", () => {
  const fr = makeTranslator("fr", "fr");
  const en = makeTranslator("en", "en");
  const g = (n, after, now) => ({ change: "add", area: "live", level: "prepare", names: ["poll_create"], labelled: [{ name: "polls__poll_create", label: { en: "Create a poll", fr: "Créer un sondage" } }], n, after, now });
  assert.equal(TXT.reachLine(g(3, 0, 0), "install", fr), "3 actions au domaine En direct (Préparer), accordées à aucun assistant.");
  assert.equal(TXT.reachLine(g(3, 2, 2), "install", fr), "3 actions au domaine En direct (Préparer), accordées à 2 assistants.");
  assert.equal(TXT.reachLine(g(3, 2, 0), "install", fr), "3 actions au domaine En direct (Préparer), accordées à 2 assistants après votre accord.");
  assert.equal(TXT.reachLine(g(1, 2, 1), "install", fr), "1 action au domaine En direct (Préparer), accordée à 2 assistants, dont 1 assistant sans attendre votre accord.");
  assert.equal(TXT.reachLine(g(3, 2, 0), "install", en), "3 actions in the area Live (Prepare), granted to 2 assistants after you agree.");
  assert.equal(TXT.reachLine(g(1, 1, 0), "install", en), "1 action in the area Live (Prepare), granted to 1 assistant after you agree.");
  // (C-459-1) The short label of the action, never its code name; without a label, a readable form; the engine's actions by their core key.
  assert.match(TXT.reachHelp(g(1, 1, 0), fr, "fr", "fr"), /Actions : Créer un sondage\.$/);
  assert.match(TXT.reachHelp({ ...g(1, 1, 0), labelled: [{ name: "polls__poll_close" }] }, fr, "fr", "fr"), /Actions : [^_]*[Pp]oll close\.$/);
  const content = REACH.reachTools({ id: "blog", version: "1.0.0", type: "content", content: { kinds: [] } }, RA.EMPTY_RIGHT_STATE);
  assert.ok(content.length > 0 && content.every((x) => x.labelled.labelKey?.startsWith("aim.label.entries.")));
  assert.doesNotMatch(TXT.reachHelp({ ...g(1, 1, 0), labelled: content.map((x) => x.labelled) }, fr, "fr", "fr"), /_/);
});

test("the agreement card: per module, the number of actions with their area and level; one button stays", async () => {
  const fr = makeTranslator("fr", "fr");
  const pending = [
    { moduleId: "polls", version: "1", name: "poll_create", right: "polls:edit", area: "audience", areaLevel: "prepare" },
    { moduleId: "polls", version: "1", name: "poll_close", right: "polls:edit", area: "audience", areaLevel: "prepare" },
    { moduleId: "polls", version: "1", name: "polls_list", right: "polls:open", readOnly: true, area: "audience", areaLevel: "read" },
    { moduleId: "blog", version: "1", name: "publish", right: "core:entries.publish", area: "content", areaLevel: "publish", engine: true },
  ];
  assert.equal(TXT.ackCardReason(pending, new Map([["polls", "Sondages"]]), fr), "Sondages : 1 action au domaine Public (Lire), 2 actions au domaine Public (Préparer) · blog : 1 action au domaine Contenu (Publier)");
  const page = fs.readFileSync("src/app/admin/(panel)/assistants/AssistantsShell.tsx", "utf8");
  assert.equal((page.match(/agreeToPendingAction\.bind/g) ?? []).length, 1, "one button");
  assert.match(page, /ackCardReason\(toAgree/);
});

test("texts: FR/EN parity of every new key, same variables, never « thème » or « catégorie », no exclamation mark", () => {
  const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
  const keys = Object.keys(fr).filter((k) => /^(fiche\.reach\.|aim\.my\.area\.|aim\.my\.awaitingAck\.area|aim\.my\.howToGetMore\.areas|aim\.ops\.how\.(areas|never|reserved)|aim\.mod\.(area\.ack|say\.areas|say\.ack)|assistants\.ack\.(module|group))/.test(k));
  assert.ok(keys.length >= 30, `${keys.length} keys`);
  const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
  for (const k of keys) {
    assert.ok(en[k], `${k} in EN`);
    assert.equal(vars(fr[k]), vars(en[k]), `${k}: same variables`);
    for (const text of [fr[k], en[k]]) {
      assert.doesNotMatch(text, /thème|catégorie|theme|categor/i, k);
      assert.doesNotMatch(text, /!/, k);
    }
    for (const sentence of fr[k].split(/(?<=[.;:])\s/)) assert.ok(sentence.replace(/[«»]/g, " ").trim().split(/\s+/).length <= 20, `${k}: « ${sentence} »`);
  }
  for (const k of Object.keys(en).filter((x) => keys.includes(x) || /^fiche\.reach\./.test(x))) assert.ok(fr[k], `${k} in FR`);
});
