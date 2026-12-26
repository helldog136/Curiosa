import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { useTestDb } from "../helpers/db.mjs";
import { accessOfKind, people, signedIn } from "../helpers/approvalTable.mjs";

// ADR 0013, step 3a (C-521-2): the setting "ask me first / act without asking" is ONE row for every access. Simultaneous changes, in one process or in several, must never undo one
// another, and an "act" must never outlive the moment the site switch is turned off. Real database, real service; no decision is tested here (ai-approval-screens.test.mjs does).
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const SV = await import("@/core/personalAi/approvalService");
const AP = await import("@/core/maintenance/approval");
const POL = await import("@/core/personalAi/policy");
const DIR = await import("@/core/personalAi/direct");

const WHERE = { key_locale: { key: "maintenance.approval", locale: "" } };
let U;
beforeEach(async () => { await db.reset(); U = await people(db); });
after(() => { signedIn(null); return db.close(); });

const stored = async () => Object.keys(await SV.getApprovalModes()).sort();
const put = (ids) => db.prisma.setting.upsert({ where: WHERE, create: { key: "maintenance.approval", locale: "", value: JSON.stringify(Object.fromEntries(ids.map((id) => [id, "direct"]))) }, update: { value: JSON.stringify(Object.fromEntries(ids.map((id) => [id, "direct"]))) } });
/** Lets the other side run `n` turns of the event loop first: each value of `n` is another interleaving. */
const turns = async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const child = (code) => new Promise((resolve, reject) => {
  const c = spawn(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", "./tests/helpers/register.mjs", "--input-type=module", "-e", code], { env: process.env, stdio: ["ignore", "inherit", "inherit"] });
  c.on("exit", (n) => (n === 0 ? resolve() : reject(new Error(`child exited ${n}`))));
});

test("(a) two accesses put back on \"ask first\" at the same time: both are, and a third keeps its choice", async () => {
  const [a, b, c] = [await accessOfKind(db, "legacy", U.owner, "Matin"), await accessOfKind(db, "independent", U.owner, "Soir"), await accessOfKind(db, "legacy", U.owner, "Nuit")];
  await put([a, b, c]);
  assert.deepEqual(await Promise.all([SV.setApprovalAsManager(U.owner, a, "human"), SV.setApprovalAsManager(U.admin, b, "human")]), [{ ok: true }, { ok: true }]);
  assert.deepEqual(await stored(), [c]);
});

test("the very first writes, when the row does not exist yet: none is lost", async () => {
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push(await accessOfKind(db, "legacy", U.owner, `Neuf ${i}`));
  assert.equal(await db.prisma.setting.findUnique({ where: WHERE }), null);
  assert.ok((await Promise.all(ids.map((id) => SV.setApprovalAsManager(U.owner, id, "direct")))).every((r) => r.ok));
  assert.deepEqual(await stored(), [...ids].sort());
});

test("(b) a person chooses \"act\" while the owner turns the switch off, in every interleaving: no strict access keeps a stored \"act\", and turning the switch on again revives nothing", async () => {
  const mine = await accessOfKind(db, "personal", U.admin, "Matin"), other = await accessOfKind(db, "personal", U.coordinator, "Midi"), old = await accessOfKind(db, "legacy", U.owner, "Nuit");
  const answers = new Set();
  const broken = [];
  for (let first = 0; first < 2; first++) for (let n = 0; n < 24; n++) {
    await POL.setPersonalPolicy({ allowDirect: true });
    await put([other, old]);
    const [choice, off] = await Promise.all([
      turns(first ? n : 0).then(() => SV.setOwnPersonalApproval(U.admin.id, mine, "direct")),
      turns(first ? 0 : n).then(() => DIR.turnActWithoutAskingOff(U.owner.id)),
    ]);
    assert.equal(off.ok, true);
    answers.add(choice.ok ? "ok" : choice.reason);
    if ((await stored()).join() !== old) broken.push(`${first ? "choice" : "switch"} ${n} turns later`);
    await POL.setPersonalPolicy({ allowDirect: true });
    if ((await AP.approvalContext(mine)).mode !== "human") broken.push(`revived: ${first ? "choice" : "switch"} ${n} turns later`);
  }
  assert.deepEqual(broken, []);
  assert.deepEqual([...answers].sort(), ["direct_off", "ok"], "both orders happened, and a refusal is the one that already exists");
});

test("(b) the switch is turned off, entirely, between the check of the choice and its write: the choice is refused, nothing stays stored nor journalled", async () => {
  const mine = await accessOfKind(db, "personal", U.admin, "Matin"), old = await accessOfKind(db, "legacy", U.owner, "Nuit");
  await POL.setPersonalPolicy({ allowDirect: true });
  await put([old]); // nothing for the reset to change: the row still holds what the choice read, so only the switch, read again at the write, can stop it
  const before = (await db.prisma.setting.findUnique({ where: WHERE })).value;
  const real = db.prisma.$transaction;
  let off = null;
  db.prisma.$transaction = async (...args) => {
    db.prisma.$transaction = real;
    off = await DIR.turnActWithoutAskingOff(U.owner.id);
    return real.apply(db.prisma, args);
  };
  try {
    assert.deepEqual(await SV.setOwnPersonalApproval(U.admin.id, mine, "direct"), { ok: false, reason: "direct_off" });
  } finally { db.prisma.$transaction = real; }
  assert.deepEqual(off, { ok: true, reset: 0 }, "the switch was turned off in between");
  assert.equal((await db.prisma.setting.findUnique({ where: WHERE })).value, before, "undone, byte for byte");
  assert.equal(await db.prisma.auditLog.count({ where: { action: "mcp.personal.approval" } }), 0);
  await POL.setPersonalPolicy({ allowDirect: true });
  assert.equal((await AP.approvalContext(mine)).mode, "human", "nothing to revive");
});

test("(c) 20 crossed writes on 14 accesses: the result is the one of a possible sequential order", async () => {
  const ids = [];
  for (let i = 0; i < 14; i++) ids.push(await accessOfKind(db, i % 2 ? "legacy" : "independent", U.owner, `Atelier ${i}`));
  for (let round = 0; round < 5; round++) {
    const start = ids.filter((_, i) => (i + round) % 3 === 0);
    await put(start);
    // Accesses 0 to 7 get one write (its value must be there), 8 to 13 get two opposite ones (either may be last): 20 writes. Different accesses do not depend on each other,
    // so a state is the one of a sequential order exactly when each access holds the value of one of its own writes.
    const writes = ids.flatMap((id, i) => (i < 8 ? [[id, (i + round) % 2 ? "direct" : "human"]] : [[id, "direct"], [id, "human"]]));
    assert.equal(writes.length, 20);
    writes.sort((x, y) => (x[0] + x[1] + round).split("").reverse().join("").localeCompare((y[0] + y[1] + round).split("").reverse().join("")));
    assert.ok((await Promise.all(writes.map(([id, mode]) => SV.setApprovalAsManager(U.owner, id, mode)))).every((r) => r.ok));
    const now = await stored();
    for (const [i, id] of ids.entries()) if (i < 8) assert.equal(now.includes(id), (i + round) % 2 === 1, `round ${round}, access ${i}`);
    assert.ok(now.every((id) => ids.includes(id)));
  }
});

test("(c) the same across real processes: 3 processes x 15 accesses, nothing is lost", async () => {
  const mine = (p) => Array.from({ length: 15 }, (_, i) => `access-${p}-${i}`);
  await put(["kept", ...mine(0)]);
  const code = (p, mode) => `
    const S = await import("@/core/maintenance/settings");
    for (const id of ${JSON.stringify(mine(p))}) await S.setApprovalMode(id, "${mode}");
    process.exit(0);`;
  await Promise.all([child(code(0, "human")), child(code(1, "direct")), child(code(2, "direct"))]);
  assert.deepEqual(await stored(), ["kept", ...mine(1), ...mine(2)].sort());
});

test("(b) across real processes: another process keeps choosing \"act\" while this one turns the switch off: nothing is left stored", async () => {
  const id = await accessOfKind(db, "personal", U.admin, "Matin");
  await POL.setPersonalPolicy({ allowDirect: true });
  // Chooses until it is refused: the switch is then off, and the last accepted choice came just before.
  const running = child(`
    const SV = await import("@/core/personalAi/approvalService");
    for (;;) { const r = await SV.setOwnPersonalApproval(${JSON.stringify(U.admin.id)}, ${JSON.stringify(id)}, "direct"); if (!r.ok) process.exit(r.reason === "direct_off" ? 0 : 3); }`);
  const until = Date.now() + 30_000;
  while (!(await stored()).length && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(await stored(), [id], "the other process is writing");
  assert.equal((await DIR.turnActWithoutAskingOff(U.owner.id)).ok, true);
  await running;
  assert.deepEqual(await stored(), []);
});

test("(d) fail closed: when the conditional write never goes through, the error is clear, no \"act\" is written and no change is journalled", async () => {
  const mine = await accessOfKind(db, "personal", U.admin, "Matin"), old = await accessOfKind(db, "legacy", U.owner, "Nuit");
  await POL.setPersonalPolicy({ allowDirect: true });
  await put([]);
  const journal = await db.prisma.auditLog.count();
  // The database itself ignores every update of this row: what the service sees when someone else always writes first.
  await db.prisma.$executeRawUnsafe(`CREATE TRIGGER never_written BEFORE UPDATE ON "Setting" WHEN OLD.key = 'maintenance.approval' BEGIN SELECT RAISE(IGNORE); END`);
  try {
    const says = /nothing was changed/;
    await assert.rejects(SV.setOwnPersonalApproval(U.admin.id, mine, "direct"), says);
    await assert.rejects(SV.setApprovalAsManager(U.owner, old, "direct"), says);
  } finally { await db.prisma.$executeRawUnsafe("DROP TRIGGER never_written"); }
  assert.deepEqual(await stored(), []);
  assert.equal(await db.prisma.auditLog.count(), journal);
  // the control: the same calls go through once the row can be written
  assert.deepEqual([await SV.setOwnPersonalApproval(U.admin.id, mine, "direct"), await SV.setApprovalAsManager(U.owner, old, "direct")], [{ ok: true }, { ok: true }]);
  assert.deepEqual(await stored(), [mine, old].sort());
});

test("one way to write: the serialized writer stays between the store and the service, and the store writes this key nowhere else", () => {
  const holders = fs.readdirSync("src", { recursive: true }).map((f) => `src/${String(f).replaceAll("\\", "/")}`).filter((f) => /\.tsx?$/.test(f) && /\bchangeApprovalModes\b/.test(fs.readFileSync(f, "utf8"))).sort();
  assert.deepEqual(holders, ["src/core/maintenance/settings.ts", "src/core/personalAi/approvalService.ts"]);
  assert.ok(!Object.keys(SV).includes("changeApprovalModes"));
  assert.doesNotMatch(fs.readFileSync("src/core/maintenance/settings.ts", "utf8"), /\bwrite\(KEYS\.approval/);
});
