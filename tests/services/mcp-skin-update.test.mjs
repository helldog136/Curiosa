// Updating an installed skin, asked by an AI (0.61.0, docs/MAINTENANCE-IA.md, docs/SKINS.md §10.6): `maintenance_skin_update` and `maintenance_skins_update_all`
// are requests the owner approves; only skins of the official catalogue, never a major update (no `acceptMajor`), at most 12 skins per request; the update is the
// same function as the admin's button, so a failed check changes nothing. Real throwaway git repositories, no network.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { createSkinsRepo, SKINS_HTTPS, TEST_CORE } from "../helpers/skins.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { setCoreVersionForTests } = await import("@/core/modules/compat");
setCoreVersionForTests(TEST_CORE);
const T = await import("@/core/services/mcp/tokens");
const A = await import("@/core/services/mcp/access");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const M = await import("@/core/maintenance/actions");
const D = await import("@/core/maintenance/deps");
const Q = await import("@/core/maintenance/requests");
const R = await import("@/core/maintenance/level3Registry");
const MS = await import("@/core/maintenance/skins");
const { maintenanceToolProvider } = await import("@/core/maintenance/tools");
const SK = await import("@/core/skins/service");
const REG = await import("@/core/skins/registry");
const C = await import("@/core/skins/customizeStore");
const { chooseSkin } = await import("@/core/skins/appearance");
const { definitionOf } = await import("@/core/skins/appearanceView");
const { setSetting, getSetting } = await import("@/core/settings");
const { McpToolError } = await import("@/core/services/mcp/validate");
const cat = createSkinsRepo();
const SKINS = path.join(db.dir, "skins");

beforeEach(async () => {
  await db.reset();
  D.resetMaintenanceDeps();
  M.resetMaintenanceState();
  delete process.env.SKINS_INDEX_URL;
  fs.rmSync(SKINS, { recursive: true, force: true });
  await cat.clear();
  SK.clearSkinCaches();
  SK.setServiceHooksForTests({});
});
after(() => { db.close(); cat.close(); });

const LIST = async () => maintenanceToolProvider.list();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rpc = (token, method, params) => handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) }) }), LIST);
async function call(token, name, args = {}) {
  const body = await (await rpc(token, "tools/call", { name, arguments: args })).json();
  if (body.error) return { error: body.error.message };
  const text = body.result.content[0].text;
  let value; try { value = JSON.parse(text); } catch { value = text; }
  return body.result.isError ? { error: text } : { value };
}
const listed = async (token) => (await (await rpc(token, "tools/list")).json()).result.tools.map((t) => t.name);
async function maintenanceToken(grant = [], scope = "write") {
  const token = await T.createToken("Maintenance AI", scope, "owner@example.org", { grants: { [A.MAINTENANCE_PROFILE]: true, ...Object.fromEntries(grant.map((g) => [`maintenance_${g}`, true])) } });
  return { token, id: await T.findTokenId(token) };
}
const owner = { email: "owner@example.org", owner: true };
const rows = () => REG.readRows();
const versionOf = async (id) => (await rows()).find((r) => r.id === id)?.version;
const refusedPrepare = async (args, re) => assert.rejects(() => MS.prepareSkinUpdate(args), (e) => e instanceof McpToolError && re.test(e.message), `${JSON.stringify(args)} should match ${re}`);
async function installed(id, opts = {}) {
  await cat.publish(id, { from: "plain-light", ...opts });
  const r = await SK.installFromCatalogue(id);
  assert.equal(r.ok, true, JSON.stringify(r));
}
async function untilDone(requestId, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const r = await Q.getRequest(requestId);
    if (r && (r.status === "done" || r.status === "failed")) return r;
    if (Date.now() > end) return r;
    await sleep(50);
  }
}

test("(a) (b) (c) an ACTIVE skin updated on the owner's approval stays active; the owner's colours and customization are kept; revert goes back to the version before", async () => {
  await cat.publish("customizable", { from: "customizable" });
  assert.equal((await SK.installFromCatalogue("customizable")).ok, true);
  await chooseSkin("customizable");
  // The owner's own retouches (after choosing: choosing sets earlier ones aside) and customization.
  await setSetting("theme.accent", "#123456");
  const def = await definitionOf("customizable");
  assert.equal((await C.saveCustom({ id: def.id, version: def.version, customize: def.customize }, { values: { banner: "forest", corner: 0.8 }, look: null })).ok, true);
  const customBefore = await C.readStored("customizable");
  assert.deepEqual(customBefore.values, { banner: "forest", corner: 0.8 });
  await cat.publish("customizable", { from: "customizable", version: "1.1.0" });

  const { token } = await maintenanceToken(["skin_update"]);
  const r = (await call(token, "maintenance_skin_update", { skin: "customizable" })).value;
  assert.equal(r.status, "pending_approval");
  assert.deepEqual(r.plan, { skin: "customizable", name: "Customizable (test)", from: "1.0.0", to: "1.1.0", level: "minor" });
  assert.equal(await versionOf("customizable"), "1.0.0", "nothing happens before the approval");
  const done = await M.approveRequest(r.requestId, owner);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.match(done.message, /updated from 1\.0\.0 to 1\.1\.0\. If it was in use it still is/);
  assert.equal(await versionOf("customizable"), "1.1.0");
  // (a) still the skin of the site
  assert.equal(await getSetting("skin.active"), "customizable");
  assert.equal(await SK.activeSkinId(), "customizable");
  // (b) the owner's retouches and customization: stored and effective with the new version
  assert.equal(await getSetting("theme.accent"), "#123456");
  assert.deepEqual(await C.readStored("customizable"), customBefore);
  SK.clearSkinCaches();
  const newDef = await definitionOf("customizable");
  assert.equal(newDef.version, "1.1.0");
  const resolved = await C.loadResolved(newDef);
  assert.equal(resolved.resolved.values.banner, "forest");
  assert.equal(resolved.resolved.values.corner, 0.8);
  assert.equal((await call(token, "maintenance_request_status", { requestId: r.requestId })).value.status, "done");
  // (c) back to the version before, still active, still customized
  const back = await SK.revert("customizable", { actor: "owner@example.org" });
  assert.deepEqual([back.ok, back.version], [true, "1.0.0"]);
  assert.equal(await versionOf("customizable"), "1.0.0");
  assert.equal(await SK.activeSkinId(), "customizable");
  assert.deepEqual(await C.readStored("customizable"), customBefore);
  assert.equal(await getSetting("theme.accent"), "#123456");
});

test("(d) a skin from a personal repository, an uploaded file or an additional catalogue is refused, without a request", async () => {
  // personal repository (not listed in the catalogue)
  await cat.publish("mine", { listed: false });
  assert.equal((await SK.install(`${cat.url}#mine-v1.0.0:skins/mine`, { confirmPersonal: true })).ok, true);
  await refusedPrepare({ skin: "mine" }, /cannot be updated by an AI: it does not come from the official catalogue \(personal repository\): only the owner can update it, in Admin > Appearance/);
  // uploaded file
  await installed("dropped");
  await REG.writeRows((await rows()).map((r) => (r.id === "dropped" ? { ...r, upload: { sha256: "a".repeat(64), bytes: 10 } } : r)));
  await cat.publish("dropped", { version: "1.0.1" });
  await refusedPrepare({ skin: "dropped" }, /it was added from a file: only the owner can update it, in Admin > Appearance/);
  // additional catalogue (SKINS_INDEX_URL)
  await cat.publish("elsewhere", { listed: false });
  process.env.SKINS_INDEX_URL = "https://index.example.org/skins.json";
  let version = "1.0.0";
  const fetchImpl = async () => new Response(JSON.stringify({ version: 1, skins: [{ id: "elsewhere", name: "Elsewhere", repo: SKINS_HTTPS, subdir: "skins/elsewhere", ref: `elsewhere-v${version}`, version }] }));
  await SK.listCatalogue({ fresh: true, fetchImpl });
  assert.equal((await SK.installFromCatalogue("elsewhere", { confirmExtra: true })).ok, true);
  version = "1.0.1";
  await cat.publish("elsewhere", { listed: false, version: "1.0.1" });
  await SK.listCatalogue({ fresh: true, fetchImpl });
  await refusedPrepare({ skin: "elsewhere" }, /it does not come from the official catalogue \(additional catalogue\)/);
  // the same through the tool: an error, no request
  const { token } = await maintenanceToken(["skin_update"]);
  assert.match((await call(token, "maintenance_skin_update", { skin: "mine" })).error, /personal repository/);
  assert.deepEqual(await Q.listRequests(), []);
  assert.deepEqual((await rows()).map((r) => [r.id, r.version]), [["dropped", "1.0.0"], ["elsewhere", "1.0.0"], ["mine", "1.0.0"]]);
});

test("(e) (f) (g) unknown, basic, already up to date, MAJOR (with the explanation), newer core needed, pre-release: refused before the owner is asked", async () => {
  await installed("plain-light");
  await refusedPrepare({ skin: "nope" }, /Unknown skin "nope": it is not installed/);
  await refusedPrepare({ skin: "basic" }, /built in/);
  // (e)
  await refusedPrepare({ skin: "plain-light" }, /Skin "plain-light" is already up to date \(version 1\.0\.0\)/);
  // (f)
  await cat.publish("plain-light", { version: "2.0.0" });
  await refusedPrepare({ skin: "plain-light" }, /it is a major update \(the look can change a lot\): only the owner can accept a major update, in Admin > Appearance/);
  // (g)
  await cat.publish("plain-light", { version: "1.1.0", patch: (m) => { m.minCore = "9.0.0"; } });
  await refusedPrepare({ skin: "plain-light" }, /it needs Curiosa 9\.0\.0 or newer: update the core first/);
  // a pre-release: the catalogue gives no stable version number
  await cat.publish("plain-light", { version: "1.1.0-rc.1" });
  await refusedPrepare({ skin: "plain-light" }, /the target is not a stable release/);
  assert.equal(await versionOf("plain-light"), "1.0.0");
});

test("(h) the new version fails a check at execution: nothing changes (kept), the request fails and says so", async () => {
  await installed("plain-light");
  await chooseSkin("plain-light");
  const before = (await rows())[0];
  await cat.publish("plain-light", { version: "1.1.0", from: "faded-grey", patch: (m) => { m.id = "plain-light"; } });
  const { token } = await maintenanceToken(["skin_update"]);
  const r = (await call(token, "maintenance_skin_update", { skin: "plain-light" })).value;
  assert.equal(r.status, "pending_approval");
  const done = await M.approveRequest(r.requestId, owner);
  assert.equal(done.ok, false);
  assert.match(done.message, /Update of skin "plain-light" failed: its text would be too hard to read.*Nothing changed: version 1\.0\.0 stays in place\./);
  assert.deepEqual((await rows())[0], before, "registry unchanged");
  assert.deepEqual(fs.readdirSync(path.join(SKINS, "plain-light")), ["1.0.0"]);
  assert.equal(await SK.activeSkinId(), "plain-light");
  const status = (await call(token, "maintenance_request_status", { requestId: r.requestId })).value;
  assert.equal(status.status, "failed");
  assert.deepEqual(status.result.details.failed.kept, "1.0.0");
});

test("(i) skins_update_all: at most 12 skins, in the background, one failure does not stop the others, each skin is reported, the others are listed with their reason", async () => {
  const ids = Array.from({ length: 13 }, (_, i) => `skin-${String(i + 1).padStart(2, "0")}`);
  for (const id of [...ids, "skin-big"]) await installed(id);
  for (const id of ids) await cat.publish(id, id === "skin-03" ? { version: "1.0.1", from: "faded-grey", patch: (m) => { m.id = id; } } : { version: "1.0.1" });
  await cat.publish("skin-big", { version: "2.0.0" });
  const { token } = await maintenanceToken(["skins_update_all"]);
  const r = (await call(token, "maintenance_skins_update_all")).value;
  assert.equal(r.status, "pending_approval");
  assert.equal(r.plan.skins.length, 12);
  assert.deepEqual(r.plan.skins.map((s) => s.id), ids.slice(0, 12));
  assert.deepEqual(r.plan.skins[0], { id: "skin-01", name: "Plain light", from: "1.0.0", to: "1.0.1", level: "patch" });
  assert.deepEqual(r.plan.skinsLeft.map((l) => l.id), ["skin-big", "skin-13"]);
  assert.match(r.plan.skinsLeft[0].why, /only the owner can accept a major update/);
  assert.match(r.plan.skinsLeft[1].why, /at most 12 skins per request/);
  assert.ok(R.BACKGROUND_LEVEL3.has("skins_update_all") && R.BACKGROUND_LEVEL3.has("skin_update"), "both run in the background");
  D.setMaintenanceDeps({ quickWaitMs: 0 });
  const approved = await M.approveRequest(r.requestId, owner);
  assert.deepEqual([approved.ok, approved.reason], [true, "running"], "the approval answers at once; the work goes on in the background");
  const end = await untilDone(r.requestId);
  assert.equal(end.status, "failed", "one skin failed");
  assert.equal(end.result.details.updated.length, 11);
  assert.deepEqual(end.result.details.failed.map((f) => [f.id, f.kept]), [["skin-03", "1.0.0"]]);
  assert.match(end.result.details.failed[0].reason, /too hard to read/);
  assert.deepEqual(end.result.details.notIncluded.map((l) => l.id), ["skin-big", "skin-13"]);
  assert.match(end.result.message, /updated: skin-01 1\.0\.0 → 1\.0\.1, skin-02 1\.0\.0 → 1\.0\.1, skin-04/);
  assert.equal(end.progress.done, 12);
  assert.equal(end.progress.items.length, 12);
  for (const id of ids.slice(0, 12)) assert.equal(await versionOf(id), id === "skin-03" ? "1.0.0" : "1.0.1", id);
  assert.equal(await versionOf("skin-13"), "1.0.0", "the 13th is left for the next request");
  assert.equal(await versionOf("skin-big"), "1.0.0", "a major update is never applied");
  const status = (await call(token, "maintenance_request_status", { requestId: r.requestId })).value;
  assert.equal(status.status, "failed");
  assert.equal(status.result.details.updated.length, 11);
});

test("(i) skins_update_all with nothing an AI may apply is refused at once, with the reasons", async () => {
  await installed("plain-light");
  const { token } = await maintenanceToken(["skins_update_all"]);
  assert.match((await call(token, "maintenance_skins_update_all")).error, /No skin can be updated by an AI right now \(every installed skin is up to date\)/);
  await cat.publish("plain-light", { version: "2.0.0" });
  assert.match((await call(token, "maintenance_skins_update_all")).error, /No skin can be updated by an AI right now: plain-light \(it is a major update/);
  assert.deepEqual(await Q.listRequests(), []);
});

test("(j) maintenance_updates lists the skins that have an update, whether the AI may ask for it, and why not", async () => {
  D.setMaintenanceDeps({ latestStable: async () => null, modulesReport: async () => ({ checkedAt: Date.now(), checked: 0, outdated: [], unchecked: [] }), savedModulesReport: async () => null, checkTimeoutMs: 5000 });
  await installed("plain-light");
  await installed("duo-light");
  await installed("still");
  await cat.publish("mine", { listed: false });
  assert.equal((await SK.install(`${cat.url}#mine-v1.0.0:skins/mine`, { confirmPersonal: true })).ok, true);
  await cat.publish("plain-light", { version: "1.2.0" });
  await cat.publish("duo-light", { version: "2.0.0" });
  const { token } = await maintenanceToken();
  const u = (await call(token, "maintenance_updates")).value;
  assert.deepEqual(u.skins, [
    { id: "duo-light", name: "Plain light", current: "1.0.0", target: "2.0.0", level: "major", source: "official catalogue", canUpdateByAssistant: false, why: "it is a major update (the look can change a lot): only the owner can accept a major update, in Admin > Appearance" },
    { id: "plain-light", name: "Plain light", current: "1.0.0", target: "1.2.0", level: "minor", source: "official catalogue", canUpdateByAssistant: true },
  ]);
  assert.match(u.skinsNote, /^1 installed skin\(s\) from a personal repository or a file are not checked here/);
  await cat.down({ wipe: true });
  const off = (await call(token, "maintenance_updates")).value;
  assert.deepEqual(off.skins, []);
  assert.match(off.skinsNote, /skin catalogue could not be reached/);
});

test("(k) rights: the same as skin_install (core:modules.install, Full setup profile); an access without the tool does not see it", async () => {
  const K = await import("@/core/services/mcp/coreTools");
  const O = await import("@/core/services/mcp/ownerCeiling");
  const P = await import("@/core/services/mcp/profiles");
  for (const a of ["skin_update", "skins_update_all"]) assert.deepEqual(K.requirementOfAction(a), K.requirementOfAction("skin_install"), a);
  for (const n of ["maintenance_skin_update", "maintenance_skins_update_all"]) {
    assert.ok(P.PROFILE_TOOLS.full.includes(n) && !P.PROFILE_TOOLS.assistant.includes(n) && !P.PROFILE_TOOLS.read.includes(n), `${n}: Full setup only`);
    const admin = { ownerId: "x", active: true, tier: "admin", rights: new Set(), fingerprint: "f" };
    assert.equal(O.ownerCeilingAllows({ name: n }, admin), false, `${n}: an administrator without the install right cannot hold it`);
    assert.equal(O.ownerCeilingAllows({ name: n }, { ...admin, rights: new Set(["core:modules.install"]) }), true);
  }
  const plain = await T.createToken("Drafts", "write", "o");
  assert.ok(!(await listed(plain)).some((n) => /skins?_update/.test(n)));
  const { token } = await maintenanceToken();
  assert.ok(!(await listed(token)).some((n) => /skins?_update/.test(n)), "not in the maintenance profile until granted");
  const ops = (await call(token, "maintenance_available_operations", { module: "core" })).value;
  const op = (n) => ops.modules[0].operations.find((o) => o.tool === n);
  assert.deepEqual([op("maintenance_skin_update").status, op("maintenance_skin_update").kind, op("maintenance_skins_update_all").status], ["not_granted", "request", "not_granted"]);
  const mine = (await call(token, "maintenance_my_access")).value;
  assert.ok(mine.notGranted.some((x) => x.tool === "maintenance_skin_update"));
  const granted = await maintenanceToken(["skin_update", "skins_update_all"]);
  assert.ok((await listed(granted.token)).includes("maintenance_skin_update") && (await listed(granted.token)).includes("maintenance_skins_update_all"));
  const ops2 = (await call(granted.token, "maintenance_available_operations", { module: "core" })).value;
  assert.equal(ops2.modules[0].operations.find((o) => o.tool === "maintenance_skin_update").status, "needs_approval");
  const mine2 = (await call(granted.token, "maintenance_my_access")).value;
  assert.ok(mine2.granted.some((x) => x.tool === "maintenance_skins_update_all"));
  assert.ok(mine2.approvalSetting.alwaysAskedWhateverTheSetting.includes("maintenance_skin_update"), "always asks the owner, like skin_install");
  const readOnly = await T.createToken("Read", "read", "o", { grants: { [A.MAINTENANCE_PROFILE]: true, maintenance_skin_update: true } });
  assert.ok(!(await listed(readOnly)).includes("maintenance_skin_update"), "read-only ceiling");
});

test("(l) an AI can never pass acceptMajor: the input is checked, and even an approved plan never updates a major version", async () => {
  await installed("plain-light");
  await cat.publish("plain-light", { version: "2.0.0" });
  const { token, id } = await maintenanceToken(["skin_update", "skins_update_all"]);
  for (const [tool, args] of [["maintenance_skin_update", { skin: "plain-light", acceptMajor: true }], ["maintenance_skins_update_all", { acceptMajor: true }]]) {
    assert.match((await call(token, tool, args)).error, /unexpected argument "acceptMajor"/, tool);
  }
  assert.throws(() => R.paramsOfTool("skin_update", { skin: "plain-light", acceptMajor: true }), /unexpected argument "acceptMajor"/);
  // Even "act without asking" waits for the owner.
  const S = await import("@/core/maintenance/settings");
  await S.setApprovalMode(id, "direct");
  await cat.publish("plain-light", { version: "1.0.1" });
  const r = (await call(token, "maintenance_skin_update", { skin: "plain-light" })).value;
  assert.equal(r.status, "pending_approval", "always asks the owner");
  // The catalogue jumps to a major version after the request: it is not executed.
  await cat.publish("plain-light", { version: "2.0.0" });
  const done = await M.approveRequest(r.requestId, owner);
  assert.equal(done.ok, false);
  assert.match(done.message, /^Not done: Skin "plain-light" cannot be updated by an AI: it is a major update/);
  // The repository says 1.0.2 but the skin inside is 2.0.0: the update function itself refuses (no acceptMajor), nothing changes.
  await cat.publish("plain-light", { version: "1.0.2", patch: (m) => { m.version = "2.0.0"; } });
  const r2 = (await call(token, "maintenance_skin_update", { skin: "plain-light" })).value;
  const done2 = await M.approveRequest(r2.requestId, owner);
  assert.equal(done2.ok, false);
  assert.match(done2.message, /only the owner can accept a major update, in Admin > Appearance.*version 1\.0\.0 stays in place/);
  assert.equal(await versionOf("plain-light"), "1.0.0");
});

test("the owner reads each request in French and English; the texts of the rights page and the history exist", async () => {
  const { describeRequest } = await import("@/app/admin/(panel)/assistants/requestsShared");
  const { makeTranslator } = await import("@/core/i18n/dictionary");
  for (const [action, plan, fr, en] of [
    ["skin_update", { skin: "aurore", name: "Aurore", from: "1.0.0", to: "1.1.0", level: "minor" }, /^Mettre à jour le skin « Aurore » de la version 1\.0\.0 vers la version 1\.1\.0\.$/, /^Update the “Aurore” skin from version 1\.0\.0 to version 1\.1\.0\.$/],
    ["skins_update_all", { skins: [{ id: "aurore", name: "Aurore", from: "1.0.0", to: "1.0.1" }, { id: "lune", name: "Lune", from: "2.0.0", to: "2.1.0" }] }, /^Mettre à jour 2 skins : Aurore \(1\.0\.0 → 1\.0\.1\), Lune \(2\.0\.0 → 2\.1\.0\)\.$/, /^Update 2 skins: Aurore \(1\.0\.0 → 1\.0\.1\), Lune \(2\.0\.0 → 2\.1\.0\)\.$/],
  ]) {
    assert.match(describeRequest({ id: "req_x", action, plan }, makeTranslator("fr"), (x) => x), fr);
    assert.match(describeRequest({ id: "req_x", action, plan }, makeTranslator("en"), (x) => x), en);
    for (const k of [`aim.risk.${action}`, `aim.action.${action}`, `aim.tool.${action}`]) for (const l of ["fr", "en"]) assert.notEqual(makeTranslator(l)(k), k, `${l} ${k}`);
  }
});
