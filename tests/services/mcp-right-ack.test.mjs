import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

// T-095, guard C-9-1: a module that starts declaring `mcp[].right` opens nothing to an existing AI access (strict personal key, personal key with full powers,
// legacy access) until the owner agrees on the assistants page. The real MCP server, the real module provider, the real database; nothing mocked.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const T = await import("@/core/services/mcp/tokens");
const A = await import("@/core/services/mcp/access");
const FP = await import("@/core/services/mcp/fullPowers");
const RA = await import("@/core/services/mcp/rightAck");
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
const { setSetting, getSetting } = await import("@/core/settings");
const { installModule } = await import("@/core/modules/installer");
const B = await import("@/core/backup/export");
const Rs = await import("@/core/backup/restore");
const F = await import("@/core/backup/format");
const { readTarGz } = await import("@/core/backup/tar");
const Actions = await import("@/app/admin/(panel)/assistants/actions");
after(() => db.close());

const MOD = "demo-rightack";
const PASSWORD = "correct horse 12";
let U; let KEY; // the people, and the key of the module instance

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
  U = { owner: await mk("etoile_nord", "owner"), editor: await mk("lune_douce", "editor"), admin: await mk("camille", "admin") };
  await Roles.syncSystemAssignments();
});

const manifestFile = () => path.join(db.dir, "modules", MOD, "module.json");
const READ = { name: "notes_read", description: "Reads the notes.", readOnly: true };
const WRITE = { name: "notes_write", description: "Writes a note.", default: true };
const WIPE = { name: "notes_wipe", description: "Deletes every note.", destructive: true };
/** Ships a new version of the test module (the files on disk and the module row), as an update from the catalogue would. */
async function release(version, mcp) {
  const m = JSON.parse(fs.readFileSync(manifestFile(), "utf8"));
  fs.writeFileSync(manifestFile(), JSON.stringify({ ...m, version, mcp }));
  await db.prisma.module.update({ where: { id: MOD }, data: { version } });
}
const RIGHTS = [{ ...READ, right: "open" }, { ...WRITE, right: "notes.edit" }];

const rpc = (token, method, params = {}) => handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), P.listMcpTools);
const names = async (token) => (await (await rpc(token, "tools/list")).json()).result.tools.map((t) => t.name).filter((n) => n.startsWith(`${KEY}__`)).map((n) => n.slice(KEY.length + 2)).sort();
async function callable(token, tool) {
  const body = await (await rpc(token, "tools/call", { name: `${KEY}__${tool}`, arguments: {} })).json();
  return !body.error && !body.result?.isError;
}
/** The three kinds of existing access the guard is about. */
async function accesses() {
  const strict = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, profile: "full", name: "Strict" });
  const powers = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level: "assistant", name: "Powers" });
  assert.equal(strict.ok && powers.ok, true);
  assert.equal(await FP.setPersonalKeyFullPowers(powers.id), true);
  // Full powers do not read the boxes: every tool of this module is unticked on purpose.
  await db.prisma.apiToken.update({ where: { id: powers.id }, data: { grants: JSON.stringify({ [`${KEY}__notes_read`]: false, [`${KEY}__notes_write`]: false, [`${KEY}__notes_wipe`]: false }) } });
  const legacy = await T.createToken("Legacy", "write", "etoile_nord@example.org");
  await db.prisma.apiToken.update({ where: { id: await T.findTokenId(legacy) }, data: { ownerId: U.owner.id, coarseCeiling: true } });
  return { strict: strict.code, powers: powers.code, legacy };
}
const as = (u) => { globalThis.curiosaTestSession = { user: { id: u.id, sv: u.sessionVersion ?? 0 } }; };
const agreeNow = async () => RS.agreeToPending(RA.pendingFingerprint(await RS.pendingAcks()));

test("before/after on existing accesses: declaring rights opens nothing until the owner agrees; agreeing opens; a new version asks again for its new action only", async () => {
  const a = await accesses();
  // BEFORE the modules change: no right declared. Hidden from strict accesses (fail closed), open to the legacy one (admin fallback).
  assert.deepEqual(await names(a.strict), []);
  assert.deepEqual(await names(a.powers), []);
  assert.equal(await callable(a.powers, "notes_read"), false);
  assert.deepEqual(await names(a.legacy), ["notes_read", "notes_write"]);

  // The modules change: version 1.1.0 declares rights. WITHOUT the guard the strict access and the full-powers key would now see and call both (proved below by the agreement).
  await release("1.1.0", RIGHTS);
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_read", "notes_write"], "both wait, reads included");
  assert.deepEqual(await names(a.strict), [], "the strict access gains nothing");
  assert.deepEqual(await names(a.powers), [], "the full-powers key gains nothing");
  assert.equal(await callable(a.strict, "notes_read"), false);
  assert.equal(await callable(a.powers, "notes_write"), false, "called by name: refused");
  assert.deepEqual(await names(a.legacy), ["notes_read", "notes_write"], "the legacy access loses nothing it had");

  // The assistant is told why, and how it opens.
  const ops = (await OPS.availableOperations({ name: "Strict", tokenId: await T.findTokenId(a.strict) }, { module: MOD })).modules[0];
  assert.deepEqual(ops.operations.map((o) => [o.status, o.why]), [["not_granted", "awaiting_owner_ack"], ["not_granted", "awaiting_owner_ack"]]);
  assert.match(ops.howToGrant, /Grant the new actions/);

  // A list that changed after the page was drawn is not agreed to.
  assert.equal(await RS.agreeToPending("cv/cv_read=cv:open#1@0.5.0"), null);
  assert.equal(await getSetting(RA.ACK_KEY), undefined);

  // The owner agrees: both open, for every existing access.
  assert.equal((await agreeNow()).length, 2);
  assert.deepEqual(await RS.pendingAcks(), []);
  // (the write stays off for the strict access: its box was written unticked when the access was created, above the owner ceiling then; the read had no box)
  assert.deepEqual(await names(a.strict), ["notes_read"]);
  assert.deepEqual(await names(a.powers), ["notes_read", "notes_write"], "full powers apply once agreed, whatever the boxes say");
  assert.equal(await callable(a.strict, "notes_read"), true);
  assert.equal(await callable(a.powers, "notes_write"), true);

  // Version 1.2.0 keeps the two and adds an irreversible action: only the new one waits.
  await release("1.2.0", [...RIGHTS, { ...WIPE, right: "notes.edit" }]);
  assert.deepEqual((await RS.pendingAcks()).map((d) => `${d.name}@${d.version}`), ["notes_wipe@1.2.0"]);
  assert.deepEqual(await names(a.powers), ["notes_read", "notes_write"]);
  assert.equal(await callable(a.powers, "notes_wipe"), false);
  // A new access created now is held back the same way (it did not agree to anything either).
  const late = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level: "assistant", name: "Late" });
  await FP.setPersonalKeyFullPowers(late.id);
  assert.equal(await callable(late.code, "notes_wipe"), false);
  await agreeNow();
  assert.equal(await callable(a.powers, "notes_wipe"), true);
  assert.equal(await callable(late.code, "notes_wipe"), true, "an access created after the agreement is unaffected");

  // Version 1.3.0 raises the level of an agreed tool (a read becomes a write): it waits again; a version with nothing new waits for nothing.
  await release("1.3.0", [{ ...READ, readOnly: false, right: "open" }, { ...WRITE, right: "notes.edit" }, { ...WIPE, right: "notes.edit" }]);
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_read"]);
  await agreeNow();
  await release("1.3.1", [{ ...READ, readOnly: false, right: "open" }, { ...WRITE, right: "notes.edit" }, { ...WIPE, right: "notes.edit" }]);
  assert.deepEqual(await RS.pendingAcks(), [], "same tools, same rights, same levels: no new agreement");
  // A changed right waits again.
  await release("1.4.0", [{ ...READ, readOnly: false, right: "open" }, { ...WRITE, right: "open" }, { ...WIPE, right: "notes.edit" }]);
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_write"]);
});

test("fail closed: a missing, unreadable or malformed agreement agrees to nothing", async () => {
  const a = await accesses();
  await release("1.1.0", RIGHTS);
  await agreeNow();
  assert.deepEqual(await names(a.strict), ["notes_read"]);
  assert.equal(await callable(a.powers, "notes_read"), true);
  for (const bad of ["{not json", "[]", "null", JSON.stringify({ tools: [] }), JSON.stringify({ tools: { [`${MOD}/notes_read`]: { right: `${MOD}:open`, level: 9 } } }), JSON.stringify({ [`${MOD}/notes_read`]: true })]) {
    await db.prisma.setting.update({ where: { key_locale: { key: RA.ACK_KEY, locale: "" } }, data: { value: bad } });
    assert.deepEqual(await names(a.strict), [], bad);
    assert.equal(await callable(a.powers, "notes_read"), false, bad);
  }
  await db.prisma.setting.delete({ where: { key_locale: { key: RA.ACK_KEY, locale: "" } } });
  assert.deepEqual(await names(a.strict), []);
});

test("the owner action: right core:mcp.tokens, journal mcp.categories.ack, nothing to agree = nothing written", async () => {
  await release("1.1.0", RIGHTS);
  const fp = RA.pendingFingerprint(await RS.pendingAcks());
  as(U.editor);
  await assert.rejects(Actions.agreeToPendingAction(fp));
  assert.equal(await getSetting(RA.ACK_KEY), undefined, "an editor agrees to nothing");
  as(U.owner);
  assert.deepEqual(await Actions.agreeToPendingAction("stale"), { error: "The list changed. Read it again, then grant." }, "a list that changed is said, not agreed to");
  assert.deepEqual(await Actions.agreeToPendingAction(fp), { ok: "Granted: 2. Assistants see them after they reconnect." });
  assert.deepEqual(await RS.pendingAcks(), []);
  const line = await db.prisma.auditLog.findFirst({ where: { action: "mcp.categories.ack" } });
  assert.equal(line?.actor, "etoile_nord@example.org");
  assert.match(line.target, /demo-rightack@1\.1\.0\/notes_read/);
  assert.ok((await Actions.agreeToPendingAction(fp)).error);
  assert.equal(await db.prisma.auditLog.count({ where: { action: "mcp.categories.ack" } }), 1, "nothing left: no second line");
});

test("never in a backup, and a restore drops it even when the file carries it", async () => {
  await release("1.1.0", RIGHTS);
  await agreeNow();
  const stored = await getSetting(RA.ACK_KEY);
  assert.ok(stored);
  const made = await B.createBackup("a-solid-backup-password", { iterations: 1000 });
  const files = Object.fromEntries(readTarGz(made.plain).map((f) => [f.path, f.content]));
  assert.ok(!JSON.parse(files[F.DATA_FILES.settings].toString("utf8")).some((s) => s.key === RA.ACK_KEY), "not in the file");
  const opened = Rs.openBackup(made.buffer, "a-solid-backup-password", 1000);
  assert.ok(opened.ok);
  opened.backup.data.settings.push({ key: RA.ACK_KEY, locale: "", value: stored });
  const report = await Rs.applyRestore(opened.backup, { confirmCustom: [], actor: "etoile_nord@example.org" });
  assert.equal(report.ok, true);
  assert.equal(await getSetting(RA.ACK_KEY), undefined, "dropped by the restore");
});

test("pure rules: parse, coverage by right and level, and the guard only ever removes", () => {
  assert.deepEqual(RA.parseAck(undefined), RA.EMPTY_ACK);
  assert.deepEqual(RA.parseAck("{"), RA.EMPTY_ACK);
  assert.deepEqual(RA.parseAck({ tools: { "a/b": { right: "a:open", level: 2, version: "1" }, nokey: { right: "a:open", level: 1 }, "a/c": { right: "", level: 1 }, "a/d": { right: "a:open", level: 0 } } }), { tools: { "a/b": { right: "a:open", level: 2, version: "1" } } });
  // Nothing is agreed by default, not even a read; an agreement covers the same right at the same or a lower level only.
  const agreed = RA.withAgreed(RA.EMPTY_ACK, [{ moduleId: "m", version: "1.0.0", name: "t", readOnly: false, right: "m:open" }]);
  assert.equal(RA.isAckPending(RA.EMPTY_ACK, "m", { name: "t", readOnly: true }, "m:open"), true, "a read waits too");
  assert.equal(RA.isAckPending(agreed, "m", { name: "t" }, "m:open"), false);
  assert.equal(RA.isAckPending(agreed, "m", { name: "t", readOnly: true }, "m:open"), false, "a lower level stays agreed");
  assert.equal(RA.isAckPending(agreed, "m", { name: "t" }, "m:other"), true, "its right changed");
  assert.equal(RA.isAckPending(agreed, "m", { name: "t", destructive: true }, "m:open"), true, "its level went up");
  assert.equal(RA.isAckPending(agreed, "m", { name: "u", readOnly: true }, "m:open"), true, "a new tool, even a read");
  assert.equal(RA.isAckPending(agreed, "n", { name: "t" }, "n:open"), true, "another module");
  assert.equal(RA.isAckPending(RA.EMPTY_ACK, "x", { name: "t" }, null), false, "no valid right declared: nothing to agree to");
  assert.deepEqual([{ readOnly: true }, {}, { destructive: true }].map(RA.ackLevelOf), [1, 2, 3]);

  // Property: for every owner, kind of access and tool, a pending tool is never MORE usable than the same tool not pending.
  const owner = (tier, rights = []) => ({ ownerId: "o", active: true, tier, rights: new Set(rights), fingerprint: tier });
  const owners = [owner("owner"), owner("admin"), owner("admin", ["m:open"]), owner("editor", ["m:open"]), owner("editor"), OC.INERT_STATE("o", "paused")];
  const kinds = [{}, { coarse: true }, { coarse: true, fullPowers: true }, { keyPowers: true }, { oauth: true }];
  const tools = [{ readOnly: true, default: true }, { readOnly: false, default: true }, { readOnly: false, default: false, destructive: true }];
  let checked = 0; let removed = 0;
  for (const o of owners) for (const k of kinds) for (const scope of ["read", "write"]) for (const grants of [{}, { "i__t": true }, { "i__t": false }]) for (const base of tools) {
    const tool = { name: "i__t", instanceId: "i", moduleId: "m", requires: { right: "m:open" }, ...base };
    const token = { scope, grants, personal: o, ...k };
    const declared = A.canUse(tool, token);
    const undeclared = A.canUse({ ...tool, requires: undefined }, token);
    const held = A.canUse({ ...tool, rightIsNew: true, ackPending: true }, token);
    const agreed = A.canUse({ ...tool, rightIsNew: true }, token);
    const what = JSON.stringify({ o: o.tier, k, scope, grants, base });
    assert.equal(held, undeclared, `pending = exactly what the tool had with no right ${what}`);
    assert.equal(agreed, k.coarse ? undeclared || declared : declared, `agreed: a legacy access loses nothing, a strict one follows the right ${what}`);
    if (!k.coarse) assert.ok(!held || declared, `a strict access never gains by the guard ${what}`);
    if (declared && !held) removed++;
    checked++;
  }
  assert.ok(checked > 500 && removed > 0);
  // An independent access never reads `right`: unchanged.
  const indep = { scope: "write", grants: {}, fullPowers: true };
  assert.equal(A.canUse({ name: "i__t", readOnly: false, default: false, requires: { right: "m:open" }, rightIsNew: true, ackPending: true }, indep), true);
  // rightFlags: nothing for a right of the baseline, new + pending otherwise, new only once agreed.
  const st = { baseline: RA.withAgreed(RA.EMPTY_ACK, [{ moduleId: "m", version: "1", name: "old", right: "m:open" }]), ack: RA.withAgreed(RA.EMPTY_ACK, [{ moduleId: "m", version: "2", name: "ok", right: "m:open" }]) };
  assert.deepEqual(RA.rightFlags(st, "m", { name: "old" }, "m:open"), {});
  assert.deepEqual(RA.rightFlags(st, "m", { name: "old", destructive: true }, "m:open"), { rightIsNew: true, ackPending: true }, "a higher level than the baseline is new");
  assert.deepEqual(RA.rightFlags(st, "m", { name: "ok" }, "m:open"), { rightIsNew: true });
  assert.deepEqual(RA.rightFlags(st, "m", { name: "fresh", readOnly: true }, "m:open"), { rightIsNew: true, ackPending: true });
});

test("rights declared BEFORE the guard keep their behaviour: the baseline is recorded once (start-up or first module change), never rewritten, and covers nothing when unreadable", async () => {
  // The published catalogue before the modules change: a module that already declares rights.
  await release("1.0.1", RIGHTS);
  const a = await accesses();
  assert.equal(await RS.recordRightBaselineOnce(), true, "first run of the guard on this site");
  assert.equal(await RS.recordRightBaselineOnce(), false, "once only");
  assert.deepEqual(await RS.pendingAcks(), [], "nothing to click for what already existed");
  assert.deepEqual(await names(a.strict), ["notes_read"], "exactly as before the guard (the write box was unticked at creation)");
  assert.deepEqual(await names(a.powers), ["notes_read", "notes_write"]);
  assert.equal(await callable(a.powers, "notes_write"), true);
  // The modules change afterwards: only the new declaration waits.
  await release("1.1.0", [...RIGHTS, { ...WIPE, right: "notes.edit" }]);
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_wipe"]);
  assert.deepEqual(await names(a.powers), ["notes_read", "notes_write"]);
  // A higher level than the baseline is new too.
  await release("1.2.0", [{ ...READ, readOnly: false, right: "open" }, { ...WRITE, right: "notes.edit" }]);
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_read"]);
  // An unreadable baseline covers nothing (fail closed) and is not rewritten.
  await release("1.0.1", RIGHTS);
  await db.prisma.setting.update({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } }, data: { value: "{not json" } });
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_read", "notes_write"]);
  assert.deepEqual(await names(a.powers), []);
  assert.equal(await RS.recordRightBaselineOnce(), false);
  // A module install or update writes it first when start-up could not (here: an install that fails on its address still records it).
  await db.prisma.setting.delete({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } } });
  await installModule("not an address");
  assert.ok(await getSetting(RA.BASELINE_KEY), "recorded before the module change");
  assert.deepEqual(await RS.pendingAcks(), []);
});

test("a legacy access of an administrator WITHOUT the module right loses nothing; a strict one gains nothing", async () => {
  // Before the modules change: the read declares `open` (baseline), the write declares nothing (the admin fallback gives it to the legacy access).
  await release("1.0.1", [{ ...READ, right: "open" }, WRITE]);
  assert.equal(await RS.recordRightBaselineOnce(), true);
  const legacy = await T.createToken("Legacy admin", "write", "camille@example.org");
  await db.prisma.apiToken.update({ where: { id: await T.findTokenId(legacy) }, data: { ownerId: U.admin.id, coarseCeiling: true } });
  const strict = await PA.createPersonalAccess(U.admin.id, { password: PASSWORD, level: "assistant", name: "Strict admin" });
  assert.equal(strict.ok, true);
  const before = { legacy: await names(legacy), strict: await names(strict.code) };
  assert.deepEqual(before, { legacy: ["notes_read", "notes_write"], strict: ["notes_read"] });
  // The modules change: the write and a new irreversible action declare a right the administrator does NOT hold (`default.admin: false`).
  await release("1.1.0", [{ ...READ, right: "open" }, { ...WRITE, right: "notes.secret" }, { ...WIPE, right: "notes.secret" }]);
  assert.deepEqual(await names(legacy), before.legacy, "pending: the fallback it always had (the irreversible action is not ticked)");
  assert.deepEqual(await names(strict.code), ["notes_read"], "the strict access gains nothing");
  await agreeNow();
  assert.deepEqual(await names(legacy), before.legacy, "agreed: still nothing lost");
  assert.equal(await callable(legacy, "notes_write"), true);
  assert.deepEqual(await names(strict.code), ["notes_read"], "agreed: the strict access follows the declared right, which its owner does not hold");
});

test("a restore keeps the site's own baseline and never reads one from a file; a site without one gets an empty one", async () => {
  await release("1.0.1", RIGHTS);
  await RS.recordRightBaselineOnce();
  const own = (await db.prisma.setting.findUnique({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } } })).value;
  const made = await B.createBackup("a-solid-backup-password", { iterations: 1000 });
  const files = Object.fromEntries(readTarGz(made.plain).map((f) => [f.path, f.content]));
  assert.ok(!JSON.parse(files[F.DATA_FILES.settings].toString("utf8")).some((s) => s.key === RA.BASELINE_KEY), "not in the file");
  const opened = Rs.openBackup(made.buffer, "a-solid-backup-password", 1000);
  opened.backup.data.settings.push({ key: RA.BASELINE_KEY, locale: "", value: { tools: { [`${MOD}/notes_wipe`]: { right: `${MOD}:notes.edit`, level: 3, version: "9" } } } });
  assert.equal((await Rs.applyRestore(opened.backup, { confirmCustom: [], actor: "etoile_nord@example.org" })).ok, true);
  assert.equal((await db.prisma.setting.findUnique({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } } })).value, own, "the site's own, not the file's");
  // Another site, which never recorded one: the restored modules are NOT taken as declared before the guard.
  await db.prisma.setting.delete({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } } });
  assert.equal((await Rs.applyRestore(Rs.openBackup(made.buffer, "a-solid-backup-password", 1000).backup, { confirmCustom: [], actor: "etoile_nord@example.org" })).ok, true);
  assert.deepEqual(RA.parseAck(await getSetting(RA.BASELINE_KEY)), RA.EMPTY_ACK);
  assert.equal(await RS.recordRightBaselineOnce(), false);
  assert.deepEqual((await RS.pendingAcks()).map((d) => d.name), ["notes_read", "notes_write"], "they wait for the click on that site");
});
