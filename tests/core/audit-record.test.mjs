import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { record } = await import("@/core/auditRecord");
const { serializeData, JOURNAL_LIMITS } = await import("@/core/journal/events");

beforeEach(() => db.reset());
after(() => db.close());
const rows = () => db.prisma.auditLog.findMany({ orderBy: { createdAt: "asc" } });

async function withBrokenAuditTable(fn) {
  await db.prisma.$executeRawUnsafe('ALTER TABLE "AuditLog" RENAME TO "AuditLogOff"');
  try { return await fn(); } finally { await db.prisma.$executeRawUnsafe('ALTER TABLE "AuditLogOff" RENAME TO "AuditLog"'); }
}

test("record(): no cut without a limit; the kind is read from the actor unless given", async () => {
  const long = "x".repeat(900);
  await record({ actor: "a@example.org", action: "settings.update", target: long });
  await record({ actor: "label without prefix", kind: "assistant", action: "navigation.update" });
  const [a, b] = await rows();
  assert.equal(a.target, long);
  assert.equal(a.actorKind, "person");
  assert.equal(b.actorKind, "assistant", "an explicit kind wins over the shape of the actor");
  assert.equal(b.target, "");
});

test("record(): a limit given by the caller cuts that field only", async () => {
  await record({ actor: "a".repeat(300), action: "x.y", target: "t".repeat(400) }, { max: { actor: 200, target: 300 } });
  const [r] = await rows();
  assert.equal(r.actor.length, 200);
  assert.equal(r.target.length, 300);
});

test("record(): module and instance only when given; level only when given", async () => {
  await record({ actor: "system", action: "a.b" });
  await record({ actor: "system", action: "a.c", module: "blog", instance: "blog", level: "warn" });
  await record({ actor: "system", action: "a.d", module: "blog" });
  const [a, b, c] = await rows();
  assert.deepEqual([a.module, a.instance, a.level], ["", "", "info"]);
  assert.deepEqual([b.module, b.instance, b.level], ["blog", "blog", "warn"]);
  assert.deepEqual([c.module, c.instance], ["blog", ""]);
});

test("record(): data is valid JSON within its limit (fields go before the JSON is cut), booleans included", async () => {
  await record({ actor: "system", action: "a.b", data: { by: "owner", ok: true, n: 3, text: "y".repeat(80) } }, { max: { data: 40 } });
  await record({ actor: "system", action: "a.c" });
  const [a, b] = await rows();
  assert.ok(a.data.length <= 40);
  assert.deepEqual(JSON.parse(a.data), { by: "owner", ok: true, n: 3 });
  assert.equal(b.data, "");
  assert.equal(serializeData({ k: "z".repeat(JOURNAL_LIMITS.dataChars) }), "", "default limit: the journal's");
});

test("record(): onError swallow (default) and log do not throw; throw lets the error through", async () => {
  await withBrokenAuditTable(async () => {
    await record({ actor: "system", action: "a.b" });
    const seen = [];
    const original = console.error;
    console.error = (...a) => seen.push(a.join(" "));
    try { await record({ actor: "system", action: "a.c" }, { onError: "log" }); } finally { console.error = original; }
    assert.ok(seen.some((s) => s.includes("[audit] could not write") && s.includes("a.c")));
    await assert.rejects(record({ actor: "system", action: "a.d" }, { onError: "throw" }));
  });
});
