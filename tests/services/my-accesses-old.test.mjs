import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { useTestDb } from "../helpers/db.mjs";
import { accessOfKind, approvalTable, CLOSED_FOR_OLD_ACCESS, expectedAfterClosingOldAct, people, signedIn } from "../helpers/approvalTable.mjs";
import { cardOf, controlsOf, myAccessInventory, rowOf } from "../helpers/myAccessInventory.mjs";

// My account › My AI accesses says that an OLDER access acts without asking (it ignores the site switch), and offers the way back to "ask first". Nothing else changes: no right, no
// reach, no control lost, none added for anyone else, and never a way to turn "act" on. Real cards, real server actions, real database; the session is chosen by the test.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const PANEL = "../../src/app/admin/(panel)";
const S = await import("@/core/maintenance/settings");
const AP = await import("@/core/maintenance/approval");
const POL = await import("@/core/personalAi/policy");
const FP = await import("@/core/services/mcp/fullPowers");
const { NotFoundError } = await import("next/navigation");
const { setMyAccessApprovalAction } = await import(`${PANEL}/account/actions.ts`);
const { default: AccessPage } = await import(`${PANEL}/account/ai/[id]/page.tsx`);
const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));

let U;
beforeEach(async () => { await db.reset(); U = null; });
after(() => { globalThis.curiosaTestSession = null; return db.close(); });

const ENTRY = `button | ${en["myai.old.askFirst"]} progress.working | `;
const PILL = /data-testid="my-access-acts-alone"/;
const sheet = async (user, id) => {
  signedIn(user);
  try { return renderToStaticMarkup(await AccessPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) })); } catch (e) { if (e instanceof NotFoundError) return "not-found"; throw e; }
};
const oldActing = async (holder, name = "Nuit") => { const id = await accessOfKind(db, "legacy", holder, name); await S.setApprovalMode(id, "direct"); return id; };

test("INVENTORY by person, access and switch: every control of before is there, in the same order; the only addition is the menu entry of an older access that acts alone", async () => {
  const before = JSON.parse(fs.readFileSync("tests/fixtures/my-accesses-before.json", "utf8"));
  const now = await myAccessInventory(db);
  assert.deepEqual(Object.keys(now), Object.keys(before));
  assert.equal(Object.keys(before).length, 16, "8 people x the switch");
  let added = 0;
  for (const [cell, was] of Object.entries(before)) {
    assert.deepEqual(now[cell].around, was.around, cell);
    assert.deepEqual(Object.keys(now[cell].rows), Object.keys(was.rows), cell);
    for (const [name, row] of Object.entries(was.rows)) {
      const seen = now[cell].rows[name];
      const acting = name.startsWith("legacy direct") && !cell.startsWith("lost the right");
      assert.equal(seen.controls.filter((c) => c === ENTRY).length, acting ? 1 : 0, `${cell} | ${name}`);
      assert.deepEqual({ ...seen, controls: seen.controls.filter((c) => c !== ENTRY) }, row, `${cell} | ${name}`);
      added += acting ? 1 : 0;
    }
  }
  assert.equal(added, 5 * 2 * 2, "5 people with an older access, active or paused, switch on or off");
});

test("the state shown is the one a run reads, for every kind of access x stored choice x switch: the pill for an older access that acts, the choice for a personal key, never both", async () => {
  U = await people(db);
  for (const kind of ["legacy", "personal", "personal_full_powers", "oauth"]) for (const on of [false, true]) for (const stored of ["human", "direct"]) {
    const what = `${kind} ${on} ${stored}`;
    await POL.setPersonalPolicy({ allowDirect: on });
    const name = kind === "oauth" ? `o${on ? 1 : 0}${stored}` : what;
    const id = await accessOfKind(db, kind, U.admin, name);
    await S.setApprovalMode(id, stored);
    const { strict, mode } = await AP.approvalContext(id);
    const row = kind === "oauth" ? (await cardOf(U.admin)).match(new RegExp(`<li[^>]*data-kind="connection"[^]*?</li>`))[0] : rowOf(await cardOf(U.admin), name);
    assert.equal(PILL.test(row), kind === "legacy" && stored === "direct", what);
    assert.equal(PILL.test(row), !strict && mode === "direct", what);
    const choice = row.match(/aria-checked="true"[^>]*data-value="(\w+)"/)?.[1];
    assert.equal(choice, kind.startsWith("personal") && on ? mode : undefined, what);
    await db.prisma.apiToken.update({ where: { id }, data: { revokedAt: new Date() } });
  }
});

test("the pill is a shape and words, with the reach in the « ? » of the row in both languages; the row can be found by it", async () => {
  U = await people(db);
  const id = await oldActing(U.admin);
  for (const [locale, dict] of [["en", en], ["fr", fr]]) {
    const row = rowOf(await cardOf(U.admin, locale), "Nuit").replace(/&#x27;/g, "'");
    assert.match(row, new RegExp(`my-access-acts-alone"[^>]*><span aria-hidden="true" data-pill-glyph="warn"[^>]*>▲</span>${dict["assistants.approval.act"]}</span>`));
    assert.ok(row.includes(`${dict["myai.ceiling"]}\n${dict["myai.old.actsWhy"]}`), "added to what the « ? » said before");
    assert.match(row, /data-search="[^"]*(acts without asking|agit sans demander)/);
  }
  // Under full powers, the usual words (« every request waits ») would be false here; they come back with "ask first".
  await FP.setFullPowers(id, true);
  const usual = en["myai.fullpowers.why"].slice(-60), old = en["myai.old.powersWhy"];
  let row = rowOf(await cardOf(U.admin), "Nuit");
  assert.ok(row.includes(old) && !row.includes(usual));
  // (390 px) one state pill, not two: the row says « acts without asking » and its « ? » also says that every power is held.
  assert.ok(PILL.test(row) && !/data-testid="my-access-fullpowers"/.test(row), "one pill when it acts alone");
  assert.ok(row.includes(en["myai.old.actsWhy"]), "and the « ? » says what it can do");
  await S.setApprovalMode(id, "human");
  row = rowOf(await cardOf(U.admin), "Nuit");
  assert.ok(row.includes(usual) && !PILL.test(row));
  assert.match(row, /data-testid="my-access-fullpowers"/, "asking first: the full powers pill is back");
});

test("the page of the access says the same state, for the person it belongs to only", async () => {
  U = await people(db);
  const id = await oldActing(U.admin);
  for (const allowDirect of [false, true]) { await POL.setPersonalPolicy({ allowDirect }); assert.match(await sheet(U.admin, id), PILL); }
  assert.equal(await sheet(U.owner, id), "not-found");
  await S.setApprovalMode(id, "human");
  assert.doesNotMatch(await sheet(U.admin, id), PILL);
  const own = await accessOfKind(db, "personal", U.admin, "Matin");
  await S.setApprovalMode(own, "direct");
  assert.doesNotMatch(await sheet(U.admin, own), PILL);
  await S.setApprovalMode(id, "direct");
  await POL.setPersonOverride(U.admin.id, "deny");
  assert.doesNotMatch(await sheet(U.admin, id), PILL, "it does nothing any more");
});

test("the card never offers « act » for an older access: no choice, no word for it, and the entry can only send « human »", async () => {
  U = await people(db);
  await POL.setPersonalPolicy({ allowDirect: true });
  const id = await oldActing(U.admin);
  for (const mode of ["direct", "human"]) {
    await S.setApprovalMode(id, mode);
    const row = rowOf(await cardOf(U.admin), "Nuit");
    assert.doesNotMatch(row, /role="radio|data-value="direct"|data-testid="approval-choice"/, mode);
    assert.ok(!controlsOf(row).some((c) => c.includes(en["myai.approval.act"])), mode);
  }
  const src = fs.readFileSync("src/components/admin/MyAccesses.tsx", "utf8");
  const calls = [...src.matchAll(/setApproval\(row\.id, ([^)]+)\)/g)].map((m) => m[1]);
  assert.deepEqual(calls, ['"human"', "mode"], "the menu entry, then the choice of a personal key (drawn only with `row.approval`)");
  assert.match(src, /\{row\.approval && setApproval && <ApprovalChoice[^\n]*setApproval\(row\.id, mode\)/);
});

test("back to « ask first »: accepted for the person it belongs to (switch on or off, paused too), written in the journal, refused for anyone else, the owner of the site included", async () => {
  U = await people(db);
  for (const [allowDirect, paused] of [[false, false], [true, false], [false, true]]) {
    await POL.setPersonalPolicy({ allowDirect });
    const name = `Nuit ${allowDirect} ${paused}`;
    const id = await oldActing(U.admin, name);
    if (paused) await db.prisma.apiToken.update({ where: { id }, data: { pausedAt: new Date() } });
    for (const who of ["owner", "coordinator", "editor"]) {
      signedIn(U[who]);
      assert.deepEqual(await setMyAccessApprovalAction(id, "human"), { error: (await tr())("myai.error.missing") }, who);
    }
    signedIn(null);
    await assert.rejects(async () => setMyAccessApprovalAction(id, "human"));
    assert.equal((await AP.approvalContext(id)).mode, "direct");
    signedIn(U.admin);
    assert.deepEqual(await setMyAccessApprovalAction(id, "human"), { ok: true });
    assert.equal((await AP.approvalContext(id)).mode, "human");
    const lines = await db.prisma.auditLog.findMany({ where: { action: "mcp.personal.approval" } });
    assert.match(lines.at(-1).target, new RegExp(`camille: ${name} now asks first`));
    const row = rowOf(await cardOf(U.admin), name);
    assert.ok(!PILL.test(row) && !controlsOf(row).includes(ENTRY), "the pill and the entry go away");
  }
});

test("what is drawn is accepted: a person who may no longer have an access sees neither the pill nor the entry, even on a paused access, because the server refuses them", async () => {
  U = await people(db);
  const id = await oldActing(U.admin);
  await db.prisma.apiToken.update({ where: { id }, data: { pausedAt: new Date() } });
  await POL.setPersonOverride(U.admin.id, "deny");
  const row = rowOf(await cardOf(U.admin), "Nuit");
  assert.match(row, /data-state="paused"/);
  assert.ok(!PILL.test(row) && !controlsOf(row).includes(ENTRY));
  signedIn(U.admin);
  assert.ok("error" in (await setMyAccessApprovalAction(id, "human")));
});

test("NO RIGHT CHANGED: the table of decisions and writes is the one of dev", async () => {
  const before = JSON.parse(fs.readFileSync("tests/fixtures/approval-decisions.json", "utf8"));
  assert.deepEqual([Object.keys(before.decisions).length, Object.keys(before.setters).length], [28, 112]);
  const now = await approvalTable(db);
  // The one change of rights is T-161 (an older access cannot be moved to "act" by its person): exactly these two writes, nothing else.
  assert.deepEqual(now, expectedAfterClosingOldAct(before));
  assert.deepEqual(Object.keys(now.setters).filter((k) => JSON.stringify(now.setters[k]) !== JSON.stringify(before.setters[k])).sort(), [...CLOSED_FOR_OLD_ACCESS].sort());
});

async function tr() { return (await (await import("@/core/i18n/request")).getAdminTranslator(null)).t; }
