// Characterization of how the audit trail is written TODAY, before the writers are unified (T-010): these tests describe what exists, so that the refactor can be
// proved to keep it. They change no behaviour. Three behaviours matter: what `audit()` does with long text and with an unknown actor, which writers let a write error
// through (a password change must not hide a failed record), and the "false instead of throw" answer of the module journal.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { audit } = await import("@/core/permissions");
const { writeModuleLog } = await import("@/core/journal/write");
const T = await import("@/core/auth/teamPassword");

beforeEach(async () => { await db.reset(); T.resetTeamPasswordLimits(); });
after(() => db.close());

/** Makes every audit write fail (the table is renamed for the time of `fn`), then puts it back. */
async function withBrokenAuditTable(fn) {
  await db.prisma.$executeRawUnsafe('ALTER TABLE "AuditLog" RENAME TO "AuditLogOff"');
  try { return await fn(); } finally { await db.prisma.$executeRawUnsafe('ALTER TABLE "AuditLogOff" RENAME TO "AuditLog"'); }
}
const rows = () => db.prisma.auditLog.findMany({ orderBy: { createdAt: "asc" } });

test("audit(): a long target and a long actor are written whole (no cut), and the origin is read from the shape of the actor", async () => {
  const long = "role:" + "x".repeat(1200);
  await audit("o@example.org", "role.create", long);
  await audit("mcp:Assistant One", "entry.update", "blog/1");
  await audit("module:blog_main", "mail.sent", "owner");
  await audit("system-job", "backup.create");
  const r = await rows();
  assert.equal(r[0].target, long, "no truncation: the target keeps its 1205 characters");
  assert.deepEqual(r.map((x) => x.actorKind), ["person", "assistant", "module", "system"]);
  assert.equal(r[3].target, "", "no target: empty text");
  assert.equal(r[0].level, "info");
});

test("audit(): module, instance and level are written only when given", async () => {
  await audit("o@example.org", "settings.update", "x");
  await audit("o@example.org", "module.blog.send", "y", { module: "blog", instance: "blog", level: "warn" });
  const [a, b] = await rows();
  assert.deepEqual([a.module, a.instance, a.level], ["", "", "info"]);
  assert.deepEqual([b.module, b.instance, b.level], ["blog", "blog", "warn"]);
});

test("audit(): a failed write is swallowed (the caller goes on)", async () => {
  await withBrokenAuditTable(async () => { await audit("o@example.org", "settings.update", "x"); });
  assert.equal((await rows()).length, 0);
});

test("writeModuleLog(): an invalid or reserved action gives false; a failed write gives false and does not throw", async () => {
  const base = { actor: { kind: "module", name: "module:blog" }, module: "blog", instance: "blog" };
  assert.equal(await writeModuleLog({ ...base, action: "" }), false);
  assert.equal(await writeModuleLog({ ...base, action: "mcp.token" }), false, "mcp., module. and instance. are reserved first segments");
  assert.equal(await writeModuleLog({ ...base, action: "post.sent", target: "t" }), true);
  assert.equal((await rows()).length, 1);
  const failed = await withBrokenAuditTable(() => writeModuleLog({ ...base, action: "post.sent" }));
  assert.equal(failed, false);
});

async function team() {
  const hash = (p) => bcrypt.hashSync(p, 4);
  const owner = await db.prisma.user.create({ data: { email: "o@x.org", name: "Olive", role: "owner", passwordHash: hash("owner-password-1") } });
  const editor = await db.prisma.user.create({ data: { email: "e@x.org", name: "Emma", role: "editor", passwordHash: hash("editor-password-1") } });
  return { owner, editor };
}

test("password reset: a failed audit write is NOT swallowed (the error reaches the caller)", async () => {
  const { owner, editor } = await team();
  await assert.rejects(withBrokenAuditTable(() => T.resetMemberPassword({ actorId: owner.id, targetId: editor.id, mode: "generate" })));
});

test("choosing one's own password: a failed audit write is NOT swallowed", async () => {
  const user = await db.prisma.user.create({ data: { email: "c@x.org", name: "Chloé", role: "editor", passwordHash: bcrypt.hashSync("temporary-pass-1", 4), mustChangePassword: true } });
  await assert.rejects(withBrokenAuditTable(() => T.chooseOwnPassword(user.id, "a-Good-password-42", "a-Good-password-42")));
});
