import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

// T-095, the deletions a person can make in the admin, offered to an assistant: `<instance>__delete_entry` (content engine) and `overlay_skin_rules_delete` (core).
// For each: the classification (destructive, manage, its area, off by default, excluded from every profile, a label in EN and FR), the right of the admin action
// (denied without it, allowed with it), the approval (a request by default, a strict personal access always asks), the journal line, the SAME effect as the admin's
// button (both called on twin data and compared), the refusals, and the guard: a new tool is pending (no area opens it) until the owner agrees. The real MCP server,
// the real providers, the real database; nothing mocked. Invented names only.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const T = await import("@/core/services/mcp/tokens");
const A = await import("@/core/services/mcp/access");
const CAT = await import("@/core/services/mcp/categories");
const K = await import("@/core/services/mcp/coreTools");
const PR = await import("@/core/services/mcp/profiles");
const RA = await import("@/core/services/mcp/rightAck");
const RS = await import("@/core/modules/mcpRightAck");
const R = await import("@/core/maintenance/level3Registry");
const AP = await import("@/core/maintenance/approval");
const MS = await import("@/core/maintenance/settings");
const M = await import("@/core/maintenance/actions");
const Roles = await import("@/core/auth/roles");
const { columnsOf } = await import("@/core/auth/rights");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const P = await import("@/core/platform");
const { createInstance } = await import("@/core/instanceService");
const { createEntry } = await import("@/core/content/service");
const { setSetting } = await import("@/core/settings");
const { saveMenu } = await import("@/core/menuStore");
const { createRedirectRecord } = await import("@/core/redirects");
const OS = await import("@/core/overlays/store");
const L = await import("@/core/overlays/look");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const { FIXTURE_MODULES } = await import("../helpers/fixtureModules.mjs");
const EntryActions = await import("@/app/admin/(panel)/entries/actions");
const SkinActions = await import("@/app/admin/(panel)/overlay-pages/[id]/skin/actions");
after(() => db.close());

const blog = FIXTURE_MODULES.find((b) => b.manifest.id === "blog").manifest;
const DELETE = "news__delete_entry";
const RULE = "overlay_skin_rules_delete";
let news; let U;

beforeEach(async () => {
  await db.reset();
  M.resetMaintenanceState();
  globalThis.curiosaTestSession = null;
  await setSetting("i18n.default", "en");
  await setSetting("i18n.enabled", ["en", "fr"]);
  await setSetting("setup.completed", true);
  await db.fixture("blog");
  news = await createInstance(db.prisma, { manifest: blog, nickname: "News", names: { en: "News" } });
  const mk = (name, level) => db.prisma.user.create({ data: { email: `${name}@example.org`, name, passwordHash: "x", ...columnsOf(level) } });
  U = { owner: await mk("etoile_nord", "owner"), admin: await mk("lune_douce", "admin"), drafter: await mk("camille", "editor") };
  await Roles.syncSystemAssignments();
  // A person who may write drafts and have a personal assistant, but not publish: the admin lets them delete a draft, never a published entry.
  const role = await Roles.createRole(U.owner.id, { name: "Drafts", description: "", rights: ["core:ai.personal", "core:entries.edit"] });
  assert.equal(role.ok, true, JSON.stringify(role));
  assert.equal((await Roles.setUserRoles(U.owner.id, U.drafter.id, [role.id])).ok, true);
});

const as = (u) => { globalThis.curiosaTestSession = u ? { user: { id: u.id, sv: u.sessionVersion ?? 0 } } : null; };
const rpc = (token, method, params = {}) => handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), P.listMcpTools);
const listed = async (token) => (await (await rpc(token, "tools/list")).json()).result.tools.map((t) => t.name);
async function call(token, name, args = {}) {
  const body = await (await rpc(token, "tools/call", { name, arguments: args })).json();
  if (body.error) return { error: body.error.message };
  const text = body.result.content[0].text;
  let value; try { value = JSON.parse(text); } catch { value = text; }
  return body.result.isError ? { error: text } : { value };
}
const approver = { email: "etoile_nord@example.org", owner: true };
const draft = (title = "Hello", extra = {}) => createEntry(db.prisma, { instanceId: news.id, locale: "en", title, summary: "Short", body: "Text", status: "draft", ...extra });
const exists = async (id) => !!(await db.prisma.entry.findUnique({ where: { id } }));
const lines = (action) => db.prisma.auditLog.findMany({ where: { action }, orderBy: { createdAt: "asc" } });
/** Runs an admin action that ends with a redirect (the test stub throws it). */
const adminRun = async (fn) => { try { await fn(); } catch (e) { if (!/NEXT_REDIRECT/.test(String(e?.message ?? e))) throw e; } };
/** An independent access (no owner) that holds exactly these tools. */
const independent = (tools, name = "Helper") => T.createToken(name, "write", "etoile_nord@example.org", { grants: Object.fromEntries(tools.map((t) => [t, true])) });
/** A personal (strict) access of this person that holds exactly these tools. */
const personal = (u, tools, name = "Mine") => T.createToken(name, "write", u.email, { ownerId: u.id, grants: Object.fromEntries(tools.map((t) => [t, true])) });
async function overlayPage(rules = [{ value: "g1", label: "Etoile", skin: "aurore" }, { value: "g2", label: "Lune", skin: "aurore" }], name = "Main") {
  return (await OS.createPage({ name, width: 1920, height: 1080, look: L.parseLook({ skin: null, byContext: { enabled: true, instance: "k", context: "game", rules } }) })).page;
}

// ── Classification ──────────────────────────────────────────────────────────────────────────────────────────────────

test("classification: destructive, level manage, its area, off by default, in no profile, a request, a label and a sentence in EN and FR", async () => {
  await overlayPage();
  const cat = await P.listMcpToolCatalogue();
  const del = cat.find((t) => t.name === DELETE);
  const rule = cat.find((t) => t.name === RULE);
  for (const t of [del, rule]) {
    assert.ok(t, "served");
    assert.equal(t.destructive, true, t.name);
    assert.equal(t.default, false, t.name);
    assert.equal(t.request, true, t.name);
    assert.equal(t.readOnly, false, t.name);
    assert.equal(CAT.levelOf(t), "manage", t.name);
    assert.equal(PR.placementOf(t), "excluded", `${t.name}: in no starting profile`);
    assert.equal(A.dangerousUnderFullPowers(t), true, `${t.name}: its own journal line under full powers`);
    assert.equal(A.neverUnderFullPowers(t), false, `${t.name}: full powers keep the rule of every destructive tool (a request, approval by default)`);
    assert.equal(CAT.isPeopleTool(t), false, `${t.name}: no data about people`);
  }
  assert.equal(CAT.categoryOf(del), "content", "an entry of a content module: the module's area");
  assert.equal(CAT.categoryOf(rule), "appearance", "the area of its sibling overlay skin tools");
  assert.equal(CAT.categoryOf(cat.find((t) => t.name === "overlay_skin_rules_update")), "appearance");
  assert.deepEqual(del.requires, { right: "core:entries.edit" }, "the admin's delete button needs the editor tier: the right to write content");
  assert.deepEqual(K.CORE_TOOL_ROWS.find((r) => r.name === RULE).requires, { tier: "admin" }, "the overlay pages need the admin tier (OVERLAY_NEED)");
  assert.deepEqual(K.requirementOfAction("entry_delete"), { right: "core:entries.edit" });
  assert.deepEqual(K.requirementOfAction("overlay_rule_delete"), { tier: "admin" });
  // The approval lists: destructive, like uninstalling and removing a skin; not on ALWAYS_HUMAN (the owner's approval setting applies, "ask first" by default).
  for (const a of ["entry_delete", "overlay_rule_delete"]) {
    assert.equal(R.DESTRUCTIVE_LEVEL3.has(a), true, a);
    assert.equal(M.ALWAYS_HUMAN.includes(a), false, a);
    assert.equal(AP.alwaysAsksFirst(a, true), true, `${a}: a strict personal access always asks`);
    assert.equal(AP.PERSONAL_DIRECT_ALLOWED.has(a), false);
  }
  assert.ok(AP.alwaysAskedTools(true).includes(RULE), "told to a strict personal assistant by its real tool name");
  assert.ok(!AP.alwaysAskedTools(true).some((n) => /overlay_rule_delete/.test(n)));
  // Words: a short label (≤ 40, no colon, no underscore) and the sentence of the rights page, in both languages, same variables.
  for (const lang of ["en", "fr"]) {
    const t = makeTranslator(lang);
    for (const key of ["aim.label.entries.delete_entry", "aim.label.overlay_skin_rules_delete", "aim.tool.delete_entry", "aim.tool.overlay_skin_rules_delete", "aim.action.entry_delete", "aim.action.overlay_rule_delete", "aim.req.entry_delete", "aim.req.entry_delete_published", "aim.req.overlay_rule_delete", "aim.risk.entry_delete", "aim.risk.overlay_rule_delete"]) assert.notEqual(t(key), key, `${lang} ${key}`);
    assert.match(t("aim.tool.delete_entry", { name: "News" }), /News/);
  }
  // What is lost is said in the description the assistant reads.
  assert.match(del.description, /PERMANENTLY delete/);
  assert.match(del.description, /Only a backup can bring it back/);
  assert.match(rule.description, /PERMANENTLY remove ONE skin rule/);
  assert.doesNotMatch(cat.find((t) => t.name === "overlay_skin_rules_update").description, /No tool deletes a rule/, "no longer true");
});

// ── Entries ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test("entry: a request by default; the owner approves; the same function as the admin deletes it and writes the same journal line", async () => {
  const token = await independent([DELETE, "maintenance_request_status"]);
  const e = await draft();
  const asked = await call(token, DELETE, { id: e.id });
  assert.equal(asked.value?.status, "pending_approval", JSON.stringify(asked));
  assert.equal(await exists(e.id), true, "nothing deleted before the owner says so");
  assert.match((await lines("mcp.maintenance.request"))[0].target, new RegExp(`entry_delete \\[news/${e.id}\\]`));
  const r = await M.approveRequest(asked.value.requestId, approver);
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /deleted from "news".*Only a backup can bring it back/);
  assert.equal(await exists(e.id), false);
  assert.equal(await db.prisma.entryTranslation.count({ where: { entryId: e.id } }), 0);
  const [line] = await lines("entry.delete");
  assert.deepEqual([line.actor, line.target, line.actorKind], ["mcp:Helper", e.id, "assistant"]);
  assert.match((await lines("mcp.maintenance.entry_delete"))[0].target, /^ok \(approved\) \[news\//);
});

test("entry: the same effect as the admin's delete button (twin entries, one deleted by each, compared)", async () => {
  const token = await independent([DELETE]);
  const id = await T.findTokenId(token);
  await MS.setApprovalMode(id, "direct");
  const twin = async (title) => draft(title, { url: "https://example.org/a", code: "A1", tags: ["one"] });
  const a = await twin("Twin one"), b = await twin("Twin two");
  const keep = await draft("Kept");
  await createRedirectRecord({ path: "elsewhere", targetUrl: "https://example.org/z" });
  const snapshot = async () => ({ entries: await db.prisma.entry.count(), translations: await db.prisma.entryTranslation.count(), redirects: await db.prisma.redirect.count() });
  const before = await snapshot();
  as(U.owner);
  await adminRun(() => EntryActions.deleteEntry(a.id));
  const afterAdmin = await snapshot();
  const done = await call(token, DELETE, { id: b.id });
  assert.equal(done.value?.status, "done", JSON.stringify(done));
  const afterTool = await snapshot();
  assert.deepEqual([await exists(a.id), await exists(b.id), await exists(keep.id)], [false, false, true]);
  const diff = (x, y) => Object.fromEntries(Object.keys(x).map((k) => [k, y[k] - x[k]]));
  assert.deepEqual(diff(before, afterAdmin), diff(afterAdmin, afterTool), "each one removed exactly the same rows");
  const [byAdmin, byTool] = await lines("entry.delete");
  assert.deepEqual([byAdmin.action, byAdmin.target, byAdmin.actor], ["entry.delete", a.id, "etoile_nord@example.org"]);
  assert.deepEqual([byTool.action, byTool.target, byTool.actor], ["entry.delete", b.id, "mcp:Helper"], "the same line; only the actor differs");
  // The admin's code path IS the shared function: one implementation, no second one in the tool.
  const actions = fs.readFileSync("src/app/admin/(panel)/entries/actions.ts", "utf8");
  assert.match(actions, /deleteEntryRecord\(entryId, \{ actor: user\.email, mayPublish: can\(user, "core:entries\.publish"\) \}\)/);
  assert.doesNotMatch(actions, /prisma\.entry\.delete\(/);
  assert.doesNotMatch(fs.readFileSync("src/core/maintenance/deletions.ts", "utf8"), /prisma\.entry\.delete/);
});

test("entry: the right of the admin action: a draft needs the right to write content; a published entry also needs the right to publish", async () => {
  const mine = await personal(U.drafter, [DELETE], "Drafts");
  const d = await draft("A draft");
  const pub = await draft("Live", { status: "published" });
  assert.ok((await listed(mine)).includes(DELETE), "the person may write content: the tool is theirs to have");
  // Published: refused before any request, as the admin refuses that person.
  const refused = await call(mine, DELETE, { id: pub.id });
  assert.match(refused.error ?? "", /needs the right to publish/);
  assert.equal((await lines("mcp.maintenance.request")).length, 0, "no request was made");
  assert.equal(await exists(pub.id), true);
  as(U.drafter);
  await adminRun(() => EntryActions.deleteEntry(pub.id));
  assert.equal(await exists(pub.id), true, "the admin refuses that person too");
  // A draft: asked (a strict personal access always asks), approved by its owner, deleted.
  const asked = await call(mine, DELETE, { id: d.id });
  assert.equal(asked.value?.status, "pending_approval", JSON.stringify(asked));
  const r = await M.approveRequest(asked.value.requestId, { email: U.drafter.email, owner: false, userId: U.drafter.id });
  assert.equal(r.ok, true, r.message);
  assert.equal(await exists(d.id), false);

  // Without the right to write content: the tool is not even shown, and a call by name is "Unknown tool".
  const role = await db.prisma.role.findFirst({ where: { name: "Drafts" } });
  await db.prisma.role.update({ where: { id: role.id }, data: { rights: JSON.stringify(["core:ai.personal"]) } });
  const other = await draft("Another");
  assert.ok(!(await listed(mine)).includes(DELETE));
  assert.match((await call(mine, DELETE, { id: other.id })).error ?? "", /Unknown tool/);
  assert.equal(await exists(other.id), true);

  // With the right to publish (an editor owns the access): a published entry is asked for, then deleted when its owner approves.
  const ed = await db.prisma.user.create({ data: { email: "editor@example.org", name: "lune_ed", passwordHash: "x", ...columnsOf("editor") } });
  await Roles.syncSystemAssignments();
  const editorRole = await db.prisma.role.findUnique({ where: { key: "editor" } });
  await Roles.setUserRoles(U.owner.id, ed.id, [editorRole.id, role.id]);
  await db.prisma.role.update({ where: { id: role.id }, data: { rights: JSON.stringify(["core:ai.personal", "core:entries.edit"]) } });
  const edAccess = await personal(ed, [DELETE], "Editor's");
  const asked2 = await call(edAccess, DELETE, { id: pub.id });
  assert.equal(asked2.value?.status, "pending_approval", JSON.stringify(asked2));
  // Demoted before the approval: it never runs.
  await Roles.setUserRoles(U.owner.id, ed.id, [role.id]);
  const late = await M.approveRequest(asked2.value.requestId, { email: ed.email, owner: false, userId: ed.id });
  assert.equal(late.ok, false);
  assert.match(late.message, /Not done: this entry is published/);
  assert.equal(await exists(pub.id), true);
});

test("entry: refusals with a clear message, nothing deleted: unknown, another instance's, in the menu, followed by a short link, changed after the request", async () => {
  const token = await independent([DELETE]);
  assert.match((await call(token, DELETE, { id: "nope" })).error ?? "", /entry not found/);
  const diary = await createInstance(db.prisma, { manifest: blog, nickname: "Diary", names: { en: "Diary" } });
  const foreign = await createEntry(db.prisma, { instanceId: diary.id, locale: "en", title: "Elsewhere", status: "draft" });
  assert.match((await call(token, DELETE, { id: foreign.id })).error ?? "", /entry not found/, "an entry of another instance is not found");
  // Referenced: the admin's button would leave these pointing at nothing; the request refuses and names them.
  const inMenu = await draft("In the menu", { status: "published" });
  await saveMenu([{ kind: "entry", ref: inMenu.id }]);
  const menuRefusal = (await call(token, DELETE, { id: inMenu.id })).error ?? "";
  assert.match(menuRefusal, /Not deleted: the site menu opens it \(change the menu with navigation_set first\)\. Nothing was changed\./);
  const followed = await draft("Followed");
  const link = await createRedirectRecord({ path: "promo", targetUrl: "https://example.org/p" });
  await db.prisma.redirect.update({ where: { id: link.redirect.id }, data: { entryId: followed.id } });
  assert.match((await call(token, DELETE, { id: followed.id })).error ?? "", /the short link \/promo follows it/);
  for (const id of [foreign.id, inMenu.id, followed.id]) assert.equal(await exists(id), true);
  assert.equal((await lines("mcp.maintenance.request")).length, 0, "no request was made for a refusal");
  // Changed after the request: the approval does nothing.
  const e = await draft("Before");
  const asked = await call(token, DELETE, { id: e.id });
  await db.prisma.entryTranslation.updateMany({ where: { entryId: e.id }, data: { title: "After" } });
  const r = await M.approveRequest(asked.value.requestId, approver);
  assert.equal(r.ok, false);
  assert.match(r.message, /^Not done: the entry changed since the request/);
  assert.equal(await exists(e.id), true);
  // Put in the menu after the request: refused at approval too.
  const e2 = await draft("Later");
  const asked2 = await call(token, DELETE, { id: e2.id });
  await saveMenu([{ kind: "entry", ref: e2.id }]);
  const r2 = await M.approveRequest(asked2.value.requestId, approver);
  assert.match(r2.message, /^Not done: Not deleted: the site menu opens it/);
  assert.equal(await exists(e2.id), true);
});

// ── Overlay skin rules ──────────────────────────────────────────────────────────────────────────────────────────────

test("overlay rule: a request by default; approved, the admin's own function removes that rule only, with the same journal line; same effect as the admin's button", async () => {
  const page = await overlayPage();
  const twin = await overlayPage(undefined, "Twin");
  const token = await independent([RULE, "overlay_skin_rules_list"]);
  const asked = await call(token, RULE, { page: page.id, value: "g1" });
  assert.equal(asked.value?.status, "pending_approval", JSON.stringify(asked));
  assert.equal((await OS.getPage(page.id)).look.byContext.rules.length, 2, "nothing removed before the owner says so");
  const r = await M.approveRequest(asked.value.requestId, approver);
  assert.equal(r.ok, true, r.message);
  as(U.owner);
  await adminRun(() => SkinActions.removeRuleAction(twin.id, "g1"));
  const [one, two] = [await OS.getPage(page.id), await OS.getPage(twin.id)];
  assert.deepEqual(one.look, two.look, "the same look after the tool and after the admin's button");
  assert.deepEqual(one.look.byContext.rules.map((x) => x.value), ["g2"], "that rule only; the other rule, the context and the page stay");
  assert.equal(one.look.byContext.enabled, true);
  const removed = await lines("overlay.skin.rule.remove");
  assert.deepEqual(removed.map((l) => [l.actor, l.target]), [["mcp:Helper", page.id], ["etoile_nord@example.org", twin.id]], "the same line; only the actor differs");
  assert.doesNotMatch(fs.readFileSync("src/app/admin/(panel)/overlay-pages/[id]/skin/actions.ts", "utf8").split("export async function removeRuleAction")[1].split("export async function")[0], /updateLook\(/, "the admin calls the shared function");
});

test("overlay rule: the right of the admin page (admin tier); refusals; a rule changed after the request is not removed", async () => {
  const page = await overlayPage();
  // A person without the admin tier (the drafter) never sees the tool; an administrator does.
  assert.ok(!(await listed(await personal(U.drafter, [RULE], "Drafts"))).includes(RULE));
  const adminAccess = await personal(U.admin, [RULE], "Admin's");
  assert.ok((await listed(adminAccess)).includes(RULE));
  const asked = await call(adminAccess, RULE, { page: page.id, value: "g2" });
  assert.equal(asked.value?.status, "pending_approval", "a strict personal access always asks");
  // Refusals.
  const token = await independent([RULE]);
  assert.match((await call(token, RULE, { page: "nope", value: "g1" })).error ?? "", /overlay page not found/);
  assert.match((await call(token, RULE, { page: page.id, value: "g9" })).error ?? "", /no rule for "g9"/);
  // Changed after the request (pointed at another skin): not removed.
  const look = (await OS.getPage(page.id)).look;
  await OS.saveLook(page.id, { ...look, byContext: { ...look.byContext, rules: look.byContext.rules.map((x) => (x.value === "g2" ? { ...x, skin: "calme" } : x)) } });
  const r = await M.approveRequest(asked.value.requestId, { email: U.admin.email, owner: false, userId: U.admin.id });
  assert.equal(r.ok, false);
  assert.match(r.message, /^Not done: the rule changed since the request/);
  assert.equal((await OS.getPage(page.id)).look.byContext.rules.length, 2);
});

// ── The guard: a new tool waits for the owner ───────────────────────────────────────────────────────────────────────

test("guard: a new deletion tool is pending; no area opens it, no existing access gets it, until the owner agrees on the assistants page", async () => {
  await overlayPage();
  assert.equal(await RS.recordRightBaselineOnce(), true);
  const base = JSON.parse((await db.prisma.setting.findUnique({ where: { key_locale: { key: RA.BASELINE_KEY, locale: "" } } })).value);
  assert.ok(!Object.keys(base.tools).some((k) => /delete_entry|overlay_skin_rules_delete/.test(k)), "never written into a baseline, not even a new one");
  // An access by area that may manage content and appearance, and accesses of the old model that existed before.
  const areas = await T.createToken("Areas", "write", U.owner.email, { ownerId: U.owner.id, categoryLevels: { content: "manage", appearance: "manage" } });
  const oldStrict = await T.createToken("Old", "write", U.owner.email, { ownerId: U.owner.id, grants: { news__publish: true } });
  const oldIndependent = await T.createToken("Independent", "write", U.owner.email);
  for (const token of [areas, oldStrict, oldIndependent]) {
    const names = await listed(token);
    assert.ok(!names.includes(DELETE) && !names.includes(RULE), "not shown");
  }
  for (const token of [areas, oldStrict, oldIndependent]) assert.match((await call(token, DELETE, { id: (await draft()).id })).error ?? "", /Unknown tool/, "not callable by name");
  const cat = await P.listMcpToolCatalogue();
  assert.equal(cat.find((t) => t.name === DELETE).areaPending, true);
  assert.equal(cat.find((t) => t.name === RULE).areaPending, true);
  // The card lists them, with their labels; only a holder of core:mcp.tokens agrees.
  const pending = await RS.pendingAcks();
  const keys = pending.map(RA.declaredKey).sort();
  assert.deepEqual(keys, ["@core/overlay_skin_rules_delete", "blog/content:delete_entry"]);
  const t = makeTranslator("en");
  assert.deepEqual(await RS.declaredToolLabels(pending, t, "en", "en"), pending.map((d) => (d.core ? "Delete an overlay skin rule" : "Delete an entry")));
  const Actions = await import("@/app/admin/(panel)/assistants/actions");
  as(U.admin);
  await assert.rejects(Actions.agreeToPendingAction(RA.pendingFingerprint(pending)));
  as(U.owner);
  assert.deepEqual(await Actions.agreeToPendingAction(RA.pendingFingerprint(pending)), { ok: "Granted: 2. Assistants see them after they reconnect." });
  assert.match((await lines("mcp.categories.ack"))[0].target, /core\/overlay_skin_rules_delete/);
  assert.deepEqual(await RS.pendingAcks(), []);
  // Agreed: the access by area that may manage gets them; the old model keeps exactly what it had (default off, no box ticked).
  const after = await listed(areas);
  assert.ok(after.includes(DELETE) && after.includes(RULE));
  assert.ok(!(await listed(oldStrict)).includes(DELETE) && !(await listed(oldIndependent)).includes(DELETE));
  // An area below "manage" never opens them, agreed or not.
  const prepare = await T.createToken("Prepare", "write", U.owner.email, { ownerId: U.owner.id, categoryLevels: { content: "publish", appearance: "publish" } });
  assert.ok(!(await listed(prepare)).includes(DELETE) && !(await listed(prepare)).includes(RULE));
});

test("old model: against the frozen accesses of the old-model baseline, the new tools are granted only by full powers (the owner's switch for the current catalogue)", async () => {
  const baseline = JSON.parse(fs.readFileSync("tests/fixtures/mcp-old-model/baseline.json", "utf8"));
  const owner = (k) => ({ ...baseline.owners[k], rights: new Set(baseline.owners[k].rights) });
  const fresh = [
    { name: "blog__delete_entry", readOnly: false, default: false, destructive: true, request: true, instanceId: "inst-blog", moduleId: "blog", requires: { right: "core:entries.edit" }, category: "content", areaPending: true },
    { name: RULE, readOnly: false, default: false, destructive: true, request: true, areaPending: true },
  ];
  let checked = 0;
  for (const row of baseline.tokens) {
    const k = baseline.kinds[row.kind];
    const token = { scope: row.scope, grants: baseline.grantSets[row.grants], ...(k.fullPowers ? { fullPowers: true } : {}), ...(k.coarse ? { coarse: true } : {}), ...(k.oauth ? { oauth: true } : {}), ...(k.keyPowers ? { keyPowers: true } : {}), ...(k.personal ? { personal: owner(k.personal) } : {}) };
    const powers = row.scope === "write" && ((k.fullPowers && (!k.personal || k.coarse)) || (k.keyPowers && !k.coarse && !k.oauth));
    for (const t of fresh) {
      const allowed = A.canUse(t, token);
      // Full powers still meet the owner's ceiling (a personal access of an editor never reaches an admin tool).
      if (!powers) assert.equal(allowed, false, `${row.kind}/${row.scope}/${row.grants}: ${t.name}`);
      checked++;
    }
  }
  assert.equal(checked, baseline.tokens.length * fresh.length);
});
