import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { useTestDb } from "../helpers/db.mjs";

const db = await useTestDb();
const S = await import("@/core/services/store");
beforeEach(() => db.reset());
after(() => db.close());

const A = S.createStore("inst-a");
const B = S.createStore("inst-b");

/** Read-modify-write with retry on conflict: the documented pattern. Returns the number of conflicts met. */
async function mutate(store, collection, id, fn) {
  let conflicts = 0;
  for (;;) {
    const cur = await store.getWithVersion(collection, id);
    const next = fn(cur.value);
    if (next === null) return { ok: false, conflicts };
    const res = await store.updateIf(collection, id, cur.version, next);
    if (res.ok) return { ok: true, conflicts };
    assert.equal(res.reason, "conflict");
    conflicts++;
  }
}

test("addIfAbsent twice: one winner, the value is never overwritten", async () => {
  assert.equal(await A.addIfAbsent("c", "x", { n: 1 }), true);
  assert.equal(await A.addIfAbsent("c", "x", { n: 2 }), false);
  const r = await A.getWithVersion("c", "x");
  assert.deepEqual(r.value, { n: 1 });
  assert.equal(r.version, 1);
  assert.equal(await A.getWithVersion("c", "nope"), null);
});

test("addIfAbsent: 30 parallel callers, exactly one true", async () => {
  const res = await Promise.all(Array.from({ length: 30 }, (_, i) => A.addIfAbsent("c", "race", { by: i })));
  assert.equal(res.filter(Boolean).length, 1);
  assert.equal(await A.count("c"), 1);
});

test("instances and collections are separate spaces", async () => {
  assert.equal(await A.addIfAbsent("c", "x", { n: 1 }), true);
  assert.equal(await B.addIfAbsent("c", "x", { n: 2 }), true);
  assert.equal(await A.addIfAbsent("d", "x", { n: 3 }), true);
  assert.equal(await A.addIfAbsent("c:1", "x", { n: 3 }), true);
  assert.deepEqual((await B.getWithVersion("c", "x")).value, { n: 2 });
  assert.deepEqual(await B.updateIf("c", "other", 1, { n: 9 }), { ok: false, reason: "not-found" });
  assert.equal((await A.updateIf("c", "x", 1, { n: 5 })).ok, true);
  assert.deepEqual((await B.getWithVersion("c", "x")).value, { n: 2 }, "the other instance is untouched");
});

test("updateIf: stale version is a conflict, the right version succeeds", async () => {
  await A.addIfAbsent("c", "x", { n: 0 });
  assert.deepEqual(await A.updateIf("c", "x", 1, { n: 1 }), { ok: true, version: 2 });
  assert.deepEqual(await A.updateIf("c", "x", 1, { n: 99 }), { ok: false, reason: "conflict", version: 2 });
  assert.deepEqual((await A.getWithVersion("c", "x")).value, { n: 1 });
  assert.deepEqual(await A.updateIf("c", "x", 2, { n: 2 }), { ok: true, version: 3 });
});

test("reads hide the version; plain update still moves it; bad input is refused", async () => {
  await A.addIfAbsent("c", "x", { n: 1 });
  const row = (await A.list("c"))[0];
  assert.deepEqual(row.data, { n: 1 });
  assert.equal(await A.update(row.id, { n: 7 }), true);
  assert.deepEqual((await A.get(row.id)).data, { n: 7 });
  assert.equal((await A.getWithVersion("c", "x")).version, 2);
  assert.equal((await A.updateIf("c", "x", 1, { n: 0 })).ok, false, "stale after a plain update");
  await assert.rejects(() => A.addIfAbsent("c", "y", [1]));
  await assert.rejects(() => A.addIfAbsent("c", "y", { __casVersion: 5 }));
  await assert.rejects(() => A.addIfAbsent("c", "", { a: 1 }));
  await assert.rejects(() => A.updateIf("c", "x", 0, { a: 1 }));
});

test("existing behaviour: ordinary documents are unchanged", async () => {
  const id = await A.add("c", { a: 1 }, { key: "k" });
  assert.equal(await A.update(id, { a: 2 }), true);
  assert.deepEqual((await A.get(id)).data, { a: 2 });
  assert.equal((await A.getByKey("c", "k")).id, id);
  assert.equal(await A.update("missing", { a: 1 }), false);
});

test("CONCURRENCY: 50 parallel increments with retry on conflict: exactly 50, no lost update", async () => {
  await A.addIfAbsent("counters", "hits", { n: 0 });
  const runs = await Promise.all(Array.from({ length: 50 }, () => mutate(A, "counters", "hits", (v) => ({ n: v.n + 1 }))));
  const fin = await A.getWithVersion("counters", "hits");
  assert.equal(fin.value.n, 50);
  assert.equal(fin.version, 51, "one version step per successful write");
  assert.ok(runs.every((r) => r.ok));
  assert.ok(runs.reduce((a, r) => a + r.conflicts, 0) > 0, "the test really exercised conflicts");
});

test("CONCURRENCY: a quota of 100 units, 20 parallel claims of 10: exactly 10 succeed", async () => {
  await A.addIfAbsent("quota", "q", { left: 100 });
  const runs = await Promise.all(Array.from({ length: 20 }, () => mutate(A, "quota", "q", (v) => (v.left >= 10 ? { left: v.left - 10 } : null))));
  assert.equal(runs.filter((r) => r.ok).length, 10);
  assert.equal(runs.filter((r) => !r.ok).length, 10);
  assert.equal((await A.getWithVersion("quota", "q")).value.left, 0);
});

test("CONCURRENCY across real processes: 4 processes x 25 increments on one counter: exactly 100", async () => {
  const { spawn } = await import("node:child_process");
  await A.addIfAbsent("counters", "multi", { n: 0 });
  const code = `
    const { createStore } = await import("@/core/services/store");
    const s = createStore("inst-a");
    for (let i = 0; i < 25; i++) {
      for (;;) {
        const cur = await s.getWithVersion("counters", "multi");
        const r = await s.updateIf("counters", "multi", cur.version, { n: cur.value.n + 1 });
        if (r.ok) break;
      }
    }
    process.exit(0);`;
  const run = () => new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", "./tests/helpers/register.mjs", "--input-type=module", "-e", code], { env: process.env, stdio: ["ignore", "inherit", "inherit"] });
    c.on("exit", (n) => (n === 0 ? resolve() : reject(new Error(`child exited ${n}`))));
  });
  await Promise.all([run(), run(), run(), run()]);
  const fin = await A.getWithVersion("counters", "multi");
  assert.equal(fin.value.n, 100);
  assert.equal(fin.version, 101);
});
