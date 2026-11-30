// Usage statistics, part B: the weekly send. A fake network proves what leaves, when, and that a failure is silent.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
process.env.CURIOSA_STATS_URL = "https://receiver.example.test/m/pulse/ping";
const S = await import("@/core/usageStats");
const X = await import("@/core/usageStatsSender");
const { getSetting } = await import("@/core/settings");

beforeEach(async () => { await db.reset(); });
after(() => { process.env.CURIOSA_STATS_URL = ""; return db.close(); });

const fake = (ok = true) => { const calls = []; const f = async (url, init) => { calls.push({ url, ...init }); if (ok === "throw") throw new Error("down"); return { ok }; }; f.calls = calls; return f; };
const actions = async () => (await db.prisma.auditLog.findMany({ orderBy: { createdAt: "asc" } })).map((r) => r.action);

test("nothing leaves without a yes", async () => {
  const f = fake();
  assert.equal(await X.sendStatsIfDue({ fetchImpl: f, now: 1e12 }), "off");
  assert.equal(f.calls.length, 0);
  await S.disableStats("o@example.org"); // an explicit no
  assert.equal(await X.sendStatsIfDue({ fetchImpl: f, now: 1e12 }), "off");
  assert.equal(f.calls.length, 0);
});

test("after a yes: first send 10 minutes later; the body is exactly the previewed message", async () => {
  const t0 = 1e12;
  const f = fake();
  const p = await S.enableStats("o@example.org");
  assert.equal(await X.sendStatsIfDue({ fetchImpl: f, now: Date.now() }), "not-due", "not before the 10 minutes");
  assert.equal(f.calls.length, 0);
  assert.equal(await X.sendStatsIfDue({ fetchImpl: f, now: Date.now() + X.FIRST_SEND_MS + 1000 }), "sent");
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].method, "POST");
  assert.deepEqual(JSON.parse(f.calls[0].body), p, "what leaves = what the preview shows");
  assert.ok(Buffer.byteLength(f.calls[0].body) < X.MAX_BODY_BYTES);
  assert.deepEqual(await actions(), ["stats.on", "stats.send"]);
  const row = (await db.prisma.auditLog.findMany()).find((r) => r.action === "stats.send");
  assert.ok(!JSON.stringify(row).includes(p.id), "the journal never holds the code or the content");
  void t0;
});

test("a restart does not multiply the sends: a second call the same week sends nothing", async () => {
  const f = fake();
  await S.enableStats("o@example.org");
  const t = Date.now() + X.FIRST_SEND_MS + 1000;
  await X.sendStatsIfDue({ fetchImpl: f, now: t });
  assert.equal(await X.sendStatsIfDue({ fetchImpl: f, now: t + 60_000 }), "not-due");
  assert.equal(await X.sendStatsIfDue({ fetchImpl: f, now: t + X.WEEK_MS - 1000 }), "not-due");
  assert.equal(await X.sendStatsIfDue({ fetchImpl: f, now: t + X.WEEK_MS + 1000 }), "sent");
  assert.equal(f.calls.length, 2);
});

test("a failure is silent: no throw, one new try 6 hours later, then the next week", async () => {
  const errors = []; const orig = console.error; console.error = (...a) => errors.push(a.join(" "));
  try {
    await S.enableStats("o@example.org");
    const t = Date.now() + X.FIRST_SEND_MS + 1000;
    const down = fake("throw");
    assert.equal(await X.sendStatsIfDue({ fetchImpl: down, now: t }), "failed");
    assert.equal(await X.sendStatsIfDue({ fetchImpl: down, now: t + 60_000 }), "not-due");
    assert.equal(await X.sendStatsIfDue({ fetchImpl: down, now: t + X.RETRY_MS + 1000 }), "failed");
    assert.equal(await X.sendStatsIfDue({ fetchImpl: down, now: t + X.RETRY_MS + 60_000 }), "not-due", "after the second failure: wait for next week");
    assert.equal(down.calls.length, 2);
    assert.ok(!(await actions()).includes("stats.send"), "a failure is not journaled as a send");
    assert.ok(errors.every((e) => !e.includes("receiver.example.test")), "the console never prints the address or the code");
  } finally { console.error = orig; }
});

test("a refusal (HTTP error) counts as a failure, also silent", async () => {
  await S.enableStats("o@example.org");
  assert.equal(await X.sendStatsIfDue({ fetchImpl: fake(false), now: Date.now() + X.FIRST_SEND_MS + 1000 }), "failed");
});

test("turning off: no more sends, the code is erased, and one best-effort deletion request carries the code only", async () => {
  const p = await S.enableStats("o@example.org");
  const f = fake();
  assert.equal(await X.requestForget(p.id, f), true);
  assert.equal(f.calls[0].method, "DELETE");
  assert.deepEqual(JSON.parse(f.calls[0].body), { v: 1, id: p.id });
  assert.equal(await X.requestForget("not-a-code", f), false);
  await S.disableStats("o@example.org");
  assert.equal(await getSetting(X.STATS_NEXT_KEY), undefined);
  assert.equal(await X.sendStatsIfDue({ fetchImpl: f, now: Date.now() + 1e10 }), "off");
  assert.equal(f.calls.length, 1, "only the deletion request, no send after the no");
});

test("an empty address turns every send off", async () => {
  const keep = process.env.CURIOSA_STATS_URL; process.env.CURIOSA_STATS_URL = "";
  try {
    await S.enableStats("o@example.org");
    const f = fake();
    assert.equal(await X.sendStatsIfDue({ fetchImpl: f, now: Date.now() + X.FIRST_SEND_MS + 1000 }), "failed");
    assert.equal(f.calls.length, 0);
  } finally { process.env.CURIOSA_STATS_URL = keep; }
});
