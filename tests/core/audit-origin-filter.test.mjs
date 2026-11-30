// The "origin" filter of the audit trail (person / assistant / module / system) reads the stored `actorKind`. The writers of the account flows used to leave it at the
// database default ("system") even for an e-mail address; they now go through record(), which reads the kind from the actor: the filter is exact. The display never
// depended on it (describe.ts reads the actor when the column says "system"). Old rows are not rewritten.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { listAudit } = await import("@/core/audit");
const { audit } = await import("@/core/permissions");
const L = await import("@/core/auth/lockout");
const T = await import("@/core/auth/teamPassword");
const R = await import("@/core/auth/roles");

beforeEach(async () => { await db.reset(); T.resetTeamPasswordLimits(); });
after(() => db.close());
const hash = (p) => bcrypt.hashSync(p, 4);
const actions = async (kind) => (await listAudit({ kind })).rows.map((r) => r.action).sort();

test("the account flows are filed under the person who acted (filter by origin)", async () => {
  const owner = await db.prisma.user.create({ data: { email: "o@x.org", name: "Olive", role: "owner", passwordHash: hash("owner-password-1") } });
  const editor = await db.prisma.user.create({ data: { email: "e@x.org", name: "Emma", role: "editor", passwordHash: hash("editor-password-1") } });
  await T.resetMemberPassword({ actorId: owner.id, targetId: editor.id, mode: "generate" });
  for (let i = 0; i < L.MAX_FAILURES; i++) await L.recordFailure("1.2.3.4", "e@x.org", new Date(Date.UTC(2026, 0, 1, 0, 0, i)));
  await audit("mcp:Assistant One", "entry.update", "blog/1");
  await audit("nightly-job", "backup.create");

  const person = await actions("person");
  assert.ok(person.includes("user.password.reset"), "password reset: filed under a person");
  assert.ok(person.includes("login.locked"), "lockout: filed under a person (the actor is the e-mail typed)");
  assert.deepEqual(await actions("assistant"), ["entry.update"]);
  assert.deepEqual(await actions("system"), ["backup.create"]);
});

test("a role created or changed is filed under the person who did it", async () => {
  const owner = await db.prisma.user.create({ data: { email: "o@x.org", name: "Olive", role: "owner", passwordHash: hash("owner-password-1") } });
  const created = await R.createRole(owner.id, { name: "Reviewers", rights: [] });
  assert.equal(created.ok, true, JSON.stringify(created));
  const [row] = (await listAudit({ kind: "person" })).rows.filter((r) => r.action === "role.create");
  assert.ok(row, "role.create is found under 'person'");
  assert.equal(row.actor, "o@x.org");
});
