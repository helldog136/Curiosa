import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

// T-095, the bridge: a module's admin buttons offered to assistants, ONE BY ONE (manifest `assistantActions`). The real MCP server, the real module provider, the
// real admin action runner and the real database; nothing mocked. Names and values are invented.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const T = await import("@/core/services/mcp/tokens");
const RA = await import("@/core/services/mcp/rightAck");
const RS = await import("@/core/modules/mcpRightAck");
const FP = await import("@/core/services/mcp/fullPowers");
const C = await import("@/core/services/mcp/categories");
const L = await import("@/core/services/mcp/toolLabels");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const P = await import("@/core/platform");
const M = await import("@/core/maintenance/actions");
const Q = await import("@/core/maintenance/requests");
const OPS = await import("@/core/maintenance/operations");
const MY = await import("@/core/maintenance/myAccess");
const PA = await import("@/core/personalAi/service");
const Roles = await import("@/core/auth/roles");
const AA = await import("@/core/modules/assistantActions");
const AB = await import("@/core/modules/adminBridge");
const { PERIOD_MARK } = await import("@/core/adminkit/values");
const { columnsOf } = await import("@/core/auth/rights");
const { createInstance } = await import("@/core/instanceService");
const { parseManifest } = await import("@/core/modules/manifest");
const { setSetting } = await import("@/core/settings");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const { runModuleAdminAction } = await import("../../src/app/admin/(panel)/instances/module-actions.ts");
const { describeRequest, requestValues, VALUE_FOLD } = await import("../../src/app/admin/(panel)/assistants/requestsShared.ts");
after(() => db.close());

const MOD = "demo-bridge";
const PASSWORD = "correct horse 12";
let U; let KEY; let INSTANCE_ID;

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
  const inst = await createInstance(db.prisma, { manifest: parsed.manifest, names: { en: "Board" } });
  KEY = inst.key; INSTANCE_ID = inst.id;
  const hash = bcrypt.hashSync(PASSWORD, 4);
  const mk = (name, level) => db.prisma.user.create({ data: { email: `${name}@example.org`, name, passwordHash: hash, ...columnsOf(level) } });
  U = { owner: await mk("etoile_nord", "owner"), admin: await mk("camille", "admin"), editor: await mk("lune_douce", "editor") };
  await Roles.syncSystemAssignments();
});

const manifestFile = () => path.join(db.dir, "modules", MOD, "module.json");
const BASE = JSON.parse(fs.readFileSync(new URL("../fixtures/extras/modules/demo-bridge/module.json", import.meta.url), "utf8"));
const parse = (patch) => parseManifest({ ...BASE, ...patch });
const withAction = (a) => parse({ assistantActions: [{ action: "saveNote", name: "note_save", label: { en: "Save a note", fr: "Enregistrer une note" }, description: "Saves a note.", destructive: false, request: false, right: "notes.edit", ...a }] });

const rpc = (token, method, params = {}) => handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), P.listMcpTools);
const names = async (token) => (await (await rpc(token, "tools/list")).json()).result.tools.map((t) => t.name).filter((n) => n.startsWith(`${KEY}__`)).map((n) => n.slice(KEY.length + 2)).sort();
const call = async (token, tool, args = {}) => (await (await rpc(token, "tools/call", { name: `${KEY}__${tool}`, arguments: args })).json());
const text = (body) => body.result?.content?.map((c) => c.text).join("\n") ?? body.error?.message;
const agreeNow = async () => RS.agreeToPending(RA.pendingFingerprint(await RS.pendingAcks()));
const as = (u) => { globalThis.curiosaTestSession = { user: { id: u.id, sv: u.sessionVersion ?? 0 } }; };
const BRIDGED = ["note_archive", "note_crash", "note_save", "notes_wipe"];
/** A personal key of `user` with every bridged tool ticked (the boxes an owner would tick in the advanced editor). */
async function ticked(user, name = "Helper") {
  const made = await PA.createPersonalAccess(user.id, { password: PASSWORD, profile: "full", name });
  assert.equal(made.ok, true, JSON.stringify(made));
  await db.prisma.apiToken.update({ where: { id: made.id }, data: { grants: JSON.stringify(Object.fromEntries(BRIDGED.map((n) => [`${KEY}__${n}`, true]))) } });
  return made;
}
const notes = async () => (await db.prisma.moduleRecord.findMany({ where: { instanceId: INSTANCE_ID, collection: "notes" }, orderBy: { createdAt: "asc" } })).map((r) => JSON.parse(r.data));

// ── The manifest: nothing is bridged without an opt-in, and what can never be bridged is refused with a clear message ──────────────────────────

test("the fixture opts in four buttons; the login button and every other admin action stay out", () => {
  const ok = parse({});
  assert.ok(ok.ok, ok.error);
  assert.deepEqual(AA.bridgedDecls(ok.manifest).map((d) => d.name).sort(), BRIDGED);
  assert.deepEqual(parse({ assistantActions: undefined }).ok && AA.bridgedDecls(parse({ assistantActions: undefined }).manifest), [], "no key, no tool");
});

test("refused at validation: files, secrets, splits, login and consent flows, a missing destructive or request, a missing language of the label", () => {
  const refused = (patch, why) => { const r = withAction(patch); assert.equal(r.ok, false, JSON.stringify(patch)); assert.match(r.error, why, r.error); };
  for (const kind of ["file", "audio", "image", "gallery", "shares", "secret"]) refused({ fields: [{ name: "x", kind }] }, /never sends files, secrets or splits/);
  refused({ fields: [{ name: "x", kind: "colour" }] }, /unknown kind/);
  refused({ fields: [{ name: "x", kind: "select" }] }, /needs its options/);
  refused({ fields: [{ name: "x" }, { name: "x" }] }, /listed twice/);
  for (const action of ["oauthStart", "loginAgain", "saveApiKey", "renewToken", "connectAccount", "giveConsent", "setPassword", "authorizeApp"]) refused({ action }, /login, a consent, a key or an account connection/);
  refused({ name: "webhook_set" }, /never offered to assistants/);
  refused({ fields: [{ name: "apiKey" }] }, /login, a key or a secret/);
  refused({ destructive: undefined }, /destructive is required/);
  refused({ request: undefined }, /request is required/);
  refused({ label: { en: "Save a note" } }, /English and French/);
  refused({ label: undefined }, /label/);
  refused({ label: { en: "note_save", fr: "Note" } }, /underscore|action name itself/);
  refused({ name: "publish" }, /content engine/);
  refused({ right: "demo-other:notes.edit" }, /right the action declares/);
  refused({ right: "notes.unknown" }, /right the action declares/);
  refused({ request: true, level: "prepare" }, /below the level this action needs \("manage"\)/);
  refused({ destructive: true, level: "publish" }, /below the level/);
  refused({ name: "contacts_list", category: "partners" }, /tools about people/);
  const twice = parse({ assistantActions: [...BASE.assistantActions, { ...BASE.assistantActions[0], name: "note_save_again" }] });
  assert.equal(twice.ok, false); assert.match(twice.error, /"saveNote" is listed twice/);
  const clash = parse({ mcp: [{ name: "note_save", description: "x" }] });
  assert.equal(clash.ok, false); assert.match(clash.error, /already a tool of "mcp"/);
  // Stricter is allowed; a description, a label and both flags are enough.
  assert.ok(withAction({ level: "manage" }).ok);
  assert.ok(withAction({ fields: [{ name: "id", kind: "hidden", required: true }, { name: "n", kind: "number", min: 1, max: 9 }, { name: "when", kind: "datetime" }, { name: "pick", kind: "segmented", options: [{ value: "a" }, { value: "b" }] }] }).ok);
});

test("the input schema is the form's fields; the values are what the form would post", () => {
  const decl = AA.bridgedDecls(parse({}).manifest).find((d) => d.name === "note_save");
  assert.deepEqual(Object.keys(decl.input.properties), ["title", "body", "pinned", "season"]);
  assert.deepEqual(decl.input.required, ["title"]);
  assert.equal(decl.input.properties.pinned.type, "boolean");
  assert.equal(decl.input.properties.title.maxLength, 200);
  assert.equal(decl.input.properties.body.maxLength, AA.BRIDGE_TEXT_MAX);
  assert.deepEqual(AA.bridgeValues(decl.bridge.fields, { title: "Spring", pinned: true, season: "11-01/11-30" }), { title: "Spring", pinned: "on", [`season${PERIOD_MARK}`]: "closed", season: "11-01/11-30" });
  assert.deepEqual(AA.bridgeValues(decl.bridge.fields, { title: "Spring", pinned: false }), { title: "Spring", [`season${PERIOD_MARK}`]: "closed" }, "a box that is off is absent, as in a posted form");
  assert.equal(PERIOD_MARK, "__period", "the copy in assistantActions.ts");
  assert.throws(() => AA.bridgeValues(decl.bridge.fields, { title: "x", body: "y".repeat(AA.BRIDGE_VALUES_MAX) }), /too long together/);
});

// ── Area, level, labels, defaults ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test("area, level and labels as for any module tool; never on by default; owner only", async () => {
  const tools = (await P.listMcpTools()).filter((t) => t.moduleId === MOD);
  assert.deepEqual(tools.map((t) => t.name.slice(KEY.length + 2)).sort(), BRIDGED, "the code really offers them (connectAccount is not opted in)");
  const by = Object.fromEntries(tools.map((t) => [t.name.slice(KEY.length + 2), t]));
  for (const t of tools) {
    assert.equal(t.default, false); assert.equal(t.readOnly, false); assert.equal(t.ownerOnly, true); assert.equal(t.audited, true);
    assert.equal(C.categoryOf(t), "partners", "the module's mcpCategory");
    assert.equal(t.ackPending, true, "waits for the owner's agreement");
  }
  assert.equal(C.levelOf(by.note_save), "prepare");
  assert.equal(C.levelOf(by.note_archive), "manage", "a request that changes nothing public");
  assert.equal(C.levelOf(by.notes_wipe), "manage");
  assert.equal(by.notes_wipe.destructive, true); assert.equal(by.notes_wipe.request, true); assert.equal(by.note_save.request, undefined);
  assert.deepEqual(by.note_save.requires, { right: `${MOD}:notes.edit` });
  assert.deepEqual(by.notes_wipe.requires, { right: `${MOD}:open`, tier: "admin" }, "a plain function: the administrators' button");
  const en = makeTranslator("en"); const fr = makeTranslator("fr");
  assert.equal(L.toolLabel(by.note_save, en, "en", "en"), "Save a note");
  assert.equal(L.toolLabel(by.note_save, fr, "fr", "en"), "Enregistrer une note");
  assert.equal(L.toolLabel(by.notes_wipe, fr, "fr", "en"), "Supprimer toutes les notes");
});

test("a manifest that says something else than the code is not served (the check described would not be the button's)", async () => {
  const m = JSON.parse(fs.readFileSync(manifestFile(), "utf8"));
  m.assistantActions = m.assistantActions.map((a) => (a.name === "notes_wipe" ? { ...a, right: "notes.edit" } : a.name === "note_save" ? { ...a, right: undefined } : a));
  m.version = "1.0.1";
  fs.writeFileSync(manifestFile(), JSON.stringify(m));
  await db.prisma.module.update({ where: { id: MOD }, data: { version: "1.0.1" } });
  const served = (await P.listMcpTools()).filter((t) => t.moduleId === MOD).map((t) => t.name.slice(KEY.length + 2)).sort();
  assert.deepEqual(served, ["note_archive", "note_crash"]);
});

// ── Who gets it: the guard, the owner, the right ───────────────────────────────────────────────────────────────────────────────────────────

test("pending until the owner agrees (strict, full powers and legacy accesses alike); an access without an owner never gets it", async () => {
  const strict = await ticked(U.owner, "Strict");
  const powers = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level: "assistant", name: "Powers" });
  await FP.setPersonalKeyFullPowers(powers.id);
  const legacy = await T.createToken("Legacy", "write", "etoile_nord@example.org");
  const legacyId = await T.findTokenId(legacy);
  await db.prisma.apiToken.update({ where: { id: legacyId }, data: { ownerId: U.owner.id, coarseCeiling: true, grants: JSON.stringify(Object.fromEntries(BRIDGED.map((n) => [`${KEY}__${n}`, true]))) } });
  const independent = await T.createToken("Independent", "write", "etoile_nord@example.org");
  await db.prisma.apiToken.update({ where: { id: await T.findTokenId(independent) }, data: { grants: JSON.stringify(Object.fromEntries(BRIDGED.map((n) => [`${KEY}__${n}`, true]))) } });
  await FP.setFullPowers(await T.findTokenId(independent), true);

  for (const code of [strict.code, powers.code, legacy, independent]) assert.deepEqual(await names(code), [], "nothing before the agreement");
  assert.match(text(await call(strict.code, "note_save", { title: "x" })), /Unknown tool/);
  assert.deepEqual((await RS.pendingAcks()).filter((d) => d.moduleId === MOD).map((d) => d.name).sort(), BRIDGED, "the agreement card lists them");
  const ops = (await OPS.availableOperations({ name: "Strict", tokenId: strict.id }, { module: MOD })).modules[0];
  assert.deepEqual([...new Set(ops.operations.map((o) => o.why))], ["awaiting_owner_ack"]);
  // The baseline written now (start-up of a site) never records them: they keep waiting.
  await RS.recordRightBaselineOnce();
  assert.deepEqual(await names(strict.code), []);

  await agreeNow();
  assert.deepEqual(await names(strict.code), BRIDGED);
  assert.deepEqual(await names(powers.code), BRIDGED, "full powers of a personal key: once agreed");
  assert.deepEqual(await names(legacy), BRIDGED);
  assert.deepEqual(await names(independent), [], "no owner: no admin button, whatever is ticked");
  const indep = await MY.myAccess({ name: "Independent", tokenId: await T.findTokenId(independent) });
  assert.ok(indep.notGranted.some((n) => n.tool === `${KEY}__note_save` && n.why === "personal_access_only"), JSON.stringify(indep.notGranted.slice(0, 3)));
  // A fresh personal access with the defaults: nothing is on by default.
  const fresh = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, profile: "full", name: "Fresh" });
  assert.deepEqual(await names(fresh.code), []);
});

test("right enforcement: the owner's rights, the same check as the button, at the list and again at the call", async () => {
  await agreeNow();
  // An administrator without the module's right (notes.edit is not given to administrators by default): only the administrators' button is listed.
  const adm = await ticked(U.admin, "Admin helper");
  assert.deepEqual(await names(adm.code), ["notes_wipe"]);
  assert.match(text(await call(adm.code, "note_save", { title: "x" })), /Unknown tool/);
  // The call itself checks the button again for the owner (`decideAdminAction`), whatever the list said: denied, journal line, nothing written.
  await assert.rejects(AB.runBridged(KEY, "note_save", { title: "x" }, { name: "Admin helper", ownerId: U.admin.id }), /may not do this action now/);
  assert.deepEqual(await notes(), []);
  const denied = await db.prisma.auditLog.findFirst({ where: { action: "access.denied", actor: "mcp:Admin helper" } });
  assert.equal(denied?.target, `${MOD}:notes.edit`);
  assert.equal(denied?.actorKind, "assistant");
  // No owner at all: refused before anything.
  await assert.rejects(AB.runBridged(KEY, "note_save", { title: "x" }, { name: "x", ownerId: null }), /belongs to nobody/);
});

// ── The same effect as the button ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test("same effect, same journal: the button and the tool write the same note; the journal line is the button's, with the access as actor", async () => {
  await agreeNow();
  const helper = await ticked(U.owner);
  as(U.owner);
  const form = new FormData();
  for (const [k, v] of Object.entries({ title: "Spring sale", body: "Ten percent off", pinned: "on", season: "11-01/11-30", [`season${PERIOD_MARK}`]: "closed" })) form.append(k, v);
  const human = await runModuleAdminAction(INSTANCE_ID, "saveNote", {}, form);
  assert.match(human.ok, /^Note "Spring sale" saved/);
  const body = await call(helper.code, "note_save", { title: "Spring sale", body: "Ten percent off", pinned: true, season: "11-01/11-30" });
  assert.equal(body.result.isError, undefined, text(body));
  const answer = JSON.parse(text(body));
  assert.equal(answer.status, "done"); assert.match(answer.message, /^Note "Spring sale" saved/);
  const [a, b] = await notes();
  assert.deepEqual(a, b, "the very same data, rights read in the module included (ctx.can)");
  assert.equal(a.by, "editor");
  const lines = await db.prisma.auditLog.findMany({ where: { action: `module.${KEY}.saveNote` }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(lines.map((l) => [l.actor, l.actorKind, l.module, l.instance]), [["etoile_nord@example.org", "person", MOD, KEY], ["mcp:Helper", "assistant", MOD, KEY]]);
  assert.equal(await db.prisma.auditLog.count({ where: { action: `mcp.${KEY}__note_save` } }), 0, "no second, generic line");
});

test("input checks and errors: the schema of the form, then the core's and the module's own messages, never a stack trace", async () => {
  await agreeNow();
  const helper = await ticked(U.owner);
  const err = async (args, why, tool = "note_save") => { const b = await call(helper.code, tool, args); assert.equal(b.result?.isError, true, JSON.stringify(b)); assert.match(text(b), why); return text(b); };
  await err({}, /missing required argument "title"/);
  await err({ title: "x", colour: "red" }, /unexpected argument "colour"/);
  await err({ title: "x", pinned: "yes" }, /must be a boolean/);
  await err({ title: "x".repeat(201) }, /at most 200 characters/);
  // The module's error, under its field; then the core's period check, as for the form.
  await err({ title: "x".repeat(81) }, /^title: At most 80 characters\.$/);
  await err({ title: "x", season: "2026-12-01/" }, /^season: /);
  const crash = await err({}, /The action failed\. Nothing was saved/, "note_crash");
  assert.doesNotMatch(crash, /internal detail|srv|Error/);
  assert.deepEqual(await notes(), []);
});

// ── Requests: the owner approves each call ─────────────────────────────────────────────────────────────────────────────────────────────────

test("a request waits for the owner: nothing happens until the approval, then the button runs once, with the owner's rights checked again", async () => {
  await agreeNow();
  const helper = await ticked(U.owner);
  as(U.owner);
  const form = new FormData(); form.append("title", "Spring sale");
  await runModuleAdminAction(INSTANCE_ID, "saveNote", {}, form);
  const body = await call(helper.code, "note_archive", { title: "Spring sale" });
  const asked = JSON.parse(text(body));
  assert.equal(asked.status, "pending_approval", text(body));
  assert.equal((await notes())[0].archived, undefined, "nothing done yet");
  const req = await Q.getRequest(asked.requestId, Date.now());
  assert.equal(req.action, "module_admin_action");
  assert.equal(req.ownerId, U.owner.id);
  assert.equal(describeRequest(req, makeTranslator("en"), () => "Demo board"), 'Run "Archive a note" of the module "Demo board".');
  assert.equal(describeRequest(req, makeTranslator("fr"), () => "Démo tableau"), 'Exécuter « Archive a note » du module « Démo tableau ».');
  assert.deepEqual(requestValues(req), [{ name: "title", value: "Spring sale" }], "the values the owner approves, under the sentence");
  const done = await M.approveRequest(asked.requestId, { email: "etoile_nord@example.org", owner: true, userId: U.owner.id });
  assert.equal(done.ok, true, done.message);
  assert.match(done.message, /archived/);
  assert.equal((await notes())[0].archived, true);
  const line = await db.prisma.auditLog.findFirst({ where: { action: `module.${KEY}.archiveNote` } });
  assert.equal(line.actor, "mcp:Helper");
  assert.ok(await db.prisma.auditLog.findFirst({ where: { action: "mcp.maintenance.request" } }), "the request is in the journal");
});

test("an approval after the owner lost the right never runs; a destructive request is reserved to administrators like its button", async () => {
  await agreeNow();
  const adm = await ticked(U.admin, "Admin helper");
  // The administrators' button: listed and asked.
  const asked = JSON.parse(text(await call(adm.code, "notes_wipe", {})));
  assert.equal(asked.status, "pending_approval");
  // The administrator becomes an editor before the approval: the owner of the request may no longer press the button.
  await db.prisma.user.update({ where: { id: U.admin.id }, data: columnsOf("editor") });
  await Roles.syncSystemAssignments();
  const refused = await M.approveRequest(asked.requestId, { email: "etoile_nord@example.org", owner: true, userId: U.owner.id });
  assert.equal(refused.ok, false);
  assert.match(refused.message, /above what its owner may do now/);
});

test("the advanced editor, maintenance_my_access and available_operations list the bridged tools by themselves", async () => {
  await agreeNow();
  const helper = await ticked(U.owner);
  const catalogue = (await P.listMcpToolCatalogue()).filter((t) => t.moduleId === MOD).map((t) => t.name.slice(KEY.length + 2)).sort();
  assert.deepEqual(catalogue, BRIDGED, "the catalogue the rights screens read");
  const ops = (await OPS.availableOperations({ name: "Helper", tokenId: helper.id }, { module: MOD })).modules[0];
  const by = Object.fromEntries(ops.operations.map((o) => [o.tool.slice(KEY.length + 2), o]));
  assert.equal(by.note_save.status, "allowed"); assert.equal(by.note_save.kind, "write");
  assert.equal(by.note_archive.status, "needs_approval"); assert.equal(by.note_archive.kind, "request");
  assert.equal(by.notes_wipe.kind, "delete");
  const mine = await MY.myAccess({ name: "Helper", tokenId: helper.id });
  assert.ok(BRIDGED.every((n) => mine.granted.some((g) => g.tool === `${KEY}__${n}`)), JSON.stringify(mine.granted.map((g) => g.tool)));
});

test("an instance taken off the assistants takes its admin buttons with it", async () => {
  await agreeNow();
  const helper = await ticked(U.owner);
  await setSetting(`instance.${INSTANCE_ID}.__mcp`, false);
  assert.deepEqual(await names(helper.code), []);
});

test("before install: the module sheet and the catalogue count the bridged buttons, each waiting for the owner's agreement", async () => {
  const { reachTools } = await import("@/core/modules/mcpReach");
  const { declaredTools } = await import("@/core/maintenance/moduleTools");
  const m = parse({}).manifest;
  const reach = reachTools(m, { baseline: RA.EMPTY_ACK, ack: RA.EMPTY_ACK });
  assert.deepEqual(reach.map((r) => r.name).sort(), BRIDGED);
  assert.ok(reach.every((r) => r.waits && r.now.ownerOnly === true && r.now.default === false && r.area === "partners"));
  assert.deepEqual(reach.find((r) => r.name === "note_archive").level, "manage");
  const listed = declaredTools(m, { locale: "en", main: "en", access: { scope: "write", grants: {} } });
  assert.deepEqual(listed.map((d) => [d.name, d.kind, d.grantedByDefault, d.forYourAccess]).sort(), [["note_archive", "write", false, "awaiting_owner_ack"], ["note_crash", "write", false, "awaiting_owner_ack"], ["note_save", "write", false, "awaiting_owner_ack"], ["notes_wipe", "destructive", false, "awaiting_owner_ack"]]);
});

test("C-467-1: the owner reads every value of a request IN FULL; a long text folds under « See all », nothing is cut", async () => {
  await agreeNow();
  const helper = await ticked(U.owner);
  as(U.owner);
  const form = new FormData(); form.append("title", "Spring sale");
  await runModuleAdminAction(INSTANCE_ID, "saveNote", {}, form);
  // A title of 15 000 characters (the archive field takes up to 2 000 by its schema: the save form's text area is the long one, so the plan is built by hand).
  const long = "x".repeat(15_000);
  const plan = { module: MOD, admin: { instance: KEY, tool: "note_archive", action: "archiveNote", label: "Archive a note", values: { title: long, [`season${PERIOD_MARK}`]: "closed" }, destructive: false } };
  const shown = requestValues({ action: "module_admin_action", plan });
  assert.deepEqual(shown, [{ name: "title", value: long }], "every character, the form's marks left out");
  assert.ok(long.length > VALUE_FOLD);
  assert.deepEqual(requestValues({ action: "navigation_set", plan: {} }), []);
  // The card renders the whole value (folded, never sliced) and the words of the fold exist in both languages.
  const card = fs.readFileSync("src/app/admin/(panel)/assistants/RequestsTab.tsx", "utf8");
  assert.match(card, /<span data-testid="ai-request-value-full">\{v\.value\}<\/span>/);
  assert.match(card, /requestValues\(r\)/);
  for (const lang of ["en", "fr"]) for (const k of ["aim.req.values", "aim.req.value.more", "aim.req.value.less", "aim.req.value.empty"]) assert.notEqual(makeTranslator(lang)(k, { n: 3 }), k, `${lang} ${k}`);
  assert.equal(makeTranslator("fr")("aim.req.value.more", { n: 15000 }), "Voir tout (15000 caractères)");
  // A real request keeps its values unshortened too.
  const asked = JSON.parse(text(await call(helper.code, "note_archive", { title: "y".repeat(1_500) })));
  assert.equal(requestValues(await Q.getRequest(asked.requestId, Date.now()))[0].value.length, 1_500);
});
