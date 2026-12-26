import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

// (T-095, part 6) The ADVANCED editor of an access in the new model: every action grouped by area, a choice in three states per action.
//  - pure: the mapping « Follows the area » / « Always » / « Never » ⇄ `grants`; the choices not offered and their reason (a reserved right, the scope, a right
//    waiting for agreement, the owner's ceiling, an access without owner, a `false` that protects an old core: C3); the pill is `canUse` itself (property test
//    over the fixture catalogue × a sample of accesses); at most five areas open;
//  - the server action `setToolExceptionAction`: right `core:mcp.tokens`, stale fingerprint refused, owner's ceiling, reserved actions never granted, C3 kept,
//    journal `mcp.areas.exception` with the tool and the choice, the levels by area and the approval setting never touched;
//  - texts: FR/EN parity, the ergonomics kit (R9, R10, R11, R13, R29), and the page wiring (the « n exceptions » link, the editor by instance kept for the old model).
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const A = await import("@/core/services/mcp/access");
const C = await import("@/core/services/mcp/categories");
const X = await import("@/core/services/mcp/toolExceptions");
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
const CAT = [
  blog("list_entries", { readOnly: true, default: true }), blog("create_draft"), blog("publish"),
  blog("delete_entry", { destructive: true, requires: { tier: "admin" } }),
  blog("backup_now", { requires: { right: "core:backup" } }),
  { name: "bot__timers_list", title: "timers", readOnly: true, default: true, destructive: false, instanceId: "i-bot", moduleId: "bot", category: "live", ackPending: true, requires: { tier: "editor" } },
  { name: "old__hidden", title: "hidden", readOnly: true, default: true, destructive: false, instanceId: "i-old", moduleId: "old", category: "audience", instanceOptedOut: true, requires: { tier: "editor" } },
];
const access = (levels, extra = {}) => ({ scope: "write", grants: {}, personal: ownerAll, categoryLevels: levels, ...extra });
const tool = (acc, name) => X.exceptionToolOf(acc, CAT, name);

test("three states: no exception = follows the area, true = always, false = never; a choice writes exactly that", () => {
  assert.equal(X.exceptionStateOf({}, "a"), "area");
  assert.equal(X.exceptionStateOf({ a: true }, "a"), "always");
  assert.equal(X.exceptionStateOf({ a: false }, "a"), "never");
  assert.equal(X.exceptionStateOf({ toString: true }, "constructor"), "area", "an inherited name is never an exception");
  const g = { a: true, b: false };
  assert.deepEqual(X.grantsWithChoice(g, "a", "area"), { b: false });
  assert.deepEqual(X.grantsWithChoice(g, "c", "always"), { a: true, b: false, c: true });
  assert.deepEqual(X.grantsWithChoice(g, "a", "never"), { a: false, b: false });
  assert.deepEqual(g, { a: true, b: false }, "never changes what it is given");
  for (const s of X.EXCEPTION_STATES) assert.equal(X.exceptionStateOf(X.grantsWithChoice({}, "t", s), "t"), s, `round trip ${s}`);
  assert.equal(X.isExceptionState("always"), true);
  assert.equal(X.isExceptionState("sometimes"), false);
});

test("the editor groups by area in the order of the screen by area; a withdrawn instance is in no group; the pill says what canUse says", () => {
  const areas = X.exceptionAreas(access({ content: "prepare" }), CAT);
  assert.deepEqual(areas.map((a) => a.area), ["content", "live"]);
  assert.ok(!areas.some((a) => a.tools.some((t) => t.name === "old__hidden")));
  const effects = Object.fromEntries(areas.flatMap((a) => a.tools).map((t) => [t.name, t.effect]));
  assert.deepEqual(effects, { "blog__list_entries": "allowed", "blog__create_draft": "allowed", "blog__publish": "refused", "blog__delete_entry": "refused", "blog__backup_now": "refused", "bot__timers_list": "pending" });
  assert.equal(tool(access({}), "blog__publish").level, "publish");
});

test("« Always » is never offered when it could not work, and says why: reserved right, read-only scope, pending agreement, owner's ceiling, no owner", () => {
  assert.equal(tool(access({}), "blog__backup_now").blocked.always, "reserved", "a reserved right is never handed out here, even to the owner's access");
  assert.equal(tool(access({}, { scope: "read" }), "blog__create_draft").blocked.always, "scope");
  assert.equal(tool(access({}), "bot__timers_list").blocked.always, "pending");
  assert.equal(tool(access({}, { personal: ownerEditor }), "blog__delete_entry").blocked.always, "owner");
  assert.equal(tool(access({}, { personal: undefined }), "blog__create_draft").blocked.always, "noOwner");
  assert.equal(tool(access({}), "blog__publish").blocked.always, undefined, "the owner's access may always publish");
  // A pause does not narrow the choices (as on the screen by area): it stops the access.
  const paused = { ...ownerAll, active: false, inert: "paused" };
  assert.equal(tool(access({}, { personal: paused }), "blog__publish").blocked.always, undefined);
  // « Never » only takes away: always offered.
  for (const t of X.exceptionAreas(access({ content: "manage" }, { personal: ownerEditor }), CAT).flatMap((a) => a.tools)) assert.equal(t.blocked.never, undefined, t.name);
});

test("a tool moved to another area or whose level changed (`areaPending`) is waiting for agreement: its area does not open it, an exception still decides", () => {
  const moved = CAT.map((t) => (t.name === "blog__create_draft" ? { ...t, areaPending: true } : t));
  const v = X.exceptionToolOf(access({ content: "manage" }), moved, "blog__create_draft");
  assert.deepEqual([v.effect, v.pending, v.blocked.always], ["pending", true, undefined], "« Always » works: canUse lets an exception through");
  const kept = X.exceptionToolOf(access({ content: "manage" }, { grants: { "blog__create_draft": true } }), moved, "blog__create_draft");
  assert.deepEqual([kept.effect, kept.noEffect], ["allowed", undefined]);
  assert.notEqual(v.fingerprint, X.exceptionToolOf(access({ content: "manage" }), CAT, "blog__create_draft").fingerprint);
});

test("« Always » already chosen but refused: the pill says not allowed, and the reason is given (owner's ceiling, pause)", () => {
  const ed = tool(access({}, { personal: ownerEditor, grants: { "blog__delete_entry": true } }), "blog__delete_entry");
  assert.deepEqual([ed.state, ed.effect, ed.noEffect, ed.blocked.always], ["always", "refused", "owner", undefined], "the current choice is never blocked");
  const paused = tool(access({}, { personal: { ...ownerAll, active: false, inert: "paused" }, grants: { "blog__publish": true } }), "blog__publish");
  assert.deepEqual([paused.effect, paused.noEffect], ["refused", "paused"]);
  assert.equal(tool(access({}, { grants: { "blog__publish": true } }), "blog__publish").noEffect, undefined);
});

test("C3: « Follows the area » never drops a `false` that protects an old core; offered again once the area opens the tool", () => {
  // list_entries: the module grants it by default. Area None + `false`: dropping the `false` would let an old core (grants + defaults) allow it.
  const kept = tool(access({}, { grants: { "blog__list_entries": false } }), "blog__list_entries");
  assert.deepEqual([kept.state, kept.blocked.area], ["never", "protects"]);
  // The area opens it: an old core would allow what the new one allows. Offered.
  assert.equal(tool(access({ content: "read" }, { grants: { "blog__list_entries": false } }), "blog__list_entries").blocked.area, undefined);
  // A tool the module does not grant by default: the `false` protects nothing.
  assert.equal(tool(access({}, { grants: { "blog__create_draft": false } }), "blog__create_draft").blocked.area, undefined);
  // The maintenance profile marker: the old core reads `profileDefault` instead of the module default.
  const prof = { name: "maintenance_status", readOnly: true, default: false, profileDefault: true, destructive: false };
  const marked = X.exceptionToolOf(access({}, { grants: { [A.MAINTENANCE_PROFILE]: true, maintenance_status: false } }), [prof], "maintenance_status");
  assert.equal(marked.blocked.area, "protects");
  // An access without owner only loses rights: a refused tool is not handed back to an area that opens it.
  assert.equal(tool(access({ content: "prepare" }, { personal: undefined, grants: { "blog__create_draft": false } }), "blog__create_draft").blocked.area, "noOwner");
});

test("at most five areas open: the ones with an exception or a pending tool first, then the largest", () => {
  const mk = (area, marked) => ({ area, level: "none", tools: [{ state: marked ? "never" : "area", effect: "refused" }] });
  const areas = ["content", "appearance", "audience", "live", "partners", "shop", "people", "upkeep"].map((a, i) => mk(a, i >= 6));
  const open = X.openAreas(areas);
  assert.equal(open.size, 5);
  assert.ok(open.has("people") && open.has("upkeep"), "the areas with an exception open first");
  assert.deepEqual([...X.openAreas(areas, 2)].sort(), ["people", "upkeep"]);
});

test("fingerprint: same tool, same answer; it changes with the exception, the area level, the scope, the owner's rights and the tool", () => {
  const a = tool(access({ content: "read" }), "blog__create_draft").fingerprint;
  assert.equal(tool(access({ content: "read" }), "blog__create_draft").fingerprint, a);
  assert.notEqual(tool(access({ content: "read" }, { grants: { "blog__create_draft": false } }), "blog__create_draft").fingerprint, a);
  assert.notEqual(tool(access({ content: "prepare" }), "blog__create_draft").fingerprint, a);
  assert.notEqual(tool(access({ content: "read" }, { scope: "read" }), "blog__create_draft").fingerprint, a);
  assert.notEqual(tool(access({ content: "read" }, { personal: { ...ownerEditor, tier: "none" } }), "blog__create_draft").fingerprint, a);
  assert.notEqual(X.exceptionToolOf(access({ content: "read" }), CAT.map((t) => (t.name === "blog__create_draft" ? { ...t, ackPending: true } : t)), "blog__create_draft").fingerprint, a);
});

// Property test: the fixture catalogue of part 3 (297 tools, with core rows) × owners × scopes × random levels and exceptions.
const baseline = JSON.parse(fs.readFileSync("tests/fixtures/mcp-old-model/baseline.json", "utf8"));
const owner = (k) => ({ ...baseline.owners[k], rights: new Set(baseline.owners[k].rights) });
function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; }; }

test("property: the pill is canUse; an offered « Always » works; « Never » refuses; after « Follows the area » an old core never allows more (C3)", () => {
  const tools = baseline.tools.map((t, i) => (i % 17 === 5 ? { ...t, ackPending: true } : i % 19 === 7 ? { ...t, areaPending: true } : t));
  const rand = rng(456);
  let checked = 0;
  for (const kind of ["strictOwner", "strictAdmin", "strictEditor", "strictInert", "oauth"]) for (const scope of ["read", "write"]) for (let round = 0; round < 6; round++) {
    const k = baseline.kinds[kind];
    const levels = Object.fromEntries(C.MCP_CATEGORIES.filter(() => rand() < 0.6).map((c) => [c, C.MCP_LEVELS[Math.floor(rand() * 5)]]));
    const grants = Object.fromEntries(tools.filter(() => rand() < 0.15).map((t) => [t.name, rand() < 0.5]));
    const acc = { scope, grants, categoryLevels: levels, ...(k.oauth ? { oauth: true } : {}), ...(k.personal ? { personal: owner(k.personal) } : {}) };
    const active = acc.personal ? { ...acc, personal: { ...acc.personal, active: true } } : acc;
    for (const area of X.exceptionAreas(acc, tools)) for (const t of area.tools) {
      const entries = tools.filter((x) => x.name === t.name);
      const allowed = entries.some((x) => A.canUse(x, acc));
      assert.equal(t.effect === "allowed", allowed, `${kind} ${scope} ${t.name}: pill`);
      if (t.effect === "pending") assert.ok(entries.some((x) => x.ackPending || x.areaPending), t.name);
      if (!allowed && entries.some((x) => x.ackPending || x.areaPending)) assert.equal(t.effect, "pending", `${t.name}: waiting for agreement`);
      assert.equal(t.state, X.exceptionStateOf(grants, t.name));
      assert.equal(t.blocked[t.state], undefined, "the current choice is never blocked");
      if (t.blocked.always === undefined && t.state !== "always") {
        const g = X.grantsWithChoice(grants, t.name, "always");
        assert.ok(entries.some((x) => A.canUse(x, { ...active, grants: g })), `${kind} ${scope} ${t.name}: an offered « Always » works`);
        assert.ok(entries.every((x) => C.isThemeDelegable(x)), "never a reserved action");
      }
      const never = X.grantsWithChoice(grants, t.name, "never");
      // (part 8) Every tool, the two that describe the access included: « Never » is the owner's explicit choice.
      assert.ok(!entries.some((x) => A.canUse(x, { ...acc, grants: never })), `${t.name}: « Never » refuses`);
      if (t.blocked.area === undefined && t.state !== "area") {
        const g = X.grantsWithChoice(grants, t.name, "area");
        // (part 8) Not for a tool listed whatever the rights: every core lists it, with or without the `false`.
        for (const x of entries) if (A.isGranted(x, g) && !A.isGranted(x, grants) && !A.ALWAYS_LISTED.has(x.name)) assert.ok(A.grantedByAreas(x, { scope, grants: g, categoryLevels: levels }), `${t.name}: an old core never allows what the area refuses`);
      }
      checked++;
    }
  }
  assert.ok(checked > 10000, `${checked} answers compared`);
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
async function viewOf(id, name) {
  const token = await T.getTokenGrants(id);
  return X.exceptionToolOf({ ...token, categoryLevels: token.categoryLevels }, await P.listMcpToolCatalogue(), name);
}
const rowOf = (id) => prisma.apiToken.findUnique({ where: { id } });
const grantsOf = async (id) => JSON.parse((await rowOf(id)).grants);

test("the action: right core:mcp.tokens checked on the server; a stale fingerprint writes nothing; an unknown action or choice is refused", async () => {
  const a = await byArea(U.owner, { content: "read" });
  const v = await viewOf(a.id, "redirects_list");
  as(U.editor);
  await assert.rejects(Actions.setToolExceptionAction(a.id, "redirects_list", v.fingerprint, "never"));
  as(U.owner);
  const before = (await rowOf(a.id)).grants;
  assert.deepEqual(await Actions.setToolExceptionAction(a.id, "redirects_list", "stale", "never"), { error: "The rights of this access changed in the meantime. Reload the page, then try again." });
  // The area changed after the page was drawn: the old fingerprint is refused.
  await T.saveTokenCategoryLevels(a.id, { content: "prepare" });
  assert.ok((await Actions.setToolExceptionAction(a.id, "redirects_list", v.fingerprint, "never")).error);
  assert.ok((await Actions.setToolExceptionAction(a.id, "nope__nothing", v.fingerprint, "never")).error);
  assert.ok((await Actions.setToolExceptionAction(a.id, "redirects_list", (await viewOf(a.id, "redirects_list")).fingerprint, "sometimes")).error);
  assert.equal((await rowOf(a.id)).grants, before);
  assert.equal(await prisma.auditLog.count({ where: { action: "mcp.areas.exception" } }), 0);
  // An access of the old model has no editor by area.
  const old = await PA.createPersonalAccess(U.owner.id, { password: PASSWORD, level: "assistant", name: "Old" });
  assert.ok((await Actions.setToolExceptionAction(old.id, "redirects_list", v.fingerprint, "never")).error);
  // The row changed between the check and the write: the single conditional statement writes nothing.
  const r = await rowOf(a.id);
  assert.equal(await T.saveGrantsIfUnchanged(a.id, { scope: r.scope, grants: "{}", categoryLevels: r.categoryLevels }, { x: true }), false);
});

test("the action writes the exception, journals the tool and the choice, never touches the levels; the assistant sees exactly what the pill says", async () => {
  const a = await byArea(U.owner, { content: "read" });
  as(U.owner);
  assert.ok((await listed(a.code)).includes("redirects_list"));
  const v = await viewOf(a.id, "redirects_list");
  assert.deepEqual([v.state, v.effect], ["area", "allowed"]);
  assert.deepEqual(await Actions.setToolExceptionAction(a.id, "redirects_list", v.fingerprint, "never"), { ok: `${v.title} is now never allowed.` });
  assert.equal((await grantsOf(a.id)).redirects_list, false);
  assert.equal((await rowOf(a.id)).categoryLevels, JSON.stringify({ content: "read" }), "the levels are never touched");
  assert.ok(!(await listed(a.code)).includes("redirects_list"));
  assert.equal((await viewOf(a.id, "redirects_list")).effect, "refused");
  const line = await prisma.auditLog.findFirst({ where: { action: "mcp.areas.exception" } });
  assert.equal(line?.actor, "etoile_nord@example.org");
  assert.equal(line.target, "Claude: redirects_list area>never");
  // Back to the area: the exception is removed.
  const v2 = await viewOf(a.id, "redirects_list");
  assert.ok((await Actions.setToolExceptionAction(a.id, "redirects_list", v2.fingerprint, "area")).ok);
  assert.ok(!Object.hasOwn(await grantsOf(a.id), "redirects_list"));
  assert.ok((await listed(a.code)).includes("redirects_list"));
  // The same choice again: said done, no journal line.
  const v3 = await viewOf(a.id, "redirects_list");
  assert.ok((await Actions.setToolExceptionAction(a.id, "redirects_list", v3.fingerprint, "area")).ok);
  assert.equal(await prisma.auditLog.count({ where: { action: "mcp.areas.exception" } }), 2);
});

test("reserved actions are never granted here, whatever is sent; the owner's ceiling refuses « Always » on an editor's access", async () => {
  const a = await byArea(U.owner, { upkeep: "manage" });
  as(U.owner);
  const install = await viewOf(a.id, "maintenance_module_install");
  assert.equal(install.blocked.always, "reserved");
  assert.deepEqual(await Actions.setToolExceptionAction(a.id, "maintenance_module_install", install.fingerprint, "always"), { error: "Not possible: this action is never given to an assistant." });
  assert.ok(!Object.hasOwn(await grantsOf(a.id), "maintenance_module_install"));
  assert.ok(!(await listed(a.code)).includes("maintenance_module_install"), "not even the owner's access gets it by area");
  // An editor's access: an action that needs an administrator stays refused, and « Always » is not offered.
  await POL.setPersonOverride(U.editor.id, "allow");
  const e = await byArea(U.editor, {});
  const status = await viewOf(e.id, "maintenance_status");
  assert.equal(status.blocked.always, "owner");
  assert.deepEqual(await Actions.setToolExceptionAction(e.id, "maintenance_status", status.fingerprint, "always"), { error: "No effect: the person who owns the access does not have this right." });
  assert.ok(!Object.hasOwn(await grantsOf(e.id), "maintenance_status"));
  assert.equal(await prisma.auditLog.count({ where: { action: "mcp.areas.exception" } }), 0);
});

test("C3 through the action: « Follows the area » keeps a `false` that protects an old core, and says why", async () => {
  const a = await byArea(U.owner, {});
  await T.saveTokenGrants(a.id, { ...(await grantsOf(a.id)), site_info: false });
  as(U.owner);
  const v = await viewOf(a.id, "site_info");
  assert.equal(v.blocked.area, "protects");
  assert.deepEqual(await Actions.setToolExceptionAction(a.id, "site_info", v.fingerprint, "area"), { error: "« Never » stays written: without it, an older version of the site would allow this action." });
  assert.equal((await grantsOf(a.id)).site_info, false);
  // Once Appearance opens it, the `false` protects nothing any more: « Follows the area » removes it.
  await T.saveTokenCategoryLevels(a.id, { appearance: "read" });
  const v2 = await viewOf(a.id, "site_info");
  assert.equal(v2.blocked.area, undefined);
  assert.ok((await Actions.setToolExceptionAction(a.id, "site_info", v2.fingerprint, "area")).ok);
  assert.ok(!Object.hasOwn(await grantsOf(a.id), "site_info"));
});

test("« Always » on a publishing action never bypasses approval: the approval setting is untouched and the change waits for a person", async () => {
  const a = await byArea(U.owner, {});
  await T.saveTokenGrants(a.id, {});
  await MS.setApprovalMode(a.id, "direct");
  as(U.owner);
  const v = await viewOf(a.id, "site_settings_set");
  assert.equal(v.effect, "refused");
  assert.ok((await Actions.setToolExceptionAction(a.id, "site_settings_set", v.fingerprint, "always")).ok);
  assert.equal(await MS.getApprovalMode(a.id), "direct", "the approval setting is untouched");
  assert.ok((await listed(a.code)).includes("site_settings_set"));
  const asked = await call(a.code, "site_settings_set", { name: { en: "Brume" } });
  assert.equal(asked.value?.status, "pending_approval", JSON.stringify(asked));
  assert.ok(!/toolExceptions|exceptionAreas/.test(fs.readFileSync("src/core/maintenance/approval.ts", "utf8")), "approval reads no exception editor");
});

// ── Texts and page: FR/EN parity, the ergonomics kit (R9, R10, R11, R13, R29), the wiring ────────────────────────────────

test("texts of the editor: same keys and variables in French and English, no forbidden word, tone, short labels; never « thème » nor « catégorie »", async () => {
  const { forbiddenWords, toneProblems, labelProblems, HELP_INLINE_MAX } = await import("../../testsupport/ergonomics.mjs");
  const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
  const keys = Object.keys(fr).filter((k) => k.startsWith("assistants.areas.tools.")).sort();
  assert.deepEqual(Object.keys(en).filter((k) => k.startsWith("assistants.areas.tools.")).sort(), keys);
  assert.ok(keys.length >= 30, `${keys.length} keys`);
  const vars = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  const LABELS = /\.(title|search|filter\.\w+|choiceName|choice\.\w+|level|state\.\w+)$/;
  for (const [lang, d] of [["fr", fr], ["en", en]]) for (const k of keys) {
    assert.equal(vars(d[k]), vars(fr[k]), `${lang} ${k}: variables`);
    assert.deepEqual(forbiddenWords(d[k], "core"), [], `${lang} ${k}: forbidden word`);
    assert.deepEqual(toneProblems(d[k], lang), [], `${lang} ${k}: tone`);
    if (LABELS.test(k)) { assert.deepEqual(labelProblems(d[k]), [], `${lang} ${k}: label`); assert.ok(d[k].length <= HELP_INLINE_MAX, `${lang} ${k}: short`); }
    assert.ok(!/thème|catégorie/i.test(d[k]) && !/\b(theme|category)\b/i.test(d[k]), `${lang} ${k}`);
  }
  assert.deepEqual(["area", "always", "never"].map((s) => fr[`assistants.areas.tools.choice.${s}`]), ["Suit le domaine", "Toujours", "Jamais"]);
  // Every key the page and the action name is written out (no key built at run time).
  const labels = fs.readFileSync("src/app/admin/(panel)/assistants/areaLabels.ts", "utf8");
  for (const k of keys.filter((x) => /\.(block|noEffect|choice|done|state)\./.test(x))) assert.ok(labels.includes(`"${k}"`), k);
});

test("page: the editor by area replaces the editor by instance for an access in the new model; the « n exceptions » link opens it filtered; one choice per row", () => {
  const page = fs.readFileSync("src/app/admin/(panel)/assistants/[id]/page.tsx", "utf8");
  assert.match(page, /const toolAreas = screen && \(advanced \|\| toolsFilter\) \? exceptionAreas\(screen\.access, catalogue\) : null;/);
  assert.match(page, /\{!fullPowers && !toolAreas && <GrantsEditor/, "an access of the old model keeps the editor by instance, unchanged");
  assert.match(page, /exceptionsHref=\{`\$\{accessHref\(id\)\}\?tools=exception#tool-exceptions`\}/);
  assert.match(page, /\{!revoked && \(\s*<section[^\n]*data-testid="maintenance-approval">/, "the approval choice is on the page whatever the editor");
  const editor = fs.readFileSync("src/components/admin/ToolExceptionsEditor.tsx", "utf8");
  assert.match(editor, /<LiveSearch scope="tool-exceptions"/);
  assert.match(editor, /<MoreOptions id=\{`tool-area-\$\{a\.area\}`\}[^>]*defaultOpen=\{a\.open\}/);
  assert.ok(!/tip:/.test(page.slice(page.indexOf("const choices"), page.indexOf("const reasons"))), "a reason is never inside the choice (rows of one height)");
  assert.equal((editor.match(/<Segmented /g) ?? []).length, 1, "one choice per row");
  assert.ok(!/<button/.test(editor), "no other visible action on a row (R16: at most two)");
  assert.match(editor, /labelHidden/);
  assert.match(editor, /<StatusPill tone=\{TONE\[tool\.effect\]\}/);
  assert.match(fs.readFileSync("src/components/admin/Segmented.tsx", "utf8"), /disabled=\{o\.disabled \|\| undefined\}/);
  assert.match(fs.readFileSync("src/components/admin/LiveSearch.tsx", "utf8"), /d\.open = true/, "a search never hides a result in a folded group");
});

test("rows (R14, R16, R27, R37): only the exception is written; the full state is in the name of the choice; the full name in the « ? »; one fixed-height line on every row", async () => {
  const React = (await import("react")).default;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { ToolRow } = await import("@/components/admin/ToolExceptionsEditor");
  const labels = { search: "s", none: "n", clear: "c", count: "{shown}", choiceName: "Choice for {action}", failed: "f" };
  const choices = ["area", "always", "never"].map((v) => ({ value: v, label: v }));
  const long = "See every operation the site offers, including the ones this access cannot use yet";
  const base = { name: "t1", label: long, help: `${long} · Lists them. · t1`, levelTitle: "This action needs the level Read", state: "area", choices, fingerprint: "f", search: "x", filters: "" };
  const html = (tool) => renderToStaticMarkup(React.createElement(ToolRow, { tool, save: async () => null, labels }));
  const allowed = html({ ...base, effect: "allowed", effectText: "Allowed", stateName: "Allowed. This action needs the level Read" });
  assert.ok(!/data-testid="tool-state-t1"/.test(allowed), "no « Allowed » pill repeated on every row");
  assert.ok(!/Level Read/.test(allowed), "no level when it is the one of the area");
  assert.match(allowed, /<legend class="sr-only">Choice for [^<]*\. Allowed\. This action needs the level Read<\/legend>/, "the full state stays in the accessible name");
  assert.match(allowed, /class="mt-1 flex h-7 [^"]*" data-testid="tool-meta-t1"/, "the line of fixed height is there even when empty");
  assert.ok(allowed.includes(`title="${long}"`), "the cut name keeps its full text in a title");
  assert.ok(allowed.includes(long + " · Lists them."), "and in the « ? », reachable by keyboard");
  const refused = html({ ...base, levelText: "Level Manage", effect: "pending", effectText: "Waiting for agreement", stateName: "Waiting for agreement. This action needs the level Manage" });
  assert.match(refused, /data-testid="tool-state-t1"/);
  assert.match(refused, /Waiting for agreement/);
  assert.match(refused, /Level Manage/);
  // (T-095 part 10) The views of the screens by area are built once for both pages (areaViews.tsx).
  const page = fs.readFileSync("src/app/admin/(panel)/assistants/areaViews.tsx", "utf8");
  assert.match(page, /\.\.\.\(x\.level !== a\.level \? \{ levelText:/, "the level only when it differs from the area's");
  assert.match(fs.readFileSync("src/components/admin/Segmented.tsx", "utf8"), /min-h-11/, "targets of 44 px");
});

test("content engine tools moved to another area (`areaPending`, #458) are waiting for agreement in the editor; an exception still decides", async () => {
  const path = await import("node:path");
  const RS = await import("@/core/modules/mcpRightAck");
  const { createInstance } = await import("@/core/instanceService");
  const { parseManifest } = await import("@/core/modules/manifest");
  await db.fixture("blog");
  const file = path.join(db.dir, "modules", "blog", "module.json");
  const parsed = parseManifest(JSON.parse(fs.readFileSync(file, "utf8")));
  assert.ok(parsed.ok, parsed.error);
  const key = (await createInstance(prisma, { manifest: parsed.manifest, names: { en: "News" } })).key;
  assert.equal(await RS.recordRightBaselineOnce(), true);
  // A new version moves the content module to `live`: its engine tools wait for the owner's click.
  const { mcpCategory: _gone, ...m } = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...m, version: "1.1.0", mcpCategory: "live" }));
  await prisma.module.update({ where: { id: "blog" }, data: { version: "1.1.0" } });
  const a = await byArea(U.owner, { live: "manage" });
  await T.saveTokenGrants(a.id, {});
  const name = `${key}__create_draft`;
  const v = await viewOf(a.id, name);
  assert.ok(v, "the engine tool is in the editor");
  assert.deepEqual([v.area, v.effect, v.pending, v.blocked.always], ["live", "pending", true, undefined]);
  assert.ok(!(await listed(a.code)).includes(name), "the pill says what the assistant gets");
  // « Always »: an exception goes through the guard of areas (it never closes an exception), through the real canUse path.
  as(U.owner);
  assert.ok((await Actions.setToolExceptionAction(a.id, name, v.fingerprint, "always")).ok);
  assert.equal((await viewOf(a.id, name)).effect, "allowed");
  assert.ok((await listed(a.code)).includes(name));
});
