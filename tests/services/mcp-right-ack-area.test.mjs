import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

// T-095 part 5: a module update that MOVES a tool to another area (same right, same level) waits for the owner's agreement, like a new right; only what an AREA would
// grant is held back. Entries written before areas were recorded are completed once with the area each tool has then: nothing open closes. The real MCP server,
// the real module provider, the real database; nothing mocked.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const A = await import("@/core/services/mcp/access");
const FP = await import("@/core/services/mcp/fullPowers");
const RA = await import("@/core/services/mcp/rightAck");
const CAT = await import("@/core/services/mcp/categories");
const RS = await import("@/core/modules/mcpRightAck");
const OC = await import("@/core/services/mcp/ownerCeiling");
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
const B = await import("@/core/backup/export");
const Rs = await import("@/core/backup/restore");
const Actions = await import("@/app/admin/(panel)/assistants/actions");
after(() => db.close());

const MOD = "demo-rightack";
const PASSWORD = "correct horse 12";
let U; let KEY;

beforeEach(async () => {
  await db.reset();
  M.resetMaintenanceState();
  PA.resetPersonalPasswordLimits();
  globalThis.curiosaTestSession = null;
  await setSetting("i18n.default", "en");
  await setSetting("i18n.enabled", ["en", "fr"]);
  await setSetting("setup.completed", true);
  await db.fixture(MOD);
  const parsed = parseManifest(JSON.parse(fs.readFileSync(manifestFile(), "utf8")));
  assert.ok(parsed.ok, parsed.error);
  KEY = (await createInstance(db.prisma, { manifest: parsed.manifest, names: { en: "Notes" } })).key;
  const hash = bcrypt.hashSync(PASSWORD, 4);
  const mk = (name, level) => db.prisma.user.create({ data: { email: `${name}@example.org`, name, passwordHash: hash, ...columnsOf(level) } });
  U = { owner: await mk("etoile_nord", "owner"), editor: await mk("lune_douce", "editor") };
  await Roles.syncSystemAssignments();
});

const manifestFile = () => path.join(db.dir, "modules", MOD, "module.json");
const READ = { name: "notes_read", description: "Reads the notes.", readOnly: true, right: "open" };
const WRITE = { name: "notes_write", description: "Writes a note.", default: true, right: "notes.edit" };
/** Ships a new version of the test module, each tool in the area given; `writeLevel`: the level the write declares (`mcp[].level`), absent when undefined. */
async function release(version, readArea, writeArea, writeLevel) {
  const m = JSON.parse(fs.readFileSync(manifestFile(), "utf8"));
  fs.writeFileSync(manifestFile(), JSON.stringify({ ...m, version, mcp: [{ ...READ, category: readArea }, { ...WRITE, category: writeArea, ...(writeLevel ? { level: writeLevel } : {}) }] }));
  await db.prisma.module.update({ where: { id: MOD }, data: { version } });
}
const LEVELS = { content: "read", live: "manage", partners: "manage" };

const rpc = (token, method, params = {}) => handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), P.listMcpTools);
const names = async (token) => (await (await rpc(token, "tools/list")).json()).result.tools.map((t) => t.name).filter((n) => n.startsWith(`${KEY}__`)).map((n) => n.slice(KEY.length + 2)).sort();
async function callable(token, tool) {
  const body = await (await rpc(token, "tools/call", { name: `${KEY}__${tool}`, arguments: {} })).json();
  return !body.error && !body.result?.isError;
}
/** An access with rights BY AREA, a strict access of the old model, and a personal key with full powers. */
async function accesses() {
  const areas = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, profile: "full", name: "Areas" });
  const boxes = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, profile: "full", name: "Boxes" });
  const powers = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level: "assistant", name: "Powers" });
  assert.equal(areas.ok && boxes.ok && powers.ok, true);
  await db.prisma.apiToken.update({ where: { id: areas.id }, data: { categoryLevels: JSON.stringify(LEVELS), grants: "{}" } });
  await db.prisma.apiToken.update({ where: { id: boxes.id }, data: { grants: JSON.stringify({ [`${KEY}__notes_write`]: true }) } });
  assert.equal(await FP.setPersonalKeyFullPowers(powers.id), true);
  return { areas: areas.code, boxes: boxes.code, powers: powers.code, areasId: areas.id };
}
const as = (u) => { globalThis.curiosaTestSession = { user: { id: u.id, sv: u.sessionVersion ?? 0 } }; };
const stored = async (key) => JSON.parse((await db.prisma.setting.findUnique({ where: { key_locale: { key, locale: "" } } }))?.value ?? "null");

test("a tool moved to another area waits for the owner; a same-area update does not; the owner's click agrees to the new area; only areas are held back", async () => {
  await release("1.0.1", "content", "content");
  assert.equal(await RS.recordRightBaselineOnce(), true);
  assert.deepEqual(Object.values((await stored(RA.BASELINE_KEY)).tools).map((e) => e.area), ["content", "content"], "the baseline records the area");
  assert.equal((await stored(RA.BASELINE_KEY)).areas, true);
  const a = await accesses();
  const before = { areas: await names(a.areas), boxes: await names(a.boxes), powers: await names(a.powers) };
  assert.deepEqual(before, { areas: ["notes_read"], boxes: ["notes_read", "notes_write"], powers: ["notes_read", "notes_write"] }, "content is at read: the write needs prepare");

  // A new version that keeps every area: nothing waits.
  await release("1.0.2", "content", "content");
  assert.deepEqual(await RS.pendingAcks(), []);

  // The modules change: the write MOVES to `live`, where the access may manage. Without the guard, the access by areas would gain it.
  await release("1.1.0", "content", "live");
  const pending = await RS.pendingAcks();
  assert.deepEqual(pending.map((d) => `${d.name}~${d.area}`), ["notes_write~live"], "the moved tool waits, alone");
  assert.match(RA.pendingFingerprint(pending), /~live\^prepare@1\.1\.0$/, "the area and the level are part of what the owner saw");
  assert.deepEqual(await names(a.areas), before.areas, "the access by areas gains nothing");
  assert.equal(await callable(a.areas, "notes_write"), false, "called by name: refused");
  assert.deepEqual(await names(a.boxes), before.boxes, "the old model never reads the area: nothing changes");
  assert.deepEqual(await names(a.powers), before.powers, "full powers never read the area: nothing changes");
  const ops = (await OPS.availableOperations({ name: "Areas", tokenId: a.areasId }, { module: MOD })).modules[0];
  assert.deepEqual(ops.operations.map((o) => [o.status, o.why ?? null]), [["allowed", null], ["not_granted", "awaiting_owner_ack"]], "the assistant is told why");
  // An exception for the tool is the owner's choice for THAT tool: a move does not touch it.
  await db.prisma.apiToken.update({ where: { id: a.areasId }, data: { grants: JSON.stringify({ [`${KEY}__notes_write`]: true }) } });
  assert.equal(await callable(a.areas, "notes_write"), true);
  await db.prisma.apiToken.update({ where: { id: a.areasId }, data: { grants: "{}" } });

  // The owner agrees on the assistants page: the card counts and names it, the click records the new area.
  as(U.editor);
  await assert.rejects(Actions.agreeToPendingAction(RA.pendingFingerprint(pending)));
  as(U.owner);
  assert.deepEqual(await Actions.agreeToPendingAction(RA.pendingFingerprint(pending)), { ok: "Granted: 1. Assistants see them after they reconnect." });
  assert.match((await db.prisma.auditLog.findFirst({ where: { action: "mcp.categories.ack" } })).target, /demo-rightack@1\.1\.0\/notes_write/);
  assert.deepEqual((await stored(RA.ACK_KEY)).tools[`${MOD}/notes_write`], { right: `${MOD}:notes.edit`, level: 2, version: "1.1.0", area: "live", areaLevel: "prepare" });
  assert.deepEqual(await RS.pendingAcks(), []);
  assert.deepEqual(await names(a.areas), ["notes_read", "notes_write"]);

  // Back to its first area: the baseline covers it. To a third one: it waits again.
  await release("1.2.0", "content", "content");
  assert.deepEqual(await RS.pendingAcks(), []);
  await release("1.3.0", "content", "partners");
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_write"]);
  assert.deepEqual(await names(a.areas), ["notes_read"]);
  // A read moved out of an area the access reads into one it manages waits too (any move waits).
  await release("1.4.0", "live", "live");
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_read"]);
  assert.deepEqual(await names(a.areas), ["notes_write"]);
});

test("a change of the DECLARED level that changes the level in the areas waits (raised, lowered, removed, added); the same level, or one equal to the computed level, does not", async () => {
  // The baseline knows the write in another area, so that every step below is measured against the owner's agreement only.
  await release("1.0.1", "content", "content", "manage");
  assert.equal(await RS.recordRightBaselineOnce(), true);
  const a = await accesses();
  await db.prisma.apiToken.update({ where: { id: a.areasId }, data: { categoryLevels: JSON.stringify({ content: "read", live: "publish" }) } });
  const pendingNow = async () => (await RS.pendingAcks()).map((d) => `${d.name}^${d.areaLevel}`);
  const click = async () => assert.ok((await RS.agreeToPending(RA.pendingFingerprint(await RS.pendingAcks()))).length > 0);
  // What the agreement records is the level the areas read on the served tool.
  for (const t of (await P.listMcpTools()).filter((x) => x.moduleId === MOD)) {
    const d = (await RS.declaredModuleTools()).find((x) => `${KEY}__${x.name}` === t.name);
    assert.equal(d.areaLevel, CAT.levelOf(t), t.name);
  }
  await release("1.0.2", "content", "live", "manage");
  await click();
  const boxes = await names(a.boxes);
  assert.deepEqual(await names(a.areas), ["notes_read"], "manage is above publish");
  await release("1.0.3", "content", "live", "manage");
  assert.deepEqual(await pendingNow(), [], "the same declared level: nothing");
  await release("1.1.0", "content", "live", "publish");
  assert.deepEqual(await pendingNow(), ["notes_write^publish"], "lowered");
  assert.deepEqual(await names(a.areas), ["notes_read"], "the access by areas gains nothing");
  assert.equal(await callable(a.areas, "notes_write"), false);
  assert.deepEqual(await names(a.boxes), boxes, "the old model never reads the level in the areas");
  await click();
  assert.deepEqual(await names(a.areas), ["notes_read", "notes_write"], "the owner's click re-agrees");
  await release("1.2.0", "content", "live", undefined);
  assert.deepEqual(await pendingNow(), ["notes_write^prepare"], "removed (publish to the computed prepare)");
  assert.deepEqual(await names(a.areas), ["notes_read"], "held back until the click: the guard only removes");
  await click();
  await release("1.3.0", "content", "live", "prepare");
  assert.deepEqual(await pendingNow(), [], "added, equal to the computed level: nothing changes for any area");
  await release("1.3.1", "content", "live", undefined);
  assert.deepEqual(await pendingNow(), [], "removed, equal to the computed level: nothing");
  await release("1.4.0", "content", "live", "publish");
  assert.deepEqual(await pendingNow(), ["notes_write^publish"], "added, above the computed level");
  await click();
  assert.deepEqual(await names(a.areas), ["notes_read", "notes_write"]);
  await release("1.5.0", "content", "live", "manage");
  assert.deepEqual(await pendingNow(), ["notes_write^manage"], "raised");
  assert.deepEqual(await names(a.areas), ["notes_read"]);
  assert.deepEqual(await names(a.boxes), boxes);
});

test("migration: entries without area or level in the areas are completed once with the ones each tool has then; nothing open closes, a later move or level change waits", async () => {
  await release("1.0.1", "content", "live", "publish");
  // A site where the guard ran before areas were recorded: the baseline knows the read, the owner agreed to the write; no area anywhere. A third entry is for a module no longer installed.
  await db.prisma.setting.create({ data: { key: RA.BASELINE_KEY, locale: "", value: JSON.stringify({ tools: { [`${MOD}/notes_read`]: { right: `${MOD}:open`, level: 1, version: "1.0.0" } } }) } });
  await db.prisma.setting.create({ data: { key: RA.ACK_KEY, locale: "", value: JSON.stringify({ tools: { [`${MOD}/notes_write`]: { right: `${MOD}:notes.edit`, level: 2, version: "1.0.1" }, "gone/tool": { right: "gone:open", level: 1, version: "1" } } }) } });
  const a = await accesses();
  const open = await names(a.areas);
  assert.deepEqual(open, ["notes_read", "notes_write"], "before the completion, an entry without area covers any area (the behaviour before this rule)");
  assert.deepEqual(await RS.pendingAcks(), []);

  assert.equal(await RS.recordAreasOnce(), 2, "both rows completed");
  assert.deepEqual(await stored(RA.BASELINE_KEY), { tools: { [`${MOD}/notes_read`]: { right: `${MOD}:open`, level: 1, version: "1.0.0", area: "content", areaLevel: "read" } }, areas: true });
  assert.deepEqual(await stored(RA.ACK_KEY), { tools: { [`${MOD}/notes_write`]: { right: `${MOD}:notes.edit`, level: 2, version: "1.0.1", area: "live", areaLevel: "publish" }, "gone/tool": { right: "gone:open", level: 1, version: "1" } }, areas: true }, "a tool not installed keeps no area");
  assert.deepEqual(await names(a.areas), open, "nothing open closed");
  assert.deepEqual(await RS.pendingAcks(), []);
  assert.equal(await RS.recordAreasOnce(), 0, "once only");
  // Afterwards, a change of the level in the areas waits too.
  await release("1.0.2", "content", "live", "manage");
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_write"]);
  await release("1.0.1", "content", "live", "publish");
  assert.deepEqual(await RS.pendingAcks(), []);

  // Afterwards, a move waits.
  await release("1.1.0", "content", "partners");
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_write"]);
  assert.deepEqual(await names(a.areas), ["notes_read"]);

  // A module install or update completes them first when start-up could not (here: an install that fails on its address).
  await db.prisma.setting.update({ where: { key_locale: { key: RA.ACK_KEY, locale: "" } }, data: { value: JSON.stringify({ tools: { [`${MOD}/notes_write`]: { right: `${MOD}:notes.edit`, level: 2, version: "1.0.1" } } }) } });
  await installModule("not an address");
  assert.equal((await stored(RA.ACK_KEY)).tools[`${MOD}/notes_write`].area, "partners", "the area of the tool at that moment, before the module change");
  // An unreadable row is left alone (it covers nothing).
  await db.prisma.setting.update({ where: { key_locale: { key: RA.ACK_KEY, locale: "" } }, data: { value: "{not json" } });
  assert.equal(await RS.recordAreasOnce(), 0);
  assert.equal((await db.prisma.setting.findUnique({ where: { key_locale: { key: RA.ACK_KEY, locale: "" } } })).value, "{not json");
});

test("a restore still drops the agreement and keeps the site's own baseline, areas included", async () => {
  await release("1.0.1", "content", "content");
  await RS.recordRightBaselineOnce();
  await release("1.1.0", "content", "live");
  assert.equal((await RS.agreeToPending(RA.pendingFingerprint(await RS.pendingAcks())))?.length, 1);
  const own = (await db.prisma.setting.findUnique({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } } })).value;
  const ack = await stored(RA.ACK_KEY);
  const made = await B.createBackup("a-solid-backup-password", { iterations: 1000 });
  const opened = Rs.openBackup(made.buffer, "a-solid-backup-password", 1000);
  assert.ok(opened.ok);
  opened.backup.data.settings.push({ key: RA.ACK_KEY, locale: "", value: ack });
  assert.equal((await Rs.applyRestore(opened.backup, { confirmCustom: [], actor: "etoile_nord@example.org" })).ok, true);
  assert.equal(await db.prisma.setting.findUnique({ where: { key_locale: { key: RA.ACK_KEY, locale: "" } } }), null, "dropped by the restore");
  assert.equal((await db.prisma.setting.findUnique({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } } })).value, own);
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_write"], "the move waits again on the restored site");
});

test("pure rules: the area of an entry, the one-time completion, and the guard only ever removes", () => {
  const right = "m:open";
  const st = (baseline, ack = { tools: {} }) => ({ baseline, ack });
  const entry = (extra = {}) => ({ right, level: 2, version: "1", ...extra });
  const tool = { name: "t" };
  // No area given by the caller: not checked (the flags of before).
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry({ area: "live" }) } }), "m", tool, right), {});
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry({ area: "live" }) } }), "m", tool, right, "live"), {});
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry({ area: "live" }) } }), "m", tool, right, "content"), { areaPending: true });
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry() } }), "m", tool, right, "content"), {}, "not marked: an entry without area covers any area");
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry() }, areas: true }), "m", tool, right, "content"), { areaPending: true }, "marked: it covers none");
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry({ area: "live" }) } }, { tools: { "m/t": entry({ area: "content" }) }, areas: true }), "m", tool, right, "content"), {}, "agreed to the new area");
  assert.deepEqual(RA.rightFlags(st({ tools: {} }, { tools: { "m/t": entry({ area: "live" }) } }), "m", tool, right, "content"), { rightIsNew: true, areaPending: true }, "a new right agreed in another area");
  assert.deepEqual(RA.rightFlags(st({ tools: {} }), "m", tool, right, "content"), { rightIsNew: true, ackPending: true }, "a new right not agreed: ackPending alone");
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry({ area: "live" }) } }), "m", tool, "m:other", "live"), { rightIsNew: true, ackPending: true });
  // Parsing keeps the area and the mark; an older shape parses as before.
  assert.deepEqual(RA.parseAck({ tools: { "m/t": entry({ area: "live" }) }, areas: true }), { tools: { "m/t": entry({ area: "live" }) }, areas: true });
  assert.deepEqual(RA.parseAck({ tools: { "m/t": entry({ area: "" }) }, areas: "yes" }), { tools: { "m/t": entry() } });
  // withAreas: once, the area of NOW, nothing for a marked or complete state; withAgreed marks only a state without old entries.
  const old = { tools: { "m/t": entry(), "m/u": entry({ area: "people" }), "x/y": entry() } };
  const now = new Map([["m/t", { area: "live", areaLevel: "prepare" }], ["m/u", { area: "content", areaLevel: "manage" }]]);
  assert.deepEqual(RA.withAreas(old, now), { tools: { "m/t": entry({ area: "live", areaLevel: "prepare" }), "m/u": entry({ area: "people", areaLevel: "manage" }), "x/y": entry() }, areas: true }, "a recorded value is kept, a missing one completed");
  assert.equal(RA.withAreas({ ...old, areas: true }, new Map()), null);
  assert.equal(RA.withAreas({ tools: { "m/u": entry({ area: "people", areaLevel: "read" }) } }, new Map()), null);
  // The level in the areas: same rules as the area.
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry({ area: "live", areaLevel: "prepare" }) } }), "m", tool, right, "live", "prepare"), {});
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry({ area: "live", areaLevel: "prepare" }) } }), "m", tool, right, "live", "manage"), { areaPending: true }, "raised");
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry({ area: "live", areaLevel: "manage" }) } }), "m", tool, right, "live", "prepare"), { areaPending: true }, "lowered");
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry({ area: "live" }) } }), "m", tool, right, "live", "manage"), {}, "not marked: a missing level covers any");
  assert.deepEqual(RA.rightFlags(st({ tools: { "m/t": entry({ area: "live" }) }, areas: true }), "m", tool, right, "live", "manage"), { areaPending: true }, "marked: it covers none");
  const d = { moduleId: "m", version: "2", name: "v", right, area: "live", areaLevel: "prepare" };
  assert.equal(RA.withAgreed(old, [d]).areas, undefined, "older entries stay as they are until the completion");
  assert.deepEqual(RA.withAgreed(RA.EMPTY_ACK, [d]), { tools: { "m/v": entry({ version: "2", area: "live", areaLevel: "prepare" }) }, areas: true });
  assert.equal(RA.pendingFingerprint([d]), "m/v=m:open#2~live^prepare@2");

  // Property: `areaPending` never makes a tool MORE usable, and changes nothing for an access that has no levels by area.
  const owner = (tier, rights = []) => ({ ownerId: "o", active: true, tier, rights: new Set(rights), fingerprint: tier });
  const owners = [undefined, owner("owner"), owner("admin"), owner("editor", ["m:open"]), OC.INERT_STATE("o", "paused")];
  const kinds = [{}, { coarse: true }, { keyPowers: true }, { oauth: true }, { fullPowers: true }];
  const levelSets = [undefined, {}, { live: "manage" }, { live: "read", other: "manage" }];
  const tools = [{ readOnly: true, default: true }, { readOnly: false, default: true }, { readOnly: false, default: false, destructive: true }];
  let checked = 0; let removed = 0;
  for (const o of owners) for (const k of kinds) for (const levels of levelSets) for (const scope of ["read", "write"]) for (const grants of [{}, { "i__t": true }, { "i__t": false }]) for (const base of tools) for (const rightIsNew of [false, true]) {
    const t = { name: "i__t", instanceId: "i", moduleId: "m", requires: { right }, category: "live", ...base, ...(rightIsNew ? { rightIsNew } : {}) };
    const token = { scope, grants, ...(o ? { personal: o } : {}), ...k, ...(levels ? { categoryLevels: levels } : {}) };
    const open = A.canUse(t, token);
    const held = A.canUse({ ...t, areaPending: true }, token);
    const what = JSON.stringify({ o: o?.tier, k, levels, scope, grants, base, rightIsNew });
    assert.ok(!held || open, `never gains ${what}`);
    if (levels === undefined) assert.equal(held, open, `the old model never reads the area ${what}`);
    if (open && !held) removed++;
    checked++;
  }
  assert.ok(checked > 1000 && removed > 0, `${checked} ${removed}`);
});

test("the area screen and the conversion preview treat a moved or level-changed tool like a tool whose right waits: never counted as allowed by its area", async () => {
  const S = await import("@/core/services/mcp/areaScreen");
  const AC = await import("@/core/services/mcp/areaConversion");
  const owner = { ownerId: "o", active: true, tier: "owner", rights: new Set(), fingerprint: "x" };
  const tool = (name, extra = {}) => ({ name: `bot__${name}`, title: name, readOnly: true, default: true, destructive: false, instanceId: "i-bot", moduleId: "bot", category: "live", requires: { tier: "editor" }, ...extra });
  const cat = [tool("commands_list"), tool("timers_list", { areaPending: true })];
  // The screen: shown as pending, never counted as allowed, whatever the level of its area.
  const live = S.areaRows({ scope: "write", grants: {}, personal: owner, categoryLevels: { live: "manage" } }, cat).find((r) => r.area === "live");
  assert.equal(live.tools.find((t) => t.name === "bot__timers_list").pending, true);
  for (const level of CAT.MCP_LEVELS.slice(1)) assert.deepEqual(S.areaCount(live, level), { allowed: 1, total: 2, exceptions: 0, pending: 1 }, level);
  // The conversion of an access of the old model that holds it: the same rights before and after (E' = E), the moved tool kept by an exception, never by its area.
  const before = { scope: "write", grants: {}, personal: owner };
  const p = AC.proposeAreas(before, cat);
  assert.equal(p.ok, true, p.reason);
  assert.equal(p.before, p.after);
  assert.deepEqual(p.allowedApart, ["bot__timers_list"]);
  assert.equal(AC.sameRights(before, { ...before, grants: p.grants, categoryLevels: p.levels }, cat), true);
  const byArea = A.grantedByAreas(cat[1], { scope: "write", grants: {}, categoryLevels: p.levels });
  assert.equal(byArea, false, "its area alone does not give it");
  // Without the flag the same tool is counted by its area (the flag is what holds it back).
  const free = S.areaRows({ scope: "write", grants: {}, personal: owner, categoryLevels: { live: "read" } }, cat.map((t) => ({ ...t, areaPending: undefined }))).find((r) => r.area === "live");
  assert.deepEqual(S.areaCount(free, "read"), { allowed: 2, total: 2, exceptions: 0, pending: 0 });
});
