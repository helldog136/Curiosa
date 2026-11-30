// The audit line of a refused version keeps its 480-character limit and its "system" origin (it is automatic), now written through record().
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { recordBlockedUpdate } = await import("@/core/modules/blockedUpdate");

beforeEach(() => db.reset());
after(() => db.close());

test("a refused update is written to the audit trail: system actor, target cut at 480 characters", async () => {
  await recordBlockedUpdate("blog", { kind: "update", from: "1.0.0", to: "1.1.0", reason: "r".repeat(900) });
  const [row] = await db.prisma.auditLog.findMany({ where: { action: "module.update.blocked" } });
  assert.equal(row.actor, "system");
  assert.equal(row.actorKind, "system");
  assert.equal(row.target.length, 480);
  assert.ok(row.target.startsWith("blog 1.0.0 -> 1.1.0 (update refused:"));
});
