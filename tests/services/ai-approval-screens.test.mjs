import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { useTestDb } from "../helpers/db.mjs";
import { accessOfKind, approvalTable, CLOSED_FOR_OLD_ACCESS, expectedAfterClosingOldAct, people, signedIn } from "../helpers/approvalTable.mjs";

// The screens of "ask me first / act without asking": the list of Admin > AI assistants shows every access whoever it belongs to (one list since ADR 0013: the choice itself is on the page of each access), the page of an access offers the choice to
// the person it belongs to, the texts say what the setting does, and the site switch says that it is off. NO RIGHT CHANGES: the first test compares every decision and every
// write with the table computed on dev before the change. Real pages, real server actions, real database; the session is chosen by the test.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const PANEL = "../../src/app/admin/(panel)";
const POL = await import("@/core/personalAi/policy");
const S = await import("@/core/maintenance/settings");
const PA = await import("@/core/personalAi/service");
const FP = await import("@/core/services/mcp/fullPowers");
const V = await import("@/core/personalAi/approvalView").catch(() => null); // absent before the change
const { getAdminTranslator } = await import("@/core/i18n/request");
const { setApprovalAction } = await import(`${PANEL}/assistants/requestsActions.ts`);
const { setMyAccessApprovalAction } = await import(`${PANEL}/account/actions.ts`);
const { AssistantList } = await import(`${PANEL}/assistants/AssistantList.tsx`);
const { default: AccessPage } = await import(`${PANEL}/assistants/[id]/page.tsx`);
const { MyAccessesCard } = await import(`${PANEL}/account/MyAccessesCard.tsx`);
const { areaEditorView } = await import(`${PANEL}/assistants/areaViews.tsx`);

let U;
beforeEach(async () => { await db.reset(); PA.resetPersonalPasswordLimits(); U = null; });
after(() => { globalThis.curiosaTestSession = null; return db.close(); });

const tr = async (locale) => (await getAdminTranslator(locale)).t;
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const list = async (viewer, locale = "en") => renderToStaticMarkup(await AssistantList({ t: await tr(locale), viewerId: viewer.id, owner: viewer === U.owner }));
const rowsOf = (html) => html.match(/<tr[^>]*data-testid="assistant-row"[^]*?<\/tr>/g) ?? [];
const rowOf = (html, name) => rowsOf(html).find((r) => text(r).startsWith(name));
const sheet = async (viewer, id) => { signedIn(viewer); return renderToStaticMarkup(await AccessPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) })); };
const card = (html) => html.match(/<section[^>]*data-testid="maintenance-approval"[^]*?<\/section>/)?.[0] ?? "";
const switchTo = (allowDirect) => POL.setPersonalPolicy({ allowDirect });
const mode = (row) => row.match(/data-mode="(\w+)"/)[1];
const controlOf = async (viewer, name) => (await V.approvalView(viewer.id, await db.prisma.apiToken.findFirst({ where: { name: { startsWith: name } } }))).control;
const checked = (html) => html.match(/aria-checked="true"[^>]*data-value="(\w+)"/)?.[1];

test("NO RIGHT CHANGED: every decision (access x action x setting x site switch) and every write (who x access x screen) is the one of dev before this change", async () => {
  const before = JSON.parse(fs.readFileSync("tests/fixtures/approval-decisions.json", "utf8"));
  const now = await approvalTable(db);
  assert.equal(Object.keys(before.decisions).length, 28);
  assert.equal(Object.keys(before.setters).length, 112);
  // The one change of rights is T-161 (an older access cannot be moved to "act" by its person): exactly these two writes, nothing else.
  assert.deepEqual(now, expectedAfterClosingOldAct(before));
  assert.deepEqual(Object.keys(now.setters).filter((k) => JSON.stringify(now.setters[k]) !== JSON.stringify(before.setters[k])).sort(), [...CLOSED_FOR_OLD_ACCESS].sort());
});

test("the list shows every access that is not removed, whoever it belongs to, with the name of the person and the setting that applies", async () => {
  U = await people(db);
  await switchTo(true);
  await accessOfKind(db, "personal", U.owner, "Matin");
  const theirs = await accessOfKind(db, "personal", U.coordinator, "Atelier");
  const old = await accessOfKind(db, "legacy", U.owner, "Nuit");
  await accessOfKind(db, "oauth", U.owner, "oauthone");
  await accessOfKind(db, "independent", U.owner, "Seul");
  await accessOfKind(db, "personal_revoked", U.owner, "Retiré");
  await S.setApprovalMode(old, "direct");
  await S.setApprovalMode(theirs, "direct");
  const html = await list(U.owner);
  const rows = rowsOf(html);
  assert.equal(rows.length, 5, "all but the removed one");
  assert.ok(!text(html).includes("Retiré"));
  assert.equal(await controlOf(U.owner, "Matin"), "own");
  assert.match(text(rowOf(html, "Matin")), /etoile_nord/);
  assert.equal(mode(rowOf(html, "Matin")), "human");
  assert.equal(await controlOf(U.owner, "Nuit"), "admin");
  assert.equal(mode(rowOf(html, "Nuit")), "direct");
  assert.equal(await controlOf(U.owner, "Seul"), "admin");
  assert.match(text(rowOf(html, "Seul")), /No owner/);
  const other = rowOf(html, "Atelier");
  assert.equal(await controlOf(U.owner, "Atelier"), "read");
  assert.match(text(other), /lune_douce.*Acts without asking/);
  assert.doesNotMatch(html, /role="radiogroup"/, "the list shows the state; the choice is on the page of the access");
  const connection = rowOf(html, "claude.ai");
  assert.match(text(connection), /Asks first/);
  assert.doesNotMatch(text(html), /No Maintenance assistant/);
  // for the person of the other key, what may be chosen follows the viewer
  assert.equal(await controlOf(U.coordinator, "Atelier"), "own");
  assert.equal(await controlOf(U.coordinator, "Matin"), "read");
  assert.equal(await controlOf(U.coordinator, "Nuit"), "admin", "may still be put back on asking first");
  assert.equal(await controlOf(U.coordinator, "Seul"), "read", "cannot be raised by this person: no choice that the server refuses");
});

test("the list: levels by area count, an access with no upkeep action and an ended connection are in it too (the one list), a pause or a person who lost the right is shown and never offers a choice that is refused", async () => {
  U = await people(db);
  await switchTo(true);
  const { createToken, findTokenId } = await import("@/core/services/mcp/tokens");
  const byArea = await findTokenId(await createToken("Par domaine", "write", U.owner.email, { ownerId: U.owner.id, categoryLevels: { upkeep: "read" } }));
  await createToken("Contenu seul", "write", U.owner.email, { ownerId: U.owner.id, categoryLevels: { content: "prepare" } });
  assert.notEqual((await db.prisma.apiToken.findUnique({ where: { id: byArea } })).categoryLevels, null);
  const paused = await accessOfKind(db, "personal", U.owner, "Pause");
  await db.prisma.apiToken.update({ where: { id: paused }, data: { pausedAt: new Date() } });
  await accessOfKind(db, "personal", U.coordinator, "Perdu");
  await db.prisma.user.update({ where: { id: U.coordinator.id }, data: { personalAi: "deny" } });
  await accessOfKind(db, "oauth", U.owner, "ended");
  await db.prisma.oAuthGrant.updateMany({ data: { absoluteExpiresAt: new Date(Date.now() - 1000) } });
  const html = await list(U.owner);
  assert.deepEqual(rowsOf(html).map((r) => text(r).split(" ")[0]).sort(), ["Contenu", "Par", "Pause", "Perdu", "claude.ai"]);
  assert.match(text(rowOf(html, "claude.ai")), /Expired/);
  assert.match(text(rowOf(html, "Par domaine")), /No risky action/);
  assert.match(text(rowOf(html, "Pause")), /Paused/);
  assert.match(text(rowOf(html, "Perdu")), /Stopped/);
  const own = await V.approvalView(U.coordinator.id, await db.prisma.apiToken.findFirst({ where: { name: "Perdu" } }));
  assert.equal(own.control, "read");
});

test("the page of an access: the person it belongs to gets the choice of their account page; anyone else, the owner of the site included, reads the state and who chooses", async () => {
  U = await people(db);
  await switchTo(true);
  const id = await accessOfKind(db, "personal", U.coordinator, "Atelier");
  const own = card(await sheet(U.coordinator, id));
  assert.match(own, /role="radiogroup"/);
  assert.match(text(own), /Changes to the site settings, menu and home page/);
  assert.equal(checked(own), "human");
  const seen = card(await sheet(U.owner, id));
  assert.doesNotMatch(seen, /role="radio/);
  assert.match(text(seen), /Its requests wait for your approval\. lune_douce makes this choice in My account › My AI accesses\./);
  // visible at once: not inside a folded section of the rights editor
  const html = await sheet(U.coordinator, id);
  const before = html.slice(0, html.indexOf('data-testid="maintenance-approval"'));
  assert.equal((before.match(/<details/g) ?? []).length, (before.match(/<\/details>/g) ?? []).length);
  // under full powers too, once
  await FP.setPersonalKeyFullPowers(id);
  const full = await sheet(U.coordinator, id);
  assert.equal((full.match(/role="radiogroup" aria-labelledby/g) ?? []).length, 1);
  // a connection always asks, for its own person too; a removed access has no setting
  const oauth = await accessOfKind(db, "oauth", U.coordinator, "oauthtwo");
  const c = card(await sheet(U.coordinator, oauth));
  assert.match(text(c), /A connection always asks first\./);
  assert.doesNotMatch(c, /role="radio/);
  assert.equal(card(await sheet(U.owner, await accessOfKind(db, "personal_revoked", U.coordinator, "Retiré"))), "");
  // a legacy access keeps its choice, with the words of what it covers (also under full powers)
  const old = await accessOfKind(db, "legacy", U.owner, "Nuit");
  await FP.setFullPowers(old, true);
  const l = card(await sheet(U.owner, old));
  assert.match(l, /role="radiogroup"/);
  assert.match(text(l), /Updates, uninstalls and deletions wait for your approval/);
});

test("the new door has the same locks: the choice drawn on the page is the action of the account page, refused for anyone but the person, with the switch off, for a connection and when the person lost the right", async () => {
  U = await people(db);
  const src = fs.readFileSync("src/app/admin/(panel)/assistants/ApprovalSetting.tsx", "utf8");
  assert.match(src, /view\.control === "own"\) return <ApprovalChoice current=\{view\.mode\} onChange=\{setMyAccessApprovalAction\.bind\(null, id\)\}/);
  const id = await accessOfKind(db, "personal", U.coordinator, "Atelier");
  const mode = () => S.getApprovalMode(id);
  const { t } = await getAdminTranslator(null);
  signedIn(U.coordinator);
  assert.deepEqual(await setMyAccessApprovalAction(id, "direct"), { error: t("myai.approval.err.off") });
  await switchTo(true);
  for (const who of ["owner", "admin", "editor"]) {
    signedIn(U[who]);
    assert.deepEqual(await setMyAccessApprovalAction(id, "direct"), { error: t("myai.error.missing") }, who);
    await assert.rejects(async () => setApprovalAction(id, "direct"), undefined, who);
    assert.equal(await mode(), "human", who);
  }
  signedIn(null);
  await assert.rejects(async () => setMyAccessApprovalAction(id, "direct"));
  signedIn(U.coordinator);
  await assert.rejects(async () => setApprovalAction(id, "direct"), /Only the person this access belongs to/);
  assert.equal(await mode(), "human");
  assert.deepEqual(await setMyAccessApprovalAction(id, "direct"), { ok: true });
  assert.equal(await mode(), "direct");
  const line = (await db.prisma.auditLog.findMany({ where: { action: "mcp.personal.approval" } })).at(-1);
  assert.match(line.target, /lune_douce: Atelier now acts without asking/);
  const oauth = await accessOfKind(db, "oauth", U.coordinator, "oauthtwo");
  assert.deepEqual(await setMyAccessApprovalAction(oauth, "direct"), { error: t("myai.approval.err.oauth") });
  await db.prisma.user.update({ where: { id: U.coordinator.id }, data: { personalAi: "deny" } });
  assert.deepEqual(await setMyAccessApprovalAction(id, "human"), { error: t("myai.error.notAllowed") });
});

test("what is drawn never promises what the server refuses: for every kind of access, viewer and switch, a choice is offered only when the action behind it accepts", async () => {
  U = await people(db);
  const { setters } = JSON.parse(fs.readFileSync("tests/fixtures/approval-decisions.json", "utf8"));
  for (const kind of ["independent", "legacy", "personal", "personal_full_powers", "oauth"]) for (const on of [false, true]) {
    await switchTo(on);
    const id = await accessOfKind(db, kind, U.coordinator, `${kind} ${on ? "d" : "c"}`);
    const row = await db.prisma.apiToken.findUnique({ where: { id } });
    for (const who of ["owner", "coordinator"]) {
      const { control } = await V.approvalView(U[who].id, row);
      const accepts = (door) => setters[`${kind} of the coordinator | switch ${on ? "on" : "off"} | ${who} | ${door}`].includes("direct");
      const strict = kind.startsWith("personal") || kind === "oauth";
      assert.equal(control, strict ? (accepts("account") ? "own" : "read") : accepts("assistants") ? "admin" : "read", `${kind} ${on} ${who}`);
    }
  }
});

test("the text of \"Manage\" says what the setting does for this kind of access: a personal key never announces immediate updates", async () => {
  const catalogue = (t, approval) => areaEditorView(t, [], { scope: "write", approval, limitText: {}, toolWords: () => "" }).labels.manageApproval;
  const en = await tr("en"), fr = await tr("fr");
  const personal = catalogue(en, { strict: true, mode: "direct" });
  assert.match(personal, /site settings, the menu and the home page change right away/);
  assert.match(personal, /All other requests wait for your approval/);
  assert.doesNotMatch(personal, /[Uu]pdates|[Uu]ninstall|publish/);
  assert.match(catalogue(fr, { strict: true, mode: "direct" }), /Toutes les autres demandes attendent votre accord/);
  assert.match(catalogue(en, { strict: false, mode: "direct" }), /Updates, uninstalls, look changes, publishing and deletions are done right away/, "a legacy access");
  for (const strict of [true, false]) assert.match(catalogue(en, { strict, mode: "human" }), /The other requests wait for your approval too/);
  // every field that `site_settings_set` accepts is named
  const { SITE_SETTINGS_INPUT } = await import("@/core/maintenance/siteSettings");
  const words = { name: "name", tagline: "tagline", presentation: "presentation", contactEmail: "contact e-mail", logos: "logos", animations: "animations", backgroundSound: "background sound" };
  for (const field of Object.keys(SITE_SETTINGS_INPUT.properties)) assert.ok(words[field] && personal.includes(words[field]), field);
  // the account page reads the mode that applies (a "direct" left from before does nothing while the switch is off)
  assert.match(fs.readFileSync("src/app/admin/(panel)/account/ai/[id]/page.tsx", "utf8"), /const approval = await approvalContext\(row\.id\)/);
});

test("the site switch off is said in one line where the choice is looked for, with the way to turn it on: a link for the owner of the site, a name for anyone else", async () => {
  U = await people(db);
  await switchTo(false);
  const a = await accessOfKind(db, "personal", U.owner, "Matin"), b = await accessOfKind(db, "personal", U.coordinator, "Atelier");
  const off = (html) => html.match(/<p[^>]*data-testid="act-alone-off"[^]*?<\/p>/g) ?? [];
  const account = async (u) => renderToStaticMarkup(await MyAccessesCard({ t: await tr("en"), userId: u.id, locale: "en" }));
  for (const html of [await sheet(U.owner, a), await account(U.owner)]) {
    assert.equal(off(html).length, 1);
    assert.match(off(html)[0], /Acting without asking is off for personal accesses\./);
    assert.match(off(html)[0], /href="\/admin\/assistants#act-alone"/);
  }
  for (const html of [await sheet(U.coordinator, b), await account(U.coordinator), await list(U.coordinator)]) {
    assert.equal(off(html).length, 1);
    assert.match(text(off(html)[0]), /Ask etoile_nord to turn it on\./);
    assert.doesNotMatch(off(html)[0], /href=/, "R35: no link to a switch this person cannot use");
  }
  const ownerList = await list(U.owner);
  assert.match(ownerList, /id="act-alone"[^]*data-testid="act-alone-switch"[^]*data-testid="act-alone-off"/, "the line sits under the switch itself");
  await switchTo(true);
  for (const html of [await sheet(U.owner, a), await account(U.owner), await list(U.owner), await list(U.coordinator)]) assert.equal(off(html).length, 0);
});
