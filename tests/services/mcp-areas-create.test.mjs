import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import bcrypt from "bcryptjs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useTestDb } from "../helpers/db.mjs";

// (T-095, part 7) NEW ACCESSES ARE BORN BY AREA, from the preset of their creation choice (categories.ts `PRESET_TABLE`, presets.ts `buildPreset`).
//  - pure: on the catalogue of the core and of every module of the modules repository (the frozen catalogue of part 3) × owners × every preset, the new access is
//    NEVER WIDER than what the old model gave the same choice (rule of the access and `canUse`), an old core reading the row never allows more (C3), people's data is
//    never opened (C2), no tool tied to a reserved right is opened (C1), a read-only access stays at "read", the owner's ceiling clips the levels; every difference
//    with the old profiles is one of the listed ones (stricter);
//  - stored: personal keys, OAuth connections (oauth-pr2), the setup step, the team page's « Maintenance »: born by area; « Full setup », the team page's « Standard »
//    and the earlier API's "full" stay in the old model; a change of level rewrites the levels from the preset in one write, with the preview line; approval untouched;
//  - texts: FR/EN parity, ergonomics kit, the consent screen and the creation forms show the areas in words.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const A = await import("@/core/services/mcp/access");
const C = await import("@/core/services/mcp/categories");
const PS = await import("@/core/services/mcp/presets");
const PT = await import("@/core/services/mcp/presetTexts");
const Pr = await import("@/core/services/mcp/profiles");
const T = await import("@/core/services/mcp/tokens");
const FP = await import("@/core/services/mcp/fullPowers");
const PA = await import("@/core/personalAi/service");
const POL = await import("@/core/personalAi/policy");
const P = await import("@/core/platform");
const MS = await import("@/core/maintenance/settings");
const RS = await import("@/core/modules/mcpRightAck");
const Roles = await import("@/core/auth/roles");
const { columnsOf } = await import("@/core/auth/rights");
const { setSetting } = await import("@/core/settings");
const { createInstance } = await import("@/core/instanceService");
const { FIXTURE_MODULES } = await import("../helpers/fixtureModules.mjs");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const Team = await import("@/app/admin/(panel)/assistants/actions");
const Setup = await import("@/app/admin/(auth)/setup/assistant/actions");
const { ApprovalView } = await import("../../src/app/admin/(panel)/account/connect/ApprovalView.tsx");
after(() => db.close());

// ── Pure: the frozen catalogue of part 3 (every module of the modules repository) + the real core tools ─────────────────────────

const baseline = JSON.parse(fs.readFileSync("tests/fixtures/mcp-old-model/baseline.json", "utf8"));
const coreTools = (await P.listMcpToolCatalogue()).filter((t) => !t.instanceId);
const moduleTools = baseline.tools.filter((t) => t.instanceId);
const catalogue = [...coreTools, ...moduleTools];
const owners = Object.fromEntries(Object.entries(baseline.owners).map(([k, o]) => [k, { ...o, rights: new Set(o.rights) }]));

/** What the OLD model wrote for each choice (the reference): the boxes of the profile, or the maintenance marker. */
const REFERENCE = {
  read: () => Pr.applyProfile("read", catalogue, {}, "read").grants,
  assistant: () => Pr.applyProfile("assistant", catalogue, {}, "write").grants,
  maintenance: () => ({ [A.MAINTENANCE_PROFILE]: true }),
};
const cleared = (t) => ({ ...t, ackPending: false, areaPending: false });
const newAccess = (b, personal) => ({ scope: b.scope, grants: b.grants, categoryLevels: b.levels, ...(personal ? { personal } : {}) });
const oldAccess = (preset, grants, personal) => ({ scope: C.PRESET_TABLE[preset].scope, grants, ...(personal ? { personal } : {}) });

/**
 * The ONLY differences allowed between a preset and the old choice, all stricter: people's data (C2), a tool no area may open (C1), the skin reads of « Maintenance »,
 * and an area that the owner's ceiling clipped below the table (the owner cannot use those tools now).
 */
const ALLOWED_LOSS = (preset, t, b) => {
  const area = C.categoryOf(t);
  const table = C.PRESET_TABLE[preset];
  const wanted = table.scope === "read" && C.levelRank(table.levels[area]) > C.levelRank("read") ? "read" : table.levels[area];
  return area === "people" || !C.isThemeDelegable(t) || (preset === "maintenance" && area === "appearance") || C.levelRank(b.levels[area] ?? "none") < C.levelRank(wanted);
};

test("PROPERTY: every preset, for every owner, on the core + modules catalogue: never wider than the old choice, old core never wider (C3), people closed (C2), reserved closed (C1)", () => {
  let compared = 0;
  for (const preset of C.AREA_PRESETS) for (const [who, owner] of Object.entries(owners)) for (const pending of [false, true]) {
    // `pending`: every module tool waits for the owner's agreement (the guard): the promise holds for both answers of the guard.
    const tools = pending ? catalogue.map((t) => (t.instanceId ? { ...t, areaPending: true } : t)) : catalogue;
    const reference = REFERENCE[preset]();
    const b = PS.buildPreset(preset, tools, reference, { personal: owner });
    const where = `${preset} / ${who}${pending ? " / pending" : ""}`;
    assert.ok(b, where);
    assert.equal(b.scope, C.PRESET_TABLE[preset].scope, where);
    // Only refusals (and the maintenance marker): a preset never opens a tool by an exception.
    for (const [n, v] of Object.entries(b.grants)) assert.ok(v === false || (n === A.MAINTENANCE_PROFILE && preset === "maintenance"), `${where}: ${n}`);
    assert.equal(b.grants[A.MAINTENANCE_PROFILE] === true, preset === "maintenance", `${where}: marker`);
    for (const t of tools) {
      const c = cleared(t);
      const rule = A.withinCeiling(t, b.scope) && A.grantedByAreas(c, newAccess(b));
      const before = A.withinCeiling(t, b.scope) && A.isGranted(t, reference);
      if (rule) assert.ok(before, `${where}: ${t.name} would be WIDER than the old choice`);
      // canUse with the owner's ceiling, as the assistant sees it now.
      if (A.canUse(t, newAccess(b, owner))) assert.ok(A.canUse(t, oldAccess(preset, reference, owner)), `${where}: canUse ${t.name}`);
      // C3: an old core (grants + defaults) never allows what the access does not.
      if (A.withinCeiling(t, b.scope) && A.isGranted(t, b.grants)) assert.ok(rule, `${where}: an old core would open ${t.name}`);
      // C2, C1.
      if (C.categoryOf(t) === "people") assert.equal(rule, false, `${where}: people ${t.name}`);
      if (!C.isThemeDelegable(t)) assert.equal(rule, false, `${where}: reserved ${t.name}`);
      // Every loss is one of the listed ones (stricter, CHANGELOG).
      if (!pending && before && !rule) assert.ok(ALLOWED_LOSS(preset, t, b), `${where}: unexpected loss ${t.name}`);
      compared++;
    }
    if (b.scope === "read") for (const l of Object.values(b.levels)) assert.ok(C.levelRank(l) <= C.levelRank("read"), `${where}: scope read`);
  }
  assert.ok(compared > 5000, `${compared} answers compared`);
});

test("the preset table: read = every area at Lire but people; assistant = content prepare, appearance publish, upkeep prepare, the rest read, people none; maintenance = upkeep read", () => {
  const { read, assistant, maintenance } = C.PRESET_TABLE;
  assert.deepEqual(read.levels, C.READ_ALL_START);
  assert.deepEqual([read.scope, assistant.scope, maintenance.scope], ["read", "write", "write"]);
  assert.deepEqual(assistant.levels, { content: "prepare", appearance: "publish", audience: "read", live: "read", partners: "read", shop: "read", people: "none", connections: "read", upkeep: "prepare", other: "read" });
  assert.deepEqual(Object.entries(maintenance.levels).filter(([, l]) => l !== "none"), [["upkeep", "read"]]);
  for (const p of C.AREA_PRESETS) assert.equal(C.PRESET_TABLE[p].levels.people, "none", `${p}: C2`);
  assert.ok(!C.isAreaPreset("full"), "« Full setup » is not a preset: it stays in the old model");
  // The listed losses of the table itself (no owner to clip), on this catalogue (CHANGELOG): exactly these, nothing else.
  const lost = (preset) => {
    const b = PS.buildPreset(preset, catalogue, REFERENCE[preset]());
    // (a tool waiting for the owner's agreement is counted as agreed: the guard, not the preset, holds it back)
    return catalogue.filter((t) => A.withinCeiling(t, b.scope) && A.isGranted(t, REFERENCE[preset]()) && !A.grantedByAreas(cleared(t), newAccess(b))).map((t) => t.name);
  };
  const people = (names) => names.filter((n) => C.isPeopleTool({ name: n }));
  const rest = (names) => [...new Set(names.filter((n) => !C.isPeopleTool({ name: n }) && !n.includes("__")))].sort();
  assert.deepEqual(rest(lost("read")), ["maintenance_catalog_get", "maintenance_catalog_list", "maintenance_catalog_plan"]);
  assert.deepEqual(rest(lost("assistant")), ["maintenance_backup_run", "maintenance_catalog_get", "maintenance_catalog_list", "maintenance_catalog_plan", "maintenance_check_updates", "maintenance_module_reinstall", "maintenance_module_restart"]);
  assert.deepEqual(rest(lost("maintenance")), ["maintenance_catalog_get", "maintenance_catalog_list", "maintenance_catalog_plan", "maintenance_skin_list", "maintenance_skin_status"]);
  assert.ok(people(lost("read")).includes("contacts__contacts_list") && people(lost("assistant")).includes("contacts__contact_get"), "C2: the people reads the old profiles gave");
  // A module tool other than people's data is never lost by a preset.
  for (const p of C.AREA_PRESETS) assert.deepEqual(lost(p).filter((n) => n.includes("__") && !C.isPeopleTool({ name: n })), [], p);
});

test("owner's ceiling: the levels are clipped area by area (an editor's assistant prepares the appearance at most); scope read caps at Lire", () => {
  const editor = owners.editor;
  const levels = PS.presetLevels("assistant", catalogue, { personal: editor });
  assert.equal(levels.appearance, "prepare", "the menu, the home page and the site identity need the admin tier: no « Publier » for an editor");
  assert.equal(levels.content, "prepare");
  const ownerLevels = PS.presetLevels("assistant", catalogue, { personal: owners.owner });
  assert.equal(ownerLevels.appearance, "publish");
  assert.deepEqual(PS.presetLevels("read", catalogue), Object.fromEntries(Object.entries(C.READ_ALL_START).filter(([, l]) => l !== "none")));
  // A read-only preset never goes above « Lire », whatever the table would say.
  for (const l of Object.values(PS.presetLevels("read", catalogue, { personal: owners.owner }))) assert.equal(l, "read");
});

test("summary in words: levels highest first, people always named when closed, other closed areas grouped; only the areas of the site", async () => {
  const fr = makeTranslator("fr", "fr");
  const en = makeTranslator("en", "en");
  const all = C.MCP_CATEGORIES;
  assert.equal(PT.presetSummary(fr, C.PRESET_TABLE.read.levels, all), "Lire : Contenu, Apparence, Public, En direct, Partenaires et soutiens, Boutique, Comptes et connexions, Entretien du site, Autres. Aucun : Personnes et données privées.");
  assert.equal(PT.presetSummary(fr, C.PRESET_TABLE.assistant.levels, all), "Publier : Apparence. Préparer : Contenu, Entretien du site. Lire : Public, En direct, Partenaires et soutiens, Boutique, Comptes et connexions, Autres. Aucun : Personnes et données privées.");
  assert.equal(PT.presetSummary(en, C.PRESET_TABLE.maintenance.levels, all), "Read: Site upkeep. None: People and private data, the other areas.");
  assert.equal(PT.presetSummary(en, C.PRESET_TABLE.read.levels, ["content", "upkeep"]), "Read: Content, Site upkeep.", "only the areas of this site");
});

// ── Stored accesses ──────────────────────────────────────────────────────────────────────────────────────────────────────

const PASSWORD = "correct horse 12";
const blog = FIXTURE_MODULES.find((b) => b.manifest.id === "blog").manifest;
let U;
beforeEach(async () => {
  await db.reset();
  PA.resetPersonalPasswordLimits();
  globalThis.curiosaTestSession = null;
  await setSetting("i18n.default", "en");
  await setSetting("i18n.enabled", ["en", "fr"]);
  await setSetting("setup.completed", true);
  await db.fixture("blog");
  await createInstance(prisma, { manifest: blog, nickname: "News", names: { en: "News" } });
  // What start-up records on a real site (the guard's baseline): the tools installed now are not waiting for an agreement.
  await RS.recordRightBaselineOnce();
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
const rowOf = (id) => prisma.apiToken.findUnique({ where: { id } });
const levelsOf = async (id) => C.parseCategoryLevels((await rowOf(id)).categoryLevels);
/** The tools the OLD model would list for the same choice (same owner, same catalogue). */
async function oldListed(userId, level) {
  const old = await PA.legacyLevelRights(userId, level);
  const owner = (await T.getTokenGrants((await prisma.apiToken.findFirst({ where: { ownerId: userId, revokedAt: null } })).id)).personal;
  return new Set((await P.listMcpTools()).filter((t) => A.canUse(t, { scope: old.scope, grants: old.grants, personal: owner })).map((t) => t.name));
}

test("personal keys: each level is born by area, never wider than the old model, journal says so; the earlier API's « full » stays in the old model", async () => {
  for (const level of ["read", "assistant", "maintenance"]) {
    const r = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level, name: `K-${level}` });
    assert.equal(r.ok, true, r.reason);
    const row = await rowOf(r.id);
    assert.ok(row.categoryLevels, level);
    assert.equal(row.scope, C.PRESET_TABLE[level].scope);
    assert.deepEqual(await levelsOf(r.id), PS.presetLevels(level, await P.listMcpToolCatalogue(), { personal: (await T.getTokenGrants(r.id)).personal }));
    for (const v of Object.values(JSON.parse(row.grants))) assert.ok(v === false || level === "maintenance");
    assert.equal(PA.levelOfRow(row), level, "the person's screen still names the level");
    const now = new Set(await listed(r.code));
    const before = await oldListed(U.owner.id, level);
    for (const n of now) assert.ok(before.has(n), `${level}: ${n} is new`);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: "mcp.personal.create", target: `K-${level} (level ${level}, by area)` } }), level);
  }
  // The earlier API's "full" starting point: installs by request, tied to a reserved right: the old model, as before.
  const full = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, profile: "full", name: "Full" });
  assert.equal((await rowOf(full.id)).categoryLevels, null);
});

test("an editor's assistant: levels clipped to the editor, the assistant gets the news drafts; approval untouched (asks first)", async () => {
  await POL.setPersonOverride(U.editor.id, "allow");
  const r = await PA.createPersonalAccess(U.editor.id, { password: PASSWORD, level: "assistant", name: "Ed" });
  assert.equal(r.ok, true, r.reason);
  assert.equal((await levelsOf(r.id)).appearance, "prepare");
  const seen = await listed(r.code);
  assert.ok(seen.includes("news__create_draft") && !seen.includes("navigation_set"), seen.join());
  assert.equal(await MS.getApprovalMode(r.id), "human");
  // The owner's assistant asks first for the site identity, exactly as before (approval reads no area).
  const o = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level: "assistant", name: "Own" });
  const asked = await call(o.code, "site_settings_set", { name: { en: "Brume" } });
  assert.equal(asked.value?.status, "pending_approval", JSON.stringify(asked));
});

test("setup step: « Read only » and « Assistant » are born by area, « Full setup » stays in the old model; the team page: « Maintenance » by area, « Standard » old", async () => {
  as(U.owner);
  const made = {};
  for (const profile of ["read", "assistant", "full"]) {
    const f = new FormData(); f.set("name", `S-${profile}`); f.set("profile", profile);
    const r = await Setup.createSetupAccessAction(null, f);
    assert.ok(r.created, JSON.stringify(r));
    made[profile] = await rowOf(r.created.id);
  }
  assert.ok(made.read.categoryLevels && made.assistant.categoryLevels);
  assert.equal(made.full.categoryLevels, null);
  assert.deepEqual(JSON.parse(made.full.grants), Pr.applyProfile("full", await P.listMcpToolCatalogue(), {}, "write").grants, "« Full setup »: the same boxes as before");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "mcp.token.create", target: { startsWith: "S-assistant (profile assistant, by area)" } } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "mcp.token.create", target: { startsWith: "S-full (profile full)" } } }));
  const team = async (name, extra) => { const f = new FormData(); f.set("accessLabel", name); for (const [k, v] of Object.entries(extra)) f.set(k, v); const r = await Team.createTokenAction(null, f); assert.ok(r.created, JSON.stringify(r)); return prisma.apiToken.findFirst({ where: { name } }); };
  const upkeep = await team("Upkeep", { profile: "maintenance" });
  assert.deepEqual(C.parseCategoryLevels(upkeep.categoryLevels), { upkeep: "read" });
  assert.equal(JSON.parse(upkeep.grants)[A.MAINTENANCE_PROFILE], true, "the marker stays (the person's screen, an old core)");
  const standard = await team("Standard", { scope: "write" });
  assert.equal(standard.categoryLevels, null, "« Standard » starts from the modules' defaults: the old model");
  assert.equal(standard.grants, "{}");
});

test("a change of level on an access set by area rewrites the levels AND the exceptions from the new preset in one write; full powers off; an old access keeps the old model; the preview counts what the save gives", async () => {
  const a = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level: "assistant", name: "Switch" });
  assert.equal(await FP.setPersonalKeyFullPowers(a.id), true);
  const stored = JSON.parse((await rowOf(a.id)).grants);
  await T.saveTokenGrants(a.id, { ...stored, redirects_list: false, media_list: true });
  const previews = await PA.levelChangePreviews(U.owner.id);
  assert.equal(previews.get(a.id).dropped, 1, "the preview says that the action allowed apart goes");
  assert.ok(previews.get(a.id).after.read > 0);
  assert.equal((await PA.setOwnAccessLevel(U.owner.id, a.id, "read")).ok, true);
  const row = await rowOf(a.id);
  const expected = await PA.personalLevelGrants(U.owner.id, "read");
  assert.equal(row.scope, "read");
  assert.deepEqual(await levelsOf(a.id), expected.categoryLevels, "the levels of the new preset, nothing kept from « Assistant »");
  const storedBefore = { ...stored, redirects_list: false, media_list: true };
  const keptFalses = Object.fromEntries(Object.entries(storedBefore).filter(([, v]) => v === false));
  assert.deepEqual(JSON.parse(row.grants), { ...expected.grants, ...keptFalses }, "the exceptions of the new preset, and every refusal it had stays (a false is never dropped)");
  assert.equal(JSON.parse(row.grants).redirects_list, false, "the refusal chosen by hand");
  assert.equal(await FP.hasFullPowers(a.id), false);
  assert.equal((await listed(a.code)).length, previews.get(a.id).after.read, "the assistant lists what the preview counted");
  const personal = (await T.getTokenGrants(a.id)).personal;
  const counted = new Set((await P.listMcpToolCatalogue()).filter((t) => !t.instanceOptedOut && A.canUse(t, { scope: row.scope, grants: JSON.parse(row.grants), categoryLevels: expected.categoryLevels, personal })).map((t) => t.name)).size;
  assert.equal(previews.get(a.id).after.read, counted, "the preview line counts exactly what the save gives");
  assert.equal(JSON.parse(row.grants).media_list, undefined, "an action allowed apart is not carried over: the new level never gives more than its preset");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "mcp.personal.rights", target: "Switch: level read, by area; 1 allowed apart no more (media_list)" } }));
  // An access of the old model keeps it (moving to areas is the conversion, with its own preview).
  const o = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level: "read", name: "Old" });
  const old = await PA.legacyLevelRights(U.owner.id, "read");
  await prisma.apiToken.update({ where: { id: o.id }, data: { scope: old.scope, grants: JSON.stringify(old.grants), categoryLevels: null } });
  assert.equal((await PA.setOwnAccessLevel(U.owner.id, o.id, "assistant")).ok, true);
  assert.equal((await rowOf(o.id)).categoryLevels, null);
  assert.deepEqual(JSON.parse((await rowOf(o.id)).grants), (await PA.legacyLevelRights(U.owner.id, "assistant")).grants);
  // Saving the same level changes nothing.
  const g = (await rowOf(a.id)).grants;
  assert.equal((await PA.setOwnAccessLevel(U.owner.id, a.id, "read")).ok, true);
  assert.equal((await rowOf(a.id)).grants, g);
});

test("tools waiting for the owner's agreement stay closed on a new access by area until the owner agrees (the guard is unchanged)", async () => {
  await prisma.setting.deleteMany({ where: { key: { in: ["mcp.rightBaseline", "mcp.categoryAck"] } } });
  await prisma.setting.create({ data: { key: "mcp.rightBaseline", locale: "", value: JSON.stringify({ tools: {}, content: true, areas: true }) } });
  const r = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level: "assistant", name: "Held" });
  assert.ok(!(await listed(r.code)).includes("news__create_draft"), "an engine tool not covered by the baseline waits");
  const pending = await RS.pendingAcks();
  assert.ok(pending.length > 0);
  const { pendingFingerprint } = await import("@/core/services/mcp/rightAck");
  assert.ok(await RS.agreeToPending(pendingFingerprint(pending)));
  assert.ok((await listed(r.code)).includes("news__create_draft"), "once agreed, the area opens it");
});

// ── Texts and screens ─────────────────────────────────────────────────────────────────────────────────────────────────────

test("consent screen: each level's « ? » lists the areas and levels in words; the hard refusals of a connection stay above areas", async () => {
  const en = makeTranslator("en", "en");
  const fr = makeTranslator("fr", "fr");
  const VIEW = { requestId: "r".repeat(22), identity: "claude", clientName: "Claude", destinationHost: "claude.ai", ageSeconds: 5, replaced: 0, levels: ["read", "assistant"], csrf: "x", firstTime: false };
  const areas = { read: PT.presetSummary(fr, C.PRESET_TABLE.read.levels, ["content", "people"]), assistant: PT.presetSummary(fr, C.PRESET_TABLE.assistant.levels, ["content", "people"]) };
  const noop = async () => null;
  const html = renderToStaticMarkup(React.createElement(ApprovalView, { t: fr, view: VIEW, personName: "Camille", approve: noop, refuse: noop, areas }));
  const text = html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
  assert.ok(text.includes("Ce que cet accès peut faire : Lire : Contenu. Aucun : Personnes et données privées."), text);
  assert.ok(text.includes("Ce que cet accès peut faire : Préparer : Contenu. Aucun : Personnes et données privées."), text);
  const bare = renderToStaticMarkup(React.createElement(ApprovalView, { t: en, view: VIEW, personName: "Camille", approve: noop, refuse: noop }));
  assert.ok(!bare.includes("What this access can do"), "without areas, the screen is the one of before");
  // A connection's hard refusals come before any area (access.ts order): a tool managing accesses is never opened by a level.
  const tool = { name: "maintenance_token_create", readOnly: false, default: false, destructive: false };
  assert.equal(A.canUse(tool, { scope: "write", grants: {}, oauth: true, categoryLevels: { upkeep: "manage" }, personal: owners.owner }), false);
  assert.match(fs.readFileSync("src/app/admin/(panel)/account/connect/page.tsx", "utf8"), /personalLevelAreas\(user\.id, l\)/, "the summary is clipped to the signed-in person");
});

test("texts: same keys and variables in French and English, no forbidden word, tone, short labels; never « thème » nor « catégorie »", async () => {
  const { forbiddenWords, toneProblems, labelProblems } = await import("../../testsupport/ergonomics.mjs");
  const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
  const keys = ["myai.levelDropped", "myai.levelDropped.one", "aim.preset.title", "aim.preset.tip", "aim.preset.line", "aim.preset.others", "assistants.areas.screen.start.assistant", "assistants.areas.screen.start.assistant.tip", "ai.profile.assistant.l4", "connect.level.assistant"];
  const vars = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  for (const [lang, d] of [["fr", fr], ["en", en]]) for (const k of keys) {
    assert.ok(typeof d[k] === "string" && d[k].length > 0, `${lang} ${k}`);
    assert.equal(vars(d[k]), vars(fr[k]), `${lang} ${k}: variables`);
    assert.deepEqual(forbiddenWords(d[k], "core"), [], `${lang} ${k}: forbidden word`);
    assert.deepEqual(toneProblems(d[k], lang), [], `${lang} ${k}: tone`);
    assert.ok(!/thème|catégorie/i.test(d[k]) && !/\b(theme|category)\b/i.test(d[k]), `${lang} ${k}`);
  }
  for (const k of ["aim.preset.title", "assistants.areas.screen.start.assistant"]) for (const d of [fr, en]) assert.deepEqual(labelProblems(d[k]), [], k);
  // What the profile and the consent say is exact: no backup nor update for « Assistant » any more (reserved rights, never opened by a preset).
  for (const d of [fr, en]) assert.ok(!/sauvegarde|copies de sécurité|backup|safety copies|update/i.test(`${d["ai.profile.assistant.l4"]} ${d["connect.level.assistant"]}`));
  // The creation forms carry the bubble: the setup step, the personal level, the consent, the team page's « Maintenance ».
  assert.match(fs.readFileSync("src/app/admin/(auth)/setup/assistant/AssistantStep.tsx", "utf8"), /chosen\.areas && <span data-testid="setup-assistant-areas"><HelpTip always help=\{chosen\.areas\}/);
  assert.match(fs.readFileSync("src/app/admin/(panel)/account/MyAccessesCard.tsx", "utf8"), /tip: t\(PRESET_TIP_KEY/);
  assert.match(fs.readFileSync("src/components/admin/McpTokenCreator.tsx", "utf8"), /labels\.profile\.areas && /);
  assert.match(fs.readFileSync("src/components/admin/MyAccesses.tsx", "utf8"), /data-testid="my-access-level-preview"/);
  assert.match(fs.readFileSync("src/app/admin/(panel)/account/MyAccessesCard.tsx", "utf8"), /myai\.levelDropped/);
});

test("ergonomics: the creation forms keep their budget (R4: at most 5 visible fields) and their choices (R19: 2 to 4)", () => {
  // Setup step: the name and the profile (3 choices). Personal access: name, password, level (≤ 3 choices). Consent: level and duration. Nothing new to fill in.
  const step = fs.readFileSync("src/app/admin/(auth)/setup/assistant/AssistantStep.tsx", "utf8");
  assert.equal((step.match(/<input /g) ?? []).length, 2, "the name and the radio of the profile");
  const mine = fs.readFileSync("src/components/admin/MyAccesses.tsx", "utf8");
  const form = mine.slice(mine.indexOf('data-testid="my-access-form"'), mine.indexOf("</form>", mine.indexOf('data-testid="my-access-form"')));
  assert.equal((form.match(/<input |<Segmented /g) ?? []).length, 3);
  assert.ok(Pr.ACCESS_PROFILES.length <= 4 && PA.ACCESS_LEVELS.length <= 4 && C.STARTING_POINTS.length <= 4, "R19");
});
