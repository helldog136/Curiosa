import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

// (T-095, part 10) The PERSONAL page: Account › My AI accesses › one access, by area, clipped to the ceiling of the person who owns it.
//  - only the person who owns the access opens the page and writes (someone else's access is "missing", whatever their rights);
//  - the ceiling is the person: levels above what they hold are disabled with the reason, the server clips again, « Always » is refused for an action they do not hold,
//    a reserved action never; a stale screen writes nothing; the journal names the person; the approval setting is never touched;
//  - the R35 matrix: the owner, an administrator, an editor and a custom role with one right;
//  - an access of the old model is unchanged; the person converts their own access only when it keeps exactly the same rights;
//  - texts: FR/EN parity, the ergonomics kit, the page itself rendered (R1, R2, R4, R36).
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const React = (await import("react")).default;
const { renderToReadableStream } = await import("react-dom/server");
const { NotFoundError } = await import("next/navigation");
const C = await import("@/core/services/mcp/categories");
const S = await import("@/core/services/mcp/areaScreen");
const T = await import("@/core/services/mcp/tokens");
const PA = await import("@/core/personalAi/service");
const AR = await import("@/core/personalAi/areas");
const P = await import("@/core/platform");
const MS = await import("@/core/maintenance/settings");
const POL = await import("@/core/personalAi/policy");
const FP = await import("@/core/services/mcp/fullPowers");
const Roles = await import("@/core/auth/roles");
const { columnsOf } = await import("@/core/auth/rights");
const { setSetting } = await import("@/core/settings");
const { mayOwnAccess } = await import("@/core/personalAi/owners");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const Mine = await import("@/app/admin/(panel)/account/actions");
const { MyAccessesCard } = await import("../../src/app/admin/(panel)/account/MyAccessesCard.tsx");
const { default: MyAccessPage } = await import("../../src/app/admin/(panel)/account/ai/[id]/page.tsx");
after(() => db.close());

const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
const tEn = makeTranslator("en");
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
  const mk = (name, level) => prisma.user.create({ data: { email: `${name}@example.org`, name, passwordHash: hash, locale: "en", ...columnsOf(level) } });
  U = { owner: await mk("etoile_nord", "owner"), admin: await mk("camille", "admin"), editor: await mk("lune_douce", "editor"), custom: await mk("brume", "editor") };
  await Roles.syncSystemAssignments();
});
const as = (u) => { globalThis.curiosaTestSession = u ? { user: { id: u.id, sv: u.sessionVersion ?? 0 } } : null; };
const rpc = (token, body) => handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), P.listMcpTools);
const listed = async (code) => (await (await rpc(code, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json()).result.tools.map((t) => t.name).sort();
const form = (levels, confirm = "") => { const f = new FormData(); for (const [a, l] of Object.entries(levels)) f.set(`level.${a}`, l); f.set("confirmManage", confirm); return f; };
const stored = async (id) => C.parseCategoryLevels((await prisma.apiToken.findUnique({ where: { id } })).categoryLevels);
const rowOf = async (id) => prisma.apiToken.findUnique({ where: { id } });
async function byArea(user, levels, name = "Claude") {
  const r = await PA.createPersonalAccess(user.id, { password: PASSWORD, level: "assistant", name });
  assert.equal(r.ok, true, r.reason);
  if (levels) await T.saveTokenCategoryLevels(r.id, levels);
  return r;
}
async function oldAccess(user, level, name) {
  const r = await PA.createPersonalAccess(user.id, { password: PASSWORD, level, name });
  assert.equal(r.ok, true, r.reason);
  const old = await PA.legacyLevelRights(user.id, level);
  await prisma.apiToken.update({ where: { id: r.id }, data: { scope: old.scope, grants: JSON.stringify(old.grants), categoryLevels: null } });
  return r;
}
async function html(element) {
  const stream = await renderToReadableStream(element);
  await stream.allReady;
  return new Response(stream).text();
}
async function page(user, id, query = {}) {
  as(user);
  try { return await html(await MyAccessPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) })); } catch (e) { if (e instanceof NotFoundError) return "not-found"; throw e; }
}
async function singleRightPerson(right = "core:ai.personal") {
  const role = await Roles.createRole(U.owner.id, { name: `Only ${right}`, description: "", rights: [right] });
  assert.equal(role.ok, true, JSON.stringify(role));
  assert.equal((await Roles.setUserRoles(U.owner.id, U.custom.id, [role.id])).ok, true);
}

// ── Who may open and write ──────────────────────────────────────────────────────────────────────────────────────────

test("only the person who owns the access: someone else's access is « not found » on the page and « missing » for every write, even for an administrator", async () => {
  const a = await byArea(U.owner, { content: "read" });
  const old = await oldAccess(U.owner, "assistant", "Old");
  const screen = await AR.ownAreaScreen(U.owner.id, a.id);
  assert.equal(screen.kind, "areas");
  assert.equal(await AR.ownAreaScreen(U.admin.id, a.id), null, "an administrator does not see someone else's access here");
  assert.equal(await page(U.admin, a.id), "not-found");
  assert.equal(await page(U.admin, "nope"), "not-found");
  const before = await rowOf(a.id);
  as(U.admin);
  assert.deepEqual(await Mine.setMyAreaLevelsAction(a.id, screen.fingerprint, null, form({ content: "prepare" })), { error: en["myai.error.missing"] });
  const tool = screen.tools.flatMap((x) => x.tools).find((x) => x.state === "area");
  assert.deepEqual(await Mine.setMyToolExceptionAction(a.id, tool.name, tool.fingerprint, "never"), { error: en["myai.error.missing"] });
  const conv = await AR.ownAreaScreen(U.owner.id, old.id);
  assert.equal(conv.conversion.ok, true);
  assert.deepEqual(await Mine.convertMyAccessAction(old.id, null, (() => { const f = new FormData(); f.set("fingerprint", conv.conversion.fingerprint); return f; })()), { error: en["myai.error.missing"] });
  assert.deepEqual(await rowOf(a.id), before, "nothing written");
  assert.equal((await rowOf(old.id)).categoryLevels, null);
  assert.equal(await prisma.auditLog.count({ where: { action: { startsWith: "mcp.areas." } } }), 0);
  // A revoked access is missing too.
  await prisma.apiToken.update({ where: { id: a.id }, data: { revokedAt: new Date() } });
  assert.equal(await AR.ownAreaScreen(U.owner.id, a.id), null);
  assert.equal(await page(U.owner, a.id), "not-found");
});

test("the person writes the levels of their own access: stale screen refused, journal in their name, the assistant gets what the screen counted, approval untouched", async () => {
  const a = await byArea(U.owner, { content: "read" });
  await MS.setApprovalMode(a.id, "direct");
  const grantsBefore = (await rowOf(a.id)).grants;
  const s = await AR.ownAreaScreen(U.owner.id, a.id);
  as(U.owner);
  assert.deepEqual(await Mine.setMyAreaLevelsAction(a.id, "stale", null, form({ content: "prepare" })), { error: en["assistants.areas.screen.changed"] });
  const wanted = { content: "prepare", appearance: "read" };
  const expected = s.rows.reduce((n, r) => n + S.areaCount(r, wanted[r.area] ?? r.level).allowed, 0);
  assert.deepEqual(await Mine.setMyAreaLevelsAction(a.id, s.fingerprint, null, form(wanted)), { ok: `Areas saved: ${expected} actions allowed.` });
  assert.deepEqual(await stored(a.id), { content: "prepare", appearance: "read" });
  assert.equal((await rowOf(a.id)).grants, grantsBefore, "the exceptions are never touched");
  assert.equal((await listed(a.code)).length, expected, "what the screen counted is what the assistant gets");
  const line = await prisma.auditLog.findFirst({ where: { action: "mcp.areas.set" } });
  assert.equal(line?.actor, "etoile_nord@example.org");
  assert.match(line.target, /^Claude: \d+ allowed before, \d+ after; appearance=none>read, content=read>prepare$/);
  assert.equal(await MS.getApprovalMode(a.id), "direct", "the approval setting is untouched");
  // The same screen again: the fingerprint changed with the levels, the old one is refused.
  assert.deepEqual(await Mine.setMyAreaLevelsAction(a.id, s.fingerprint, null, form({ content: "read" })), { error: en["assistants.areas.screen.changed"] });
  // « Manage » needs its confirmation, here too.
  const s2 = await AR.ownAreaScreen(U.owner.id, a.id);
  assert.deepEqual(await Mine.setMyAreaLevelsAction(a.id, s2.fingerprint, null, form({ upkeep: "manage" })), { error: "Confirm the level Manage for Site upkeep, then save." });
  assert.ok((await Mine.setMyAreaLevelsAction(a.id, s2.fingerprint, null, form({ upkeep: "manage" }, "upkeep"))).ok);
  assert.equal((await stored(a.id)).upkeep, "manage");
});

test("the ceiling is the person: levels above what they hold are clipped on the server, « Always » is refused for an action they do not hold, a reserved one never", async () => {
  await POL.setPersonOverride(U.editor.id, "allow");
  const a = await byArea(U.editor, { upkeep: "read" });
  const s = await AR.ownAreaScreen(U.editor.id, a.id);
  const upkeep = s.rows.find((r) => r.area === "upkeep");
  assert.deepEqual([upkeep.max, upkeep.reason], ["read", "owner"]);
  as(U.editor);
  assert.ok((await Mine.setMyAreaLevelsAction(a.id, s.fingerprint, null, form({ upkeep: "manage", appearance: "manage" }, "upkeep,appearance"))).ok);
  const after = await stored(a.id);
  assert.equal(after.upkeep, "read", "never above what the editor may give");
  assert.equal(after.appearance, s.rows.find((r) => r.area === "appearance").max, "clipped to the ceiling");
  // « Always » on an action the editor does not hold: refused, said in their words.
  const s2 = await AR.ownAreaScreen(U.editor.id, a.id);
  const all = s2.tools.flatMap((x) => x.tools);
  const above = all.find((x) => x.blocked.always === "owner");
  assert.ok(above, "an action above the editor's rights");
  const grants = (await rowOf(a.id)).grants;
  assert.deepEqual(await Mine.setMyToolExceptionAction(a.id, above.name, above.fingerprint, "always"), { error: en["myai.areas.block.owner"] });
  assert.equal((await rowOf(a.id)).grants, grants);
  // A reserved action is never offered, even to the owner of the site.
  const mine = await byArea(U.owner, {}, "Owner's");
  const reserved = (await AR.ownAreaScreen(U.owner.id, mine.id)).tools.flatMap((x) => x.tools).find((x) => x.blocked.always === "reserved");
  assert.ok(reserved, "a reserved action is listed");
  as(U.owner);
  assert.deepEqual(await Mine.setMyToolExceptionAction(mine.id, reserved.name, reserved.fingerprint, "always"), { error: en["assistants.areas.tools.block.reserved"] });
  // « Never » is always possible: it only takes away; journal in the person's name.
  const some = all.find((x) => x.state === "area" && x.effect === "allowed");
  as(U.editor);
  assert.deepEqual(await Mine.setMyToolExceptionAction(a.id, some.name, some.fingerprint, "never"), { ok: tEn("assistants.areas.tools.done.never", { action: some.title }) });
  assert.equal(JSON.parse((await rowOf(a.id)).grants)[some.name], false);
  assert.equal((await prisma.auditLog.findFirst({ where: { action: "mcp.areas.exception" } })).actor, "lune_douce@example.org");
});

test("a person who may no longer have an AI access changes nothing (inert), and the page draws no control", async () => {
  const a = await byArea(U.admin, { content: "read" });
  const s = await AR.ownAreaScreen(U.admin.id, a.id);
  await POL.setPersonOverride(U.admin.id, "deny");
  as(U.admin);
  assert.deepEqual(await Mine.setMyAreaLevelsAction(a.id, s.fingerprint, null, form({ content: "prepare" })), { error: en["myai.areas.err.notAllowed"] });
  assert.deepEqual(await stored(a.id), { content: "read" });
  const out = await page(U.admin, a.id);
  assert.match(out, /data-testid="my-access-inert"/);
  assert.ok(!/data-testid="access-areas"/.test(out), "no control that does nothing (R33)");
  assert.equal(await AR.ownAreaEntry(U.admin.id, a.id), false, "no entry in the menu");
});

// ── R35: what each role sees ───────────────────────────────────────────────────────────────────────────────────────────

test("R35 matrix: the owner, an administrator, an editor and a custom role with one right (page visible or not, levels offered)", async () => {
  const offered = async (u, id) => Object.fromEntries((await AR.ownAreaScreen(u.id, id)).rows.map((r) => [r.area, r.max]));
  // The owner of the site: the card, the page, every level up to Manage.
  const ow = await byArea(U.owner, null, "O");
  assert.equal(await mayOwnAccess(U.owner.id), true);
  assert.ok(Object.values(await offered(U.owner, ow.id)).every((m) => m === "manage"));
  assert.match(await page(U.owner, ow.id), /data-testid="access-areas"/);
  // An administrator: the card, the page; Manage offered (an action reserved to the owner of the site stays refused by `canUse`, and never counted).
  const ad = await byArea(U.admin, null, "A");
  assert.equal(await mayOwnAccess(U.admin.id), true);
  assert.ok(Object.values(await offered(U.admin, ad.id)).every((m) => m === "manage"));
  assert.match(await page(U.admin, ad.id), /data-testid="access-areas"/);
  // An editor (no `core:ai.personal`): no card, no access, no page.
  assert.equal(await mayOwnAccess(U.editor.id), false);
  assert.equal(await html(await MyAccessesCard({ t: tEn, userId: U.editor.id, locale: "en" })), "");
  assert.deepEqual(await PA.createPersonalAccess(U.editor.id, { password: PASSWORD, level: "read", name: "E" }), { ok: false, reason: "not_allowed" });
  assert.equal(await page(U.editor, ow.id), "not-found");
  // An editor allowed by the Administration: the levels stop at what an editor holds.
  await POL.setPersonOverride(U.editor.id, "allow");
  const ed = await byArea(U.editor, null, "E");
  const edMax = await offered(U.editor, ed.id);
  assert.deepEqual([edMax.upkeep, edMax.appearance, edMax.content], ["read", "prepare", "manage"]);
  // A custom role with one right, `core:ai.personal`: the card and the page, and only what that person holds (nothing in Content).
  await singleRightPerson();
  assert.equal(await mayOwnAccess(U.custom.id), true);
  const cu = await byArea(U.custom, null, "C");
  const cuMax = await offered(U.custom, cu.id);
  assert.deepEqual([cuMax.content, cuMax.upkeep, cuMax.appearance], ["none", "read", "prepare"]);
  const cuPage = await page(U.custom, cu.id);
  assert.match(cuPage, /data-testid="area-level-content"[^>]*>[^]*?<option value="read" disabled=""/, "a level above the person's rights is disabled");
  assert.ok(cuPage.includes(`title="${en["myai.areas.limit.owner"]}"`), "with the reason in its title");
  // Each person sees only their own: the custom role does not open the administrator's access.
  assert.equal(await page(U.custom, ad.id), "not-found");
});

test("R35: a custom role whose one right is not `core:ai.personal` sees no card and no page", async () => {
  await singleRightPerson("core:entries.edit");
  assert.equal(await mayOwnAccess(U.custom.id), false);
  assert.equal(await html(await MyAccessesCard({ t: tEn, userId: U.custom.id, locale: "en" })), "");
});

// ── The old model and the conversion ─────────────────────────────────────────────────────────────────────────────────

test("conversion rule: the person converts their OWN access only when it keeps exactly the same rights; journal in their name", async () => {
  const old = await oldAccess(U.owner, "assistant", "Old");
  const before = await listed(old.code);
  const s = await AR.ownAreaScreen(U.owner.id, old.id);
  assert.equal(s.kind, "old");
  assert.equal(s.conversion.ok, true);
  assert.equal(await AR.ownAreaEntry(U.owner.id, old.id), true, "the menu offers « Set by area »");
  const card = await html(await MyAccessesCard({ t: tEn, userId: U.owner.id, locale: "en" }));
  assert.ok(card.includes(`href="/admin/account/ai/${old.id}"`) && card.includes(en["myai.areas.open"]));
  const preview = await page(U.owner, old.id, { convert: "1" });
  assert.match(preview, /data-testid="area-conversion-card"/);
  assert.match(preview, /data-testid="area-conversion-same"/);
  as(U.owner);
  const f = new FormData(); f.set("fingerprint", "stale");
  assert.deepEqual(await Mine.convertMyAccessAction(old.id, null, f), { error: en["assistants.areas.changed"] });
  f.set("fingerprint", s.conversion.fingerprint);
  assert.deepEqual(await Mine.convertMyAccessAction(old.id, null, f), { ok: en["assistants.areas.done"] });
  assert.notEqual((await rowOf(old.id)).categoryLevels, null);
  assert.deepEqual(await listed(old.code), before, "the same rights after");
  const line = await prisma.auditLog.findFirst({ where: { action: "mcp.areas.convert" } });
  assert.equal(line.actor, "etoile_nord@example.org");
  // Already converted: said done, nothing more written.
  assert.deepEqual(await Mine.convertMyAccessAction(old.id, null, f), { ok: en["assistants.areas.done"] });
  assert.equal(await prisma.auditLog.count({ where: { action: "mcp.areas.convert" } }), 1);
});

test("conversion rule: never for a legacy access nor for a key with full powers (their rights do not go through the boxes), never for an inert person", async () => {
  const legacy = await oldAccess(U.owner, "assistant", "Legacy");
  await prisma.apiToken.update({ where: { id: legacy.id }, data: { coarseCeiling: true } });
  const s = await AR.ownAreaScreen(U.owner.id, legacy.id);
  assert.deepEqual(s.conversion, { ok: false, reason: "coarse" });
  assert.equal(await AR.ownAreaEntry(U.owner.id, legacy.id), false);
  as(U.owner);
  const f = new FormData(); f.set("fingerprint", "x");
  assert.deepEqual(await Mine.convertMyAccessAction(legacy.id, null, f), { error: en["assistants.areas.kept.coarse"] });
  const powered = await oldAccess(U.owner, "assistant", "Powered");
  assert.equal(await FP.setPersonalKeyFullPowers(powered.id), true);
  assert.deepEqual((await AR.ownAreaScreen(U.owner.id, powered.id)).conversion, { ok: false, reason: "keyPowers" });
  assert.deepEqual(await Mine.convertMyAccessAction(powered.id, null, f), { error: en["assistants.areas.kept.keyPowers"] });
  // An administrator who may no longer have an access: nothing to convert.
  const adm = await oldAccess(U.admin, "assistant", "Adm");
  const fp = (await AR.ownAreaScreen(U.admin.id, adm.id)).conversion.fingerprint;
  await POL.setPersonOverride(U.admin.id, "deny");
  as(U.admin);
  f.set("fingerprint", fp);
  assert.deepEqual(await Mine.convertMyAccessAction(adm.id, null, f), { error: en["myai.areas.err.notAllowed"] });
  assert.equal((await rowOf(adm.id)).categoryLevels, null);
});

test("an access of the old model that is not converted is unchanged: same row, same tools, no entry in the menu, its level menu as before (snapshot)", async () => {
  const legacy = await oldAccess(U.owner, "read", "Lecteur");
  await prisma.apiToken.update({ where: { id: legacy.id }, data: { coarseCeiling: true } });
  const snap = async () => { const r = await rowOf(legacy.id); return { scope: r.scope, grants: r.grants, categoryLevels: r.categoryLevels, coarse: r.coarseCeiling, paused: r.pausedAt, tools: await listed(legacy.code) }; };
  const before = await snap();
  const card = await html(await MyAccessesCard({ t: tEn, userId: U.owner.id, locale: "en" }));
  await page(U.owner, legacy.id);
  await AR.ownAreaScreen(U.owner.id, legacy.id);
  assert.deepEqual(await snap(), before, "reading the screens writes nothing");
  const row = card.match(/<li[^>]*data-testid="my-access-row"[^]*?<\/li>/)[0];
  assert.ok(!row.includes("my-access-areas"), "no « Set by area » for an access that stays action by action");
  assert.ok(row.includes(en["myai.changeLevel"]) && row.includes(en["myai.level.read"]), "its level menu, as before");
  // A change of level keeps the old model (part 7), as before.
  assert.deepEqual(await PA.setOwnAccessLevel(U.owner.id, legacy.id, "assistant"), { ok: true, level: "assistant" });
  assert.equal((await rowOf(legacy.id)).categoryLevels, null);
  // Its page (opened by its address) says why it stays action by action, and offers nothing.
  const out = await page(U.owner, legacy.id);
  assert.match(out, /data-testid="area-conversion-kept"/);
  assert.ok(!/data-testid="(access-areas|area-conversion-card)"/.test(out));
});

// ── The page itself ───────────────────────────────────────────────────────────────────────────────────────────────────

test("the page (R1, R2, R4, R36): one title, one sentence, the starting points « Read everything », « Prepare », « Nothing », at most 5 visible fields, one save button", async () => {
  const a = await byArea(U.owner, null, "Claude");
  const out = await page(U.owner, a.id);
  assert.equal((out.match(/<h1/g) ?? []).length, 1);
  assert.match(out, /<h1[^>]*>Claude<\/h1>/);
  assert.ok(out.includes(en["myai.areas.intro"]));
  const starts = [...out.matchAll(/<input[^>]*name="start"[^>]*value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(starts, ["readAll", "prepare", "none"]);
  const visible = out.split(/<details/)[0];
  const selects = (visible.match(/<select/g) ?? []).length;
  assert.ok(selects + 1 <= 5, `${selects} level lists and the starting point`);
  // One save: the floating bar of the core form (it shows once something changed); no other submit button on the page.
  assert.match(fs.readFileSync("src/components/admin/AreaLevelsEditor.tsx", "utf8"), /<ActionForm action=\{action\} floating=\{floating\} submitLabel=\{labels\.save\}/);
  assert.equal((out.match(/type="submit"/g) ?? []).length, 0, "nothing to save before a change");
  assert.ok(!/data-testid="tool-exceptions"/.test(out), "the editor action by action only in advanced mode");
  // Advanced mode (or the « n exceptions » link): the editor action by action, with the person's own reasons.
  await prisma.user.update({ where: { id: U.owner.id }, data: { advanced: true } });
  const adv = await page(U.owner, a.id);
  assert.match(adv, /data-testid="tool-exceptions"/);
  assert.match(await page(U.owner, a.id, { tools: "exception" }), /data-testid="tool-exceptions"/);
  // The tab title names the access for its owner only.
  const { generateMetadata } = await import("../../src/app/admin/(panel)/account/ai/[id]/page.tsx");
  as(U.owner);
  assert.match((await generateMetadata({ params: Promise.resolve({ id: a.id }) })).title.absolute, /^Claude, my AI accesses/);
  as(U.admin);
  assert.ok(!(await generateMetadata({ params: Promise.resolve({ id: a.id }) })).title.absolute.includes("Claude"));
});

test("texts of the personal page: FR/EN parity, no forbidden word, tone, short labels, « Domaine » / « Area » only, the Administration named where it can help (R35)", async () => {
  const { forbiddenWords, toneProblems, labelProblems, HELP_INLINE_MAX } = await import("../../testsupport/ergonomics.mjs");
  const keys = Object.keys(fr).filter((k) => k.startsWith("myai.areas.")).sort();
  assert.deepEqual(Object.keys(en).filter((k) => k.startsWith("myai.areas.")).sort(), keys);
  assert.ok(keys.length >= 9, `${keys.length}`);
  const vars = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  for (const [lang, d] of [["fr", fr], ["en", en]]) for (const k of keys) {
    assert.equal(vars(d[k]), vars(fr[k]), `${lang} ${k}: variables`);
    assert.deepEqual(forbiddenWords(d[k], "core"), [], `${lang} ${k}: forbidden word`);
    assert.deepEqual(toneProblems(d[k], lang), [], `${lang} ${k}: tone`);
    if (/\.(open|tab)$/.test(k)) assert.deepEqual(labelProblems(d[k].replace("{name}", "Claude")), [], `${lang} ${k}: label`);
    if (/\.limit\.owner$/.test(k)) assert.ok(d[k].length <= HELP_INLINE_MAX, `${lang} ${k}: short`);
    assert.ok(!/thème|catégorie/i.test(d[k]) && !/\b(theme|category)\b/i.test(d[k]), `${lang} ${k}`);
  }
  assert.match(fr["myai.areas.block.pending"], /Administration/);
  assert.match(en["myai.areas.block.pending"], /Administration/);
  assert.equal(fr["myai.areas.open"], fr["assistants.areas.card.title"], "the same words as the page of an access (R12)");
});

test("one code for both pages: the personal page builds its screens with the views of the page of an access, and both write through mcpAreaWrites", () => {
  const mine = fs.readFileSync("src/app/admin/(panel)/account/ai/[id]/page.tsx", "utf8");
  const theirs = fs.readFileSync("src/app/admin/(panel)/assistants/[id]/page.tsx", "utf8");
  for (const src of [mine, theirs]) assert.match(src, /areaEditorView\(/);
  assert.match(mine, /toolEditorView\(/);
  assert.ok(!/areaCount\(|newlyManaged\(|startingRowLevels\(/.test(mine), "no copy of the row views");
  const service = fs.readFileSync("src/core/personalAi/areas.ts", "utf8");
  const admin = fs.readFileSync("src/app/admin/(panel)/assistants/actions.ts", "utf8");
  for (const src of [service, admin]) assert.match(src, /writeAreaLevels\(/);
  assert.ok(!/saveAreaLevelsIfUnchanged|saveGrantsIfUnchanged|convertTokenToAreas/.test(service + admin), "the writes are in one place");
  // The owner of the query is the session, never the form.
  assert.match(service, /ownerId: String\(userId \?\? ""\)/);
  assert.match(fs.readFileSync("src/app/admin/(panel)/account/actions.ts", "utf8"), /setOwnAreaLevels\(user\.id,/);
});
