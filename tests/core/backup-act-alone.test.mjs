import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import bcrypt from "bcryptjs";
import { useTestDb, settleBackground } from "../helpers/db.mjs";
import { accessOfKind, people } from "../helpers/approvalTable.mjs";

// ADR 0013, step 3d (fourth lock): a restore leaves the switch "act without asking" OFF, like the OAuth switch, whatever the backup says. The stored choices are restored as they were.
// Real database, real backup file, real restore.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const B = await import("@/core/backup/export");
const Rs = await import("@/core/backup/restore");
const SV = await import("@/core/personalAi/approvalService");
const AP = await import("@/core/maintenance/approval");
const POL = await import("@/core/personalAi/policy");
const DIR = await import("@/core/personalAi/direct");
const { setSetting } = await import("@/core/settings");
const { oauthSwitchedOn, setOAuthEnabled } = await import("@/core/services/mcp/oauthSwitch");

const PW = "a-solid-backup-password", FAST = 1000;
const PASSWORD = "correct horse 12", HASH = bcrypt.hashSync(PASSWORD, 4);
let U;
beforeEach(async () => {
  await db.reset(); U = await people(db);
  await db.prisma.user.update({ where: { id: U.owner.id }, data: { passwordHash: HASH } });
  await setSetting("setup.completed", true);
});
after(() => db.close());

const on = async () => assert.deepEqual(await DIR.turnActWithoutAskingOn(U.owner.id, PASSWORD), { ok: true });
const isOn = async () => (await POL.getPersonalPolicy()).allowDirect;
const mode = async (id) => (await AP.approvalContext(id)).mode;
const raw = async (key) => (await db.prisma.setting.findUnique({ where: { key_locale: { key, locale: "" } } }))?.value;
const lines = async () => (await db.prisma.auditLog.findMany({ where: { action: "mcp.personal.policy" }, orderBy: { createdAt: "asc" } })).map((l) => [l.actor, l.target]);
const backup = async () => { const made = await B.createBackup(PW, { iterations: FAST }); const opened = Rs.openBackup(made.buffer, PW, FAST); assert.ok(opened.ok); return opened.backup; };
const restore = async (b) => { const r = await Rs.applyRestore(b, { confirmCustom: [], actor: U.owner.email }); await settleBackground(); return r; };
const LINE = "the restore of a backup turned off acting without asking; personal accesses ask first until the owner allows it again";

test("backup made with the switch on and an \"act\" stored: after the restore the switch is off, the choice is still stored, the access asks first, and so it does when the switch is turned on again", async () => {
  const id = await accessOfKind(db, "personal", U.admin, "Matin");
  await on();
  assert.deepEqual(await SV.setOwnPersonalApproval(U.admin.id, id, "direct"), { ok: true });
  await setOAuthEnabled(true);
  assert.equal(await mode(id), "direct");
  const made = await backup(), choices = await raw("maintenance.approval");
  await DIR.turnActWithoutAskingOff(U.owner.id);
  await db.prisma.auditLog.deleteMany({});

  const report = await restore(made);
  assert.equal(report.ok, true);
  assert.deepEqual(report.report.failed, []);
  assert.equal(await isOn(), false, "the switch of the backup is not put back");
  assert.equal(await raw("maintenance.approval"), choices, "the stored choices are those of the backup, to the letter");
  assert.deepEqual(await SV.getApprovalModes(), { [id]: "direct" });
  assert.equal(await mode(id), "human", "the access asks first");
  assert.deepEqual(await lines(), [[U.owner.email, LINE]], "one line in the journal, with the person who restored");
  assert.equal(await oauthSwitchedOn(), false, "the OAuth switch is off after a restore, as before");

  await on();
  assert.equal(await mode(id), "human", "turning the switch on again brings nothing back");
  assert.deepEqual(await SV.getApprovalModes(), {});
});

test("the switch of the backup is never in force: at the first moment the restored settings can be read, it is already off", async () => {
  await on();
  const made = await backup();
  const real = db.prisma.$transaction, seen = [];
  db.prisma.$transaction = async (...args) => { const r = await real.apply(db.prisma, args); seen.push(await isOn()); return r; };
  await db.prisma.setting.deleteMany({ where: { key: POL.PERSONAL_POLICY_KEY } });
  try { assert.equal((await restore(made)).ok, true); } finally { db.prisma.$transaction = real; }
  assert.ok(seen.length > 0);
  assert.ok(seen.every((v) => v === false), JSON.stringify(seen));
});

test("a site whose switch is on now also ends with it off when the backup had it on", async () => {
  await on();
  const made = await backup();
  assert.equal((await restore(made)).ok, true);
  assert.equal(await isOn(), false);
  assert.equal((await lines()).filter(([, t]) => t === LINE).length, 1);
});

test("backup made with the switch off (never set, or turned off): the setting is restored as it was, no line in the journal", async () => {
  const never = await backup();
  assert.equal((await restore(never)).ok, true);
  assert.equal(await raw(POL.PERSONAL_POLICY_KEY), undefined, "nothing is created");
  await on(); await DIR.turnActWithoutAskingOff(U.owner.id);
  const off = await backup(), value = await raw(POL.PERSONAL_POLICY_KEY);
  await db.prisma.auditLog.deleteMany({});
  assert.equal((await restore(off)).ok, true);
  assert.equal(await raw(POL.PERSONAL_POLICY_KEY), value);
  assert.deepEqual(await lines(), []);
});

test("an older access and an access without owner do not follow the switch: a restore gives them the choice of the backup, as before", async () => {
  const old = await accessOfKind(db, "legacy", U.owner, "Ancien"), alone = await accessOfKind(db, "independent", U.owner, "Seul");
  for (const id of [old, alone]) assert.deepEqual(await SV.setApprovalAsManager(U.owner, id, "direct"), { ok: true });
  await on();
  const made = await backup();
  assert.equal((await restore(made)).ok, true);
  assert.deepEqual([await isOn(), await mode(old), await mode(alone)], [false, "direct", "direct"]);
});

test("the switch cannot be turned off: the restore is not declared done, the report says so, and the site keeps what it had", async () => {
  await on();
  const made = await backup();
  await DIR.turnActWithoutAskingOff(U.owner.id);
  await setSetting("site.name", "After the backup");
  await db.prisma.$executeRawUnsafe(`CREATE TRIGGER stays_on BEFORE UPDATE ON "Setting" WHEN OLD.key = 'mcp.personalPolicy' BEGIN SELECT RAISE(IGNORE); END`);
  const say = console.error; console.error = () => {};
  let report;
  try { report = await restore(made); } finally { console.error = say; await db.prisma.$executeRawUnsafe("DROP TRIGGER stays_on"); }
  assert.deepEqual([report.ok, report.error], [false, "failed"]);
  assert.deepEqual(report.report.failed.map((f) => [f.id, f.note, f.params.error]), [["check.write", "checkWrite", "acting without asking could not be turned off"]]);
  assert.equal(await isOn(), false, "rolled back: the switch of the backup did not arrive");
  assert.equal(JSON.parse(await raw("site.name")), "After the backup");
  assert.equal((await lines()).some(([, t]) => t === LINE), false);
});

test("the warning shown before a restore says that the switch will be off, with the name the switch has on its own page, in both languages", () => {
  for (const lang of ["fr", "en"]) {
    const texts = JSON.parse(fs.readFileSync(`src/locales/${lang}.json`, "utf8"));
    assert.ok(texts["backup.replaceWarning"].includes(texts["actalone.label"]), lang);
  }
});
