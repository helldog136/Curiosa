import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";
import { accessOfKind, people, signedIn } from "../helpers/approvalTable.mjs";

// ADR 0013, step 3c: an "act without asking" never comes back by itself. Two moments take it away, and only these two: an access without owner is given one (not by the 0.49 migration),
// and the site switch goes from off to on (strict personal accesses only). Everything else keeps its stored choice. Real database, real services.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const SV = await import("@/core/personalAi/approvalService");
const AP = await import("@/core/maintenance/approval");
const POL = await import("@/core/personalAi/policy");
const DIR = await import("@/core/personalAi/direct");
const OW = await import("@/core/personalAi/owners");
const MIG = await import("@/core/personalAi/ownerMigration");

const PASSWORD = "correct horse 12", HASH = bcrypt.hashSync(PASSWORD, 4);
const WHERE = { key_locale: { key: "maintenance.approval", locale: "" } };
let U;
beforeEach(async () => { await db.reset(); U = await people(db); await db.prisma.user.update({ where: { id: U.owner.id }, data: { passwordHash: HASH } }); });
after(() => { signedIn(null); return db.close(); });

const on = async () => assert.deepEqual(await DIR.turnActWithoutAskingOn(U.owner.id, PASSWORD), { ok: true });
const off = async () => { const r = await DIR.turnActWithoutAskingOff(U.owner.id); assert.equal(r.ok, true); return r.reset; };
const isOn = async () => (await POL.getPersonalPolicy()).allowDirect;
const give = (id, to = U.admin) => OW.assignOwner(id, to.id, U.owner.email, U.owner.id);
const mode = async (id) => (await AP.approvalContext(id)).mode;
const stored = async () => Object.keys(await SV.getApprovalModes()).sort();
const put = async (ids) => { const value = JSON.stringify(Object.fromEntries(ids.map((id) => [id, "direct"]))); await db.prisma.setting.upsert({ where: WHERE, create: { key: "maintenance.approval", locale: "", value }, update: { value } }); };
const alone = async (name = "Seul") => { const id = await accessOfKind(db, "independent", U.owner, name); assert.deepEqual(await SV.setApprovalAsManager(U.owner, id, "direct"), { ok: true }); return id; };
const lines = async (action) => (await db.prisma.auditLog.findMany({ where: { action }, orderBy: { createdAt: "asc" } })).map((l) => [l.actor, l.actorKind, l.target]);
const turns = async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
/** Runs `during` entirely just before the next transaction opens: after the checks of the caller, before its write. */
const beforeNextTransaction = (during) => {
  const real = db.prisma.$transaction;
  db.prisma.$transaction = async (...args) => { db.prisma.$transaction = real; await during(); return real.apply(db.prisma, args); };
  return () => { db.prisma.$transaction = real; };
};
/** The database ignores every update of the approval row. */
const neverWritten = async (run) => {
  await db.prisma.$executeRawUnsafe(`CREATE TRIGGER never_written BEFORE UPDATE ON "Setting" WHEN OLD.key = 'maintenance.approval' BEGIN SELECT RAISE(IGNORE); END`);
  try { await run(); } finally { await db.prisma.$executeRawUnsafe("DROP TRIGGER never_written"); }
};

/* ───────────── The sequence of the review ───────────── */

test("switch off: an independent access on \"act\" is given an owner, then the switch is turned on: it asks first, all along", async () => {
  const id = await alone();
  assert.equal(await mode(id), "direct", "without an owner it follows its own setting");
  assert.deepEqual(await give(id), { ok: true, changed: true });
  assert.equal(await mode(id), "human", "strict, switch off");
  assert.deepEqual(await stored(), [], "nothing is left to come back");
  await on();
  assert.equal(await mode(id), "human", "its person never chose to let it act");
  assert.deepEqual(await SV.setOwnPersonalApproval(U.admin.id, id, "direct"), { ok: true }, "and its person can choose it now");
  assert.equal(await mode(id), "direct");
});

test("switch already on: an independent access on \"act\" that is given an owner asks first at once", async () => {
  await on();
  const id = await alone();
  assert.deepEqual(await give(id), { ok: true, changed: true });
  assert.equal(await mode(id), "human");
  await off();
  await on();
  assert.equal(await mode(id), "human");
});

test("an \"act\" already stored for a strict access while the switch is off, however it got there, is taken away when the switch is turned on; a connection too", async () => {
  const mine = await accessOfKind(db, "personal", U.admin, "Matin"), oauth = await accessOfKind(db, "oauth", U.admin, "oauthone");
  await put([mine, oauth]);
  assert.equal(await mode(mine), "human");
  await on();
  assert.deepEqual([await mode(mine), await mode(oauth), await stored()], ["human", "human", []]);
});

/* ───────────── What does not move ───────────── */

test("older accesses and accesses without an owner keep \"act\" when the switch is turned off, on, off and on again", async () => {
  const old = await accessOfKind(db, "legacy", U.owner, "Nuit"), free = await alone(), other = await accessOfKind(db, "legacy", U.admin, "Soir");
  await put([old, free, other]);
  const before = (await db.prisma.setting.findUnique({ where: WHERE })).value;
  for (const move of [on, off, on, off]) {
    await move();
    assert.deepEqual([await mode(old), await mode(free), await mode(other)], ["direct", "direct", "direct"]);
  }
  assert.equal((await db.prisma.setting.findUnique({ where: WHERE })).value, before, "not even rewritten");
});

test("the 0.49 migration gives an owner and moves no setting", async () => {
  const free = await alone(), old = await alone("Nuit");
  await db.prisma.apiToken.update({ where: { id: old }, data: { coarseCeiling: true } });
  assert.deepEqual(await MIG.attributeOwnerlessAccesses(), { attributed: 2 });
  assert.deepEqual(await stored(), [free, old].sort());
  assert.equal(await mode(old), "direct", "an older access goes on acting, as before");
  assert.deepEqual(await lines("mcp.personal.approval"), []);
});

test("an older access without an owner that a person gives to someone asks first too; giving it changes no other access", async () => {
  const old = await alone("Nuit"), kept = await alone("Soir"), legacy = await accessOfKind(db, "legacy", U.owner, "Matin");
  await db.prisma.apiToken.update({ where: { id: old }, data: { coarseCeiling: true } });
  await SV.setApprovalAsManager(U.owner, legacy, "direct");
  assert.equal((await give(old)).ok, true);
  assert.equal(await mode(old), "human");
  assert.deepEqual(await stored(), [kept, legacy].sort());
  // a refused attribution changes nothing
  assert.deepEqual(await give(kept, U.editor), { ok: false, reason: "owner_not_allowed" });
  assert.deepEqual(await give(legacy), { ok: false, reason: "already_owned" });
  assert.deepEqual(await stored(), [kept, legacy].sort());
});

test("a strict access whose person chose \"act\" keeps it as long as the switch stays on, even when it is turned on again while on", async () => {
  await on();
  const mine = await accessOfKind(db, "personal", U.admin, "Matin");
  assert.deepEqual(await SV.setOwnPersonalApproval(U.admin.id, mine, "direct"), { ok: true });
  const said = (await lines("mcp.personal.policy")).length;
  await on();
  await Promise.all([on(), on()]);
  assert.equal((await give(await alone())).ok, true, "another access is given an owner meanwhile");
  assert.equal(await mode(mine), "direct");
  assert.equal((await lines("mcp.personal.policy")).length, said);
});

/* ───────────── The journal ───────────── */

test("the journal says each return to \"ask first\" in words, once, and says nothing when there was nothing to take away", async () => {
  const id = await alone("Atelier"), quiet = await accessOfKind(db, "independent", U.owner, "Calme");
  await give(id);
  await give(quiet);
  assert.deepEqual(await lines("mcp.personal.approval"), [["etoile_nord@example.org", "person", "camille: Atelier now asks first, because it was given an owner"]]);
  assert.equal((await lines("mcp.personal.assign")).length, 2);
  const [a, b] = [await accessOfKind(db, "personal", U.admin, "Matin"), await accessOfKind(db, "personal", U.coordinator, "Midi")];
  await on(); await off();
  await put([a]); await on(); await off();
  await put([a, b]); await on();
  const allowed = "etoile_nord allowed assistants to act without asking, access by access";
  assert.deepEqual((await lines("mcp.personal.policy")).map((l) => l[2]).filter((l) => l.startsWith(allowed)), [allowed, `${allowed}; 1 access went back to asking first`, `${allowed}; 2 accesses went back to asking first`]);
});

/* ───────────── Fail closed ───────────── */

test("when the setting cannot be written, the owner is not given and the switch stays off: nothing is half done, nothing is journalled", async () => {
  const id = await alone(), mine = await accessOfKind(db, "personal", U.admin, "Matin");
  await put([id, mine]);
  const journal = await db.prisma.auditLog.count();
  await neverWritten(async () => {
    await assert.rejects(give(id), /nothing was changed/);
    await assert.rejects(DIR.turnActWithoutAskingOn(U.owner.id, PASSWORD), /nothing was changed/);
  });
  assert.equal((await db.prisma.apiToken.findUnique({ where: { id } })).ownerId, null);
  assert.equal(await isOn(), false);
  assert.deepEqual(await stored(), [id, mine].sort());
  assert.equal(await db.prisma.auditLog.count(), journal);
  // the control: both go through once the row can be written
  assert.equal((await give(id)).ok, true);
  await on();
  assert.deepEqual(await stored(), []);
});

/* ───────────── Simultaneous changes ───────────── */

test("the switch is turned on while a person chooses \"act\", in every interleaving: an old \"act\" never comes back, and an accepted choice is kept", async () => {
  const stale = await accessOfKind(db, "personal", U.coordinator, "Midi"), mine = await accessOfKind(db, "personal", U.admin, "Matin"), old = await accessOfKind(db, "legacy", U.owner, "Nuit");
  const answers = new Set(), broken = [];
  for (let first = 0; first < 2; first++) for (let n = 0; n < 24; n++) {
    await POL.setPersonalPolicy({ allowDirect: false });
    await put([stale, mine, old]);
    let running = true;
    const watch = (async () => { while (running) { if ((await mode(stale)) !== "human") broken.push(`seen acting: ${first}/${n}`); await turns(1); } })();
    const [choice] = await Promise.all([
      turns(first ? n * 4 : 0).then(() => SV.setOwnPersonalApproval(U.admin.id, mine, "direct")),
      turns(first ? 0 : n).then(on),
    ]);
    running = false;
    await watch;
    answers.add(choice.ok ? "ok" : choice.reason);
    if ((await stored()).join() !== [old, ...(choice.ok ? [mine] : [])].sort().join()) broken.push(`stored: ${first}/${n}`);
  }
  assert.deepEqual(broken, []);
  assert.deepEqual([...answers].sort(), ["direct_off", "ok"], "both orders happened");
});

test("an access gets its owner between the check of a manager's \"act\" and its write: the choice is refused, as for any access that belongs to someone", async () => {
  await on();
  const id = await accessOfKind(db, "independent", U.owner, "Seul");
  const undo = beforeNextTransaction(async () => assert.equal((await give(id)).ok, true));
  try { assert.deepEqual(await SV.setApprovalAsManager(U.owner, id, "direct"), { ok: false, reason: "owner_chooses" }); } finally { undo(); }
  assert.deepEqual([await stored(), await mode(id), await lines("mcp.maintenance.mode")], [[], "human", []]);
});

test("a manager's \"act\" and the attribution at the same time, in every interleaving: the access asks first once it belongs to someone", async () => {
  await on();
  const broken = [];
  for (let first = 0; first < 2; first++) for (let n = 0; n < 16; n++) {
    const id = await accessOfKind(db, "independent", U.owner, `Seul ${first} ${n}`);
    const [, given] = await Promise.all([turns(first ? n : 0).then(() => SV.setApprovalAsManager(U.owner, id, "direct")), turns(first ? 0 : n).then(() => give(id))]);
    if (!given.ok || (await mode(id)) !== "human") broken.push(`${first}/${n}`);
  }
  assert.deepEqual(broken, []);
});

test("across real processes: another process reads the access while the switch is turned on again and again over an old \"act\": it never sees it act", async () => {
  const stale = await accessOfKind(db, "personal", U.admin, "Matin");
  await put([stale]);
  const c = spawn(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", "./tests/helpers/register.mjs", "--input-type=module", "-e", `
    const AP = await import("@/core/maintenance/approval"), POL = await import("@/core/personalAi/policy");
    await AP.approvalContext(${JSON.stringify(stale)});
    console.log("ready");
    let sawOn = false, asked = false;
    process.stdin.on("data", (d) => { if (String(d).includes("stop")) process.exit(sawOn ? 0 : 4); asked = true; });
    for (;;) {
      if (asked) { asked = false; console.log("between two reads"); }
      if ((await AP.approvalContext(${JSON.stringify(stale)})).mode !== "human") process.exit(3);
      sawOn ||= (await POL.getPersonalPolicy()).allowDirect;
      await new Promise((r) => setImmediate(r));
    }`], { env: process.env, stdio: ["pipe", "pipe", "inherit"] });
  const exit = new Promise((r) => c.on("exit", r));
  c.stdin.on("error", () => {});
  await Promise.race([new Promise((r) => c.stdout.once("data", r)), exit]);
  // The old "act" is written back by hand, switch off, only once the read in progress is over: that read may have seen the switch on, which no real path can combine with this write.
  const between = async () => { const said = new Promise((r) => c.stdout.once("data", r)); c.stdin.write("ask"); await Promise.race([said, exit]); };
  for (let i = 0; i < 40; i++) { await on(); await POL.setPersonalPolicy({ allowDirect: false }); await between(); await put([stale]); }
  await on();
  await new Promise((r) => setTimeout(r, 200));
  c.stdin.end("stop");
  assert.equal(await exit, 0, "3: seen acting; 4: the switch was never seen on");
});
