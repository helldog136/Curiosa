import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

// T-095 part 6: the tools the CONTENT ENGINE builds for every content instance take their area from the module manifest. An update that moves them to another
// area, or a change of their level in the areas, waits for the owner's click like a module action does; the agreement is keyed by module and kind, so a new
// instance of an agreed module waits for nothing. Baselines written before are completed once: nothing open closes. The real MCP server, the real content
// provider, the real database; nothing mocked.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const A = await import("@/core/services/mcp/access");
const FP = await import("@/core/services/mcp/fullPowers");
const RA = await import("@/core/services/mcp/rightAck");
const CAT = await import("@/core/services/mcp/categories");
const ET = await import("@/core/content/engineTools");
const RS = await import("@/core/modules/mcpRightAck");
const OC = await import("@/core/services/mcp/ownerCeiling");
const T = await import("@/core/services/mcp/tokens");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const P = await import("@/core/platform");
const M = await import("@/core/maintenance/actions");
const OPS = await import("@/core/maintenance/operations");
const PA = await import("@/core/personalAi/service");
const Roles = await import("@/core/auth/roles");
const { columnsOf } = await import("@/core/auth/rights");
const { createInstance } = await import("@/core/instanceService");
const { parseManifest } = await import("@/core/modules/manifest");
const { setSetting } = await import("@/core/settings");
const { installModule } = await import("@/core/modules/installer");
const Actions = await import("@/app/admin/(panel)/assistants/actions");
after(() => db.close());

const MOD = "blog";
const PASSWORD = "correct horse 12";
const KINDS = ["create_draft", "get_entry", "list_entries", "publish", "unpublish", "update_draft", "update_published_meta"];
// (T-095 deletions) An engine kind added after the guard: never written into a baseline, it waits for the owner's click on every site, a new one included.
const LATER = ["delete_entry"];
const ALL = [...KINDS, ...LATER].sort();
/** What waits apart from the kinds added later (what these tests were written about: the tools that were in force). */
const moved = async () => (await RS.pendingAcks()).filter((d) => !LATER.includes(d.name));
let U; let KEY;

const manifestFile = (id = MOD) => path.join(db.dir, "modules", id, "module.json");
const manifestOf = (id = MOD) => { const parsed = parseManifest(JSON.parse(fs.readFileSync(manifestFile(id), "utf8"))); assert.ok(parsed.ok, parsed.error); return parsed.manifest; };

beforeEach(async () => {
  await db.reset();
  M.resetMaintenanceState();
  PA.resetPersonalPasswordLimits();
  globalThis.curiosaTestSession = null;
  await setSetting("i18n.default", "en");
  await setSetting("i18n.enabled", ["en", "fr"]);
  await setSetting("setup.completed", true);
  await db.fixture(MOD);
  KEY = (await createInstance(db.prisma, { manifest: manifestOf(), names: { en: "News" } })).key;
  const hash = bcrypt.hashSync(PASSWORD, 4);
  const mk = (name, level) => db.prisma.user.create({ data: { email: `${name}@example.org`, name, passwordHash: hash, ...columnsOf(level) } });
  U = { owner: await mk("etoile_nord", "owner"), editor: await mk("lune_douce", "editor") };
  await Roles.syncSystemAssignments();
});

/** Ships a new version of the content module in the area given (`mcpCategory`; absent: the default of a content module, `content`). */
async function release(version, area) {
  const { mcpCategory: _gone, ...m } = JSON.parse(fs.readFileSync(manifestFile(), "utf8"));
  fs.writeFileSync(manifestFile(), JSON.stringify({ ...m, version, ...(area ? { mcpCategory: area } : {}) }));
  await db.prisma.module.update({ where: { id: MOD }, data: { version } });
}

const rpc = (token, method, params = {}) => handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), P.listMcpTools);
const namesOf = async (token, key = KEY) => (await (await rpc(token, "tools/list")).json()).result.tools.map((t) => t.name).filter((n) => n.startsWith(`${key}__`)).map((n) => n.slice(key.length + 2)).sort();
async function callable(token, tool, args) {
  const body = await (await rpc(token, "tools/call", { name: `${KEY}__${tool}`, arguments: args })).json();
  return !body.error && !body.result?.isError;
}
/** An access by AREA (content may prepare, live may manage), a strict access of the old model, a personal key with full powers and a legacy access. */
async function accesses() {
  const areas = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, profile: "full", name: "Areas" });
  const boxes = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, profile: "full", name: "Boxes" });
  const powers = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level: "assistant", name: "Powers" });
  assert.equal(areas.ok && boxes.ok && powers.ok, true);
  await db.prisma.apiToken.update({ where: { id: areas.id }, data: { categoryLevels: JSON.stringify({ content: "prepare", live: "manage" }), grants: "{}" } });
  await db.prisma.apiToken.update({ where: { id: boxes.id }, data: { grants: JSON.stringify({ [`${KEY}__publish`]: true }) } });
  assert.equal(await FP.setPersonalKeyFullPowers(powers.id), true);
  const legacy = await T.createToken("Legacy", "write", "etoile_nord@example.org");
  await db.prisma.apiToken.update({ where: { id: await T.findTokenId(legacy) }, data: { ownerId: U.owner.id, coarseCeiling: true } });
  return { areas: areas.code, boxes: boxes.code, powers: powers.code, legacy, areasId: areas.id };
}
const others = async (a) => ({ boxes: await namesOf(a.boxes), powers: await namesOf(a.powers), legacy: await namesOf(a.legacy) });
const as = (u) => { globalThis.curiosaTestSession = { user: { id: u.id, sv: u.sessionVersion ?? 0 } }; };
const stored = async (key) => JSON.parse((await db.prisma.setting.findUnique({ where: { key_locale: { key, locale: "" } } }))?.value ?? "null");
const pendingNow = async () => (await RS.pendingAcks()).map((d) => `${d.engine ? "content:" : ""}${d.name}~${d.area}^${d.areaLevel}`);
const click = async () => assert.ok((await RS.agreeToPending(RA.pendingFingerprint(await RS.pendingAcks())))?.length > 0);

test("a content module moved to another area: its engine tools wait for the owner; only areas are held back; the owner's click agrees", async () => {
  assert.equal(await RS.recordRightBaselineOnce(), true);
  const base = await stored(RA.BASELINE_KEY);
  assert.equal(base.content, true, "a baseline written from now on records the engine tools at once");
  assert.deepEqual(Object.keys(base.tools).sort(), KINDS.map((k) => `${MOD}/content:${k}`), "by module and kind, never by instance");
  assert.deepEqual(base.tools[`${MOD}/content:publish`], { right: "core:entries.publish", level: 2, version: "1.0.0", area: "content", areaLevel: "publish" });
  const a = await accesses();
  const before = await others(a);
  assert.deepEqual(await namesOf(a.areas), ["create_draft", "get_entry", "list_entries", "update_draft"], "content prepares: publishing needs publish");
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), LATER, "a kind added after the guard waits from the start, even on a baseline written now");

  // A new version in the same area: nothing else waits.
  await release("1.0.1");
  assert.deepEqual(await moved(), []);

  // The module moves to `live`, where the access may manage. Without the guard, the access by areas would gain publishing.
  await release("1.1.0", "live");
  const pending = await RS.pendingAcks();
  assert.deepEqual(pending.map((d) => d.name).sort(), ALL, "every engine tool moved, each once");
  assert.ok(pending.every((d) => d.engine === true && d.area === "live"));
  assert.match(RA.pendingFingerprint(pending), /^blog\/content:create_draft=core:entries\.edit#2~live\^prepare@1\.1\.0\|/);
  assert.deepEqual(await namesOf(a.areas), [], "the access by areas gains nothing, and keeps nothing of the moved tools");
  assert.equal(await callable(a.areas, "create_draft", { title: "A draft" }), false, "called by name: refused");
  assert.deepEqual(await others(a), before, "the old model, full powers and a legacy access never read the area: nothing changes");
  const ops = (await OPS.availableOperations({ name: "Areas", tokenId: a.areasId }, { module: MOD })).modules[0];
  assert.deepEqual(ops.operations.filter((o) => o.why === "awaiting_owner_ack").length, 8, "the assistant is told why, for each engine tool");

  // The owner agrees on the assistants page: the click records the new area, by module and kind; the journal names the kind as it is keyed.
  as(U.editor);
  await assert.rejects(Actions.agreeToPendingAction(RA.pendingFingerprint(pending)));
  as(U.owner);
  assert.deepEqual(await Actions.agreeToPendingAction(RA.pendingFingerprint(pending)), { ok: "Granted: 8. Assistants see them after they reconnect." });
  assert.match((await db.prisma.auditLog.findFirst({ where: { action: "mcp.categories.ack" } })).target, /blog@1\.1\.0\/content:create_draft/);
  assert.deepEqual((await stored(RA.ACK_KEY)).tools[`${MOD}/content:publish`], { right: "core:entries.publish", level: 2, version: "1.1.0", area: "live", areaLevel: "publish" });
  assert.deepEqual(await RS.pendingAcks(), []);
  assert.deepEqual(await namesOf(a.areas), ALL, "live manages: every engine tool, publishing and deleting included");
  assert.equal(await callable(a.areas, "create_draft", { title: "A draft" }), true);

  // Back to its first area: the baseline covers it (not a kind added later: the baseline never holds it, the agreement holds `live`). To a third one: it waits again.
  await release("1.2.0");
  assert.deepEqual(await moved(), []);
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), LATER);
  await release("1.3.0", "partners");
  assert.equal((await RS.pendingAcks()).length, 8);
  assert.deepEqual(await others(a), before);
});

test("a new instance of an agreed content module waits for nothing; a content module added later waits for the click; a module's own publish keeps its own rule", async () => {
  assert.equal(await RS.recordRightBaselineOnce(), true);
  const a = await accesses();
  await release("1.1.0", "live");
  await click();
  // A second blog: the same tools, in the same area, at the same level. No click.
  const second = (await createInstance(db.prisma, { manifest: manifestOf(), names: { en: "Diary" } })).key;
  assert.deepEqual(await RS.pendingAcks(), []);
  assert.deepEqual(await namesOf(a.areas, second), ALL, "the agreement is the module's, not the instance's");
  // A content module installed after the baseline: its engine tools were never in force, they wait like the new actions of any module added later.
  await db.fixture("links");
  const links = (await createInstance(db.prisma, { manifest: manifestOf("links"), names: { en: "Links" } })).key;
  const waiting = await RS.pendingAcks();
  assert.ok(waiting.length > 0 && waiting.every((d) => d.moduleId === "links" && d.engine === true), JSON.stringify(waiting.map((d) => d.moduleId)));
  assert.deepEqual(await namesOf(a.areas, links), [], "held back until the click");
  assert.deepEqual(await namesOf(a.areas, second), ALL, "the blogs are untouched");
  await click();
  assert.deepEqual(await namesOf(a.areas, links), ["create_draft", "get_entry", "list_entries", "update_draft"], "content prepares: the click opens what the area allows");
  // The engine yields `publish` to a module that declares its own: no engine entry, no engine card line for it.
  const yielded = ET.engineToolsOf({ id: "m", content: {}, mcp: [{ name: "publish" }] }).map((x) => x.kind);
  assert.equal(yielded.length, 7);
  assert.equal(yielded.includes("publish"), false);
  assert.deepEqual(ET.engineToolsOf({ id: "m", type: "other" }), [], "not a content module: no engine tool");
});

test("a change of the level in the areas waits too (a core that computes another level); what the guard records is what the areas read on the served tool", async () => {
  assert.equal(await RS.recordRightBaselineOnce(), true);
  const a = await accesses();
  // The level and area recorded are exactly the ones `canUse` reads on every served engine tool.
  const served = (await P.listMcpTools()).filter((t) => t.name.startsWith(`${KEY}__`));
  assert.equal(served.length, 8);
  const declared = await RS.declaredEngineTools();
  for (const t of served) {
    const d = declared.find((x) => `${KEY}__${x.name}` === t.name);
    assert.equal(d.areaLevel, CAT.levelOf(t), t.name);
    assert.equal(d.area, CAT.categoryOf(t), t.name);
    assert.equal(d.right, t.requires.right, t.name);
    assert.equal(t.areaPending, LATER.some((k) => t.name === `${KEY}__${k}`) ? true : undefined, t.name);
  }
  // A baseline written by a core that computed another level for create_draft: the tool waits, alone; the click records the level of now.
  const base = await stored(RA.BASELINE_KEY);
  base.tools[`${MOD}/content:create_draft`].areaLevel = "read";
  await db.prisma.setting.update({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } }, data: { value: JSON.stringify(base) } });
  assert.deepEqual(await pendingNow(), ["content:create_draft~content^prepare", "content:delete_entry~content^manage"]);
  assert.deepEqual(await namesOf(a.areas), ["get_entry", "list_entries", "update_draft"]);
  await click();
  assert.deepEqual(await namesOf(a.areas), ["create_draft", "get_entry", "list_entries", "update_draft"]);
});

test("migration: a baseline written before engine tools is completed once; nothing open closes; a later move waits; absent or unreadable fails closed", async () => {
  // A site where the guard ran before engine tools were recorded: a readable baseline, marked for areas, without engine entries.
  await db.prisma.setting.create({ data: { key: RA.BASELINE_KEY, locale: "", value: JSON.stringify({ tools: {}, areas: true }) } });
  const a = await accesses();
  const open = await namesOf(a.areas);
  assert.deepEqual(open, ["create_draft", "get_entry", "list_entries", "update_draft"], "not yet recorded: engine tools are not checked (the behaviour before)");
  assert.deepEqual(await RS.pendingAcks(), []);
  // Installed but without an instance: recorded too (its tools were in force for any instance created later).
  await db.fixture("links");

  assert.equal(await RS.recordEngineToolsOnce(), true);
  const base = await stored(RA.BASELINE_KEY);
  assert.equal(base.content, true);
  assert.equal(base.areas, true, "the mark of areas is kept");
  assert.ok(Object.keys(base.tools).includes(`${MOD}/content:publish`) && Object.keys(base.tools).some((k) => k.startsWith("links/content:")));
  assert.deepEqual(await namesOf(a.areas), open, "nothing open closed");
  assert.deepEqual(await moved(), []);
  assert.ok(!Object.keys(base.tools).some((k) => k.endsWith("/content:delete_entry")), "a kind added later is never recorded by the one-time record");
  assert.equal(await RS.recordEngineToolsOnce(), false, "once only");
  const links = (await createInstance(db.prisma, { manifest: manifestOf("links"), names: { en: "Links" } })).key;
  assert.deepEqual(await moved(), [], "an instance of a module installed at the record waits for nothing");
  assert.ok((await namesOf(a.areas, links)).includes("create_draft"));

  // Afterwards, a move waits.
  await release("1.1.0", "live");
  assert.equal((await moved()).length, 7);
  assert.deepEqual(await namesOf(a.areas), []);

  // A module install or update records them first when start-up could not (here: an install that fails on its address).
  await release("1.0.0");
  await db.prisma.setting.update({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } }, data: { value: JSON.stringify({ tools: {}, areas: true }) } });
  await installModule("not an address");
  assert.equal((await stored(RA.BASELINE_KEY)).content, true);
  assert.deepEqual(await moved(), []);

  // Absent: fail closed (start-up writes it, marked, before anything is served).
  await db.prisma.setting.delete({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } } });
  assert.deepEqual(await namesOf(a.areas), [], "absent: no area grants an engine tool");
  assert.equal(await RS.recordEngineToolsOnce(), false, "absent: left to recordRightBaselineOnce");
  // Unreadable: left alone, fail closed.
  await db.prisma.setting.create({ data: { key: RA.BASELINE_KEY, locale: "", value: "{not json" } });
  assert.equal(await RS.recordEngineToolsOnce(), false);
  assert.equal((await db.prisma.setting.findUnique({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } } })).value, "{not json");
  assert.deepEqual(await namesOf(a.areas), []);
});

test("pure rules: engine flags, the one-time record, and the guard only ever removes", () => {
  const st = (baseline, ack = { tools: {} }, open = false) => ({ baseline, ack, ...(open ? { engineOpen: true } : {}) });
  const e = (area, areaLevel) => ({ right: "core:entries.edit", level: 2, version: "1", area, areaLevel });
  const k = "m/content:create_draft";
  assert.equal(RA.engineKey("m", "create_draft"), k);
  assert.deepEqual(RA.engineFlags(st({ tools: { [k]: e("content", "prepare") } }), "m", "create_draft", "content", "prepare"), {});
  assert.deepEqual(RA.engineFlags(st({ tools: { [k]: e("content", "prepare") } }), "m", "create_draft", "live", "prepare"), { areaPending: true }, "moved");
  assert.deepEqual(RA.engineFlags(st({ tools: { [k]: e("content", "prepare") } }), "m", "create_draft", "content", "publish"), { areaPending: true }, "level changed");
  assert.deepEqual(RA.engineFlags(st({ tools: { [k]: { right: "x", level: 2, version: "1" } } }), "m", "create_draft", "content", "prepare"), { areaPending: true }, "a missing area covers nothing");
  assert.deepEqual(RA.engineFlags(st({ tools: {} }, { tools: { [k]: e("live", "prepare") } }), "m", "create_draft", "live", "prepare"), {}, "agreed");
  assert.deepEqual(RA.engineFlags(st({ tools: {} }, { tools: {} }, true), "m", "create_draft", "live", "prepare"), {}, "a baseline from before: not checked");
  assert.deepEqual(RA.engineFlags(RA.EMPTY_RIGHT_STATE, "m", "create_draft", "content", "prepare"), { areaPending: true }, "nothing readable: fail closed");
  assert.deepEqual(RA.engineFlags(st({ tools: { "m/create_draft": e("content", "prepare") } }), "m", "create_draft", "content", "prepare"), { areaPending: true }, "a module action of the same name never covers an engine tool");
  assert.equal(RA.engineOpenOf(JSON.stringify({ tools: {} })), true);
  assert.equal(RA.engineOpenOf({ tools: {}, content: true }), false);
  for (const bad of [undefined, null, "", "{not json", "[]", JSON.stringify({ tools: [] }), JSON.stringify({})]) assert.equal(RA.engineOpenOf(bad), false, String(bad));
  assert.deepEqual(RA.parseAck({ tools: {}, areas: true, content: true }), { tools: {}, areas: true, content: true });
  assert.deepEqual(RA.parseAck({ tools: {}, content: "yes" }), { tools: {} });
  // withEngineTools: completes once, never overwrites an entry; withAgreed and withAreas keep the mark.
  const d = { moduleId: "m", version: "2", name: "create_draft", readOnly: false, right: "core:entries.edit", area: "live", areaLevel: "prepare", engine: true };
  assert.deepEqual(RA.withEngineTools({ tools: { [k]: e("content", "prepare") }, areas: true }, [d]), { tools: { [k]: e("content", "prepare") }, areas: true, content: true });
  assert.deepEqual(RA.withEngineTools({ tools: {}, areas: true }, [d]), { tools: { [k]: { right: "core:entries.edit", level: 2, version: "2", area: "live", areaLevel: "prepare" } }, areas: true, content: true });
  assert.equal(RA.withEngineTools({ tools: {}, content: true }, [d]), null);
  assert.equal(RA.withAgreed({ tools: {}, areas: true, content: true }, [d]).content, true);
  assert.equal(RA.withAreas({ tools: { "x/y": { right: "x:a", level: 1, version: "1" } }, content: true }, new Map()).content, true);
  assert.equal(RA.declaredKey(d), k);
  assert.equal(RA.pendingFingerprint([d]), "m/content:create_draft=core:entries.edit#2~live^prepare@2");
  // A module action and an engine tool of the same name are two lines.
  assert.equal(RA.pendingOf(st({ tools: {} }), [{ ...d, engine: undefined, right: "m:open" }, d]).length, 2);

  // Property, on tools shaped as the engine serves them: `areaPending` never makes a tool MORE usable, and changes nothing for an access without levels by area.
  const owner = (tier, rights = []) => ({ ownerId: "o", active: true, tier, rights: new Set(rights), fingerprint: tier });
  const owners = [undefined, owner("owner"), owner("admin"), owner("editor", ["core:entries.edit"]), OC.INERT_STATE("o", "paused")];
  const kinds = [{}, { coarse: true }, { keyPowers: true }, { oauth: true }, { fullPowers: true }];
  const levelSets = [undefined, {}, { live: "manage" }, { content: "prepare" }, { content: "publish", live: "read" }];
  let checked = 0; let removed = 0;
  for (const kind of ET.ENGINE_TOOL_KINDS) for (const area of ["content", "live"]) for (const o of owners) for (const kk of kinds) for (const levels of levelSets) for (const scope of ["read", "write"]) for (const grants of [{}, { [`i__${kind.kind}`]: true }, { [`i__${kind.kind}`]: false }]) {
    const t = { name: `i__${kind.kind}`, instanceId: "i", readOnly: kind.readOnly, default: kind.default, destructive: kind.destructive === true, ...(kind.request ? { request: true } : {}), requires: { right: ET.engineToolRight(kind.kind) }, category: area };
    const token = { scope, grants, ...(o ? { personal: o } : {}), ...kk, ...(levels ? { categoryLevels: levels } : {}) };
    const opened = A.canUse(t, token);
    const held = A.canUse({ ...t, areaPending: true }, token);
    const what = JSON.stringify({ kind: kind.kind, area, o: o?.tier, kk, levels, scope, grants });
    assert.ok(!held || opened, `never gains ${what}`);
    if (levels === undefined) assert.equal(held, opened, `the old model never reads the area ${what}`);
    if (opened && !held) removed++;
    checked++;
  }
  assert.ok(checked > 1000 && removed > 0, `${checked} ${removed}`);
});
