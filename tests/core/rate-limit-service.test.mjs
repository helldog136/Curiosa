import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { useTestDb } from "../helpers/db.mjs";

const db = await useTestDb();
const { createRateLimit } = await import("@/core/services/rateLimit");
const L = await import("@/core/auth/lockout");

beforeEach(() => db.reset());
after(() => db.close());

const H = 3_600_000;
let clock = Date.parse("2026-10-09T10:00:00Z");
const mk = (moduleId) => createRateLimit({ moduleId }, () => clock);
const failN = async (rl, n, scope = "code", key = "k") => { let r; for (let i = 0; i < n; i++) { clock += 1000; r = await rl.fail(scope, key); } return r; };
const rows = () => db.prisma.authLock.findMany({ where: { key: { startsWith: "rl:" } } });

test("tiers: 5 failures block 1 h, then 3, 5, 8, 13, 21, 34, 55, 89 h and stay at 89; never permanent", async () => {
  const rl = mk("giveaway");
  for (const hours of L.LOCK_HOURS.concat([89])) {
    assert.equal((await rl.check("code", "k")).allowed, true);
    const r = await failN(rl, L.MAX_FAILURES);
    assert.equal(r.blocked, true);
    assert.equal(r.retryAfterSec, hours * 3600, `${hours} h`);
    assert.equal((await rl.check("code", "k")).allowed, false);
    clock += hours * H + 1000;
  }
  assert.equal((await rl.check("code", "k")).allowed, true, "the block always ends");
});

test("4 failures do not block; a pause over one hour starts a new series; a week without failure lowers the tier", async () => {
  const rl = mk("form");
  assert.equal((await failN(rl, 4)).blocked, false);
  assert.equal((await rl.check("code", "k")).allowed, true);
  clock += 2 * H;
  assert.equal((await failN(rl, 4)).blocked, false, "the old series is forgotten");
  await failN(rl, 1);
  clock += 2 * H;
  await failN(rl, 5);                                          // second block: 3 h
  clock += 8 * 24 * H;
  const r = await failN(rl, 5);
  assert.equal(r.retryAfterSec, 3600, "tiers fell back to 1 h");
});

test("succeed resets the counters and the block", async () => {
  const rl = mk("form");
  await failN(rl, 5);
  assert.equal((await rl.check("code", "k")).allowed, false);
  await rl.succeed("code", "k");
  assert.equal((await rl.check("code", "k")).allowed, true);
  assert.equal((await rl.fail("code", "k")).blocked, false);
  assert.equal((await rows())[0].failures, 1, "back to a first failure");
});

test("isolation: modules, scopes, keys and the sign-in counters never meet", async () => {
  const a = mk("module-a"), b = mk("module-b");
  await failN(a, 5, "code", "same");
  assert.equal((await a.check("code", "same")).allowed, false);
  assert.equal((await b.check("code", "same")).allowed, true, "another module");
  assert.equal((await a.check("other", "same")).allowed, true, "another scope");
  assert.equal((await a.check("code", "different")).allowed, true, "another key");
  await b.succeed("code", "same");
  assert.equal((await a.check("code", "same")).allowed, false, "b cannot reset a");
  // a scope or key that imitates a sign-in key or another module's row reaches nothing
  await failN(a, 5, "code", "ip:1.2.3.4");
  assert.equal((await L.checkLogin("1.2.3.4", "")).locked, false);
  await failN(mk("module"), 5, "a:x", "k").catch(() => {});
  assert.equal((await mk("module").check("a", "x:k")).allowed, true);
  assert.equal((await a.fail("code")).blocked, false, "global key (omitted) is its own counter");
  assert.equal((await a.check("code", "")).allowed, true);
  await assert.rejects(() => a.check("bad scope!", "k"), TypeError);
  await assert.rejects(() => a.check("code", "x".repeat(501)), TypeError);
});

test("atomic: 50 parallel failures all count (10 full series, none lost)", async () => {
  const rl = mk("giveaway");
  await Promise.all(Array.from({ length: 50 }, () => rl.fail("code", "k")));
  const [row, ...rest] = await rows();
  assert.equal(rest.length, 0);
  assert.equal(row.strikes * L.MAX_FAILURES + row.failures, 50, "counter exactly 50");
  assert.equal(row.strikes, 10);
  assert.equal(row.failures, 0);
  const audits = await db.prisma.auditLog.count({ where: { action: "ratelimit.locked" } });
  assert.equal(audits, 10, "one audit line per block");
});

test("atomic below the first block: 4 parallel failures leave exactly 4", async () => {
  const rl = mk("giveaway");
  await Promise.all(Array.from({ length: 4 }, () => rl.fail("code", "k")));
  assert.equal((await rows())[0].failures, 4);
});

test("audit: scope and tier only, never the key, the raw IP or the row key", async () => {
  const rl = mk("giveaway");
  await failN(rl, 5, "claim", "198.51.100.77 secret-code-123");
  const log = await db.prisma.auditLog.findMany({ where: { action: "ratelimit.locked" } });
  assert.equal(log.length, 1);
  const text = JSON.stringify(log);
  assert.doesNotMatch(text, /198\.51\.100|secret-code|rl:giveaway/);
  assert.match(text, /claim/);
  assert.match(text, /module:giveaway/);
  for (const r of await rows()) assert.doesNotMatch(r.key, /198\.51|secret-code/, "key stored hashed only");
});

test("purge: removes only this module's idle rows, by a key range; other modules and sign-in rows are untouched", async () => {
  const t = clock;
  const old = new Date(t - L.STRIKES_FORGOTTEN_MS - H);
  const mkRow = (key, extra = {}) => db.prisma.authLock.create({ data: { key, failures: 2, strikes: 0, lastFailureAt: old, updatedAt: old, ...extra } });
  await mkRow("rl:giveaway:code:idle1");
  await mkRow("rl:giveaway:code:idle2");
  await mkRow("rl:giveaway:code:locked", { lockedUntil: new Date(t + H) });
  await mkRow("rl:giveaway:code:recent", { lastFailureAt: new Date(t - 1000) });
  await mkRow("rl:giveaway2:code:idle");          // sorts just before the prefix "rl:giveaway:"
  await mkRow("rl:giveaway;x:code:idle");         // the character right after ':'
  await mkRow("rl:other:code:idle");
  await mkRow("ip:203.0.113.9");
  await mkRow("email:camille@example.test");
  const random = Math.random;
  Math.random = () => 0;
  try { await mk("giveaway").fail("code", "trigger"); } finally { Math.random = random; }
  const left = (await db.prisma.authLock.findMany({ select: { key: true } })).map((r) => r.key).filter((k) => !k.startsWith("rl:giveaway:code:") || /locked|recent/.test(k) || k.length > 40).sort();
  assert.ok(!left.includes("rl:giveaway:code:idle1") && !left.includes("rl:giveaway:code:idle2"), "idle rows of the module are gone");
  for (const k of ["rl:giveaway:code:locked", "rl:giveaway:code:recent", "rl:giveaway2:code:idle", "rl:giveaway;x:code:idle", "rl:other:code:idle", "ip:203.0.113.9", "email:camille@example.test"]) assert.ok(left.includes(k), `${k} kept`);
});
