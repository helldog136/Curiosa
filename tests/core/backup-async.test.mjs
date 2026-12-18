import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { useTestDb } from "../helpers/db.mjs";
import { makeTempDir } from "../helpers/tmp.mjs";

const db = await useTestDb();
const B = await import("@/core/backup/export");
const Rs = await import("@/core/backup/restore");
const S = await import("@/core/services/store");
const T = await import("@/core/backup/tar");
const C = await import("@/core/backup/crypto");

const FIX = path.join(import.meta.dirname, "..", "fixtures", "backup");
const PW = "un-mot-de-passe-solide";
beforeEach(() => db.reset());
after(() => db.close());

const sample = () => [
  { path: "README.txt", content: Buffer.from("bonjour\n") },
  { path: "readable/é/ü.md", content: Buffer.from("---\ntitle: \"Été\"\n---\n") },
  { path: "data/gros.bin", content: crypto.randomBytes(3 * 1024 * 1024 + 17) },
  { path: "vide.txt", content: Buffer.alloc(0) },
];
const same = (a, b) => assert.deepEqual(a.map((f) => [f.path, f.content.toString("hex")]), b.map((f) => [f.path, f.content.toString("hex")]));

test("archive: the asynchronous version writes EXACTLY the same bytes as the synchronous one, and the other way round for reading", async () => {
  const files = sample();
  const syncBytes = T.createTarGz(files, 1_700_000_000);
  const asyncBytes = await T.createTarGzAsync(files, 1_700_000_000);
  assert.ok(syncBytes.equals(asyncBytes));
  same(await T.readTarGzAsync(syncBytes), files);
  same(T.readTarGz(asyncBytes), files);
  await assert.rejects(T.readTarGzAsync(Buffer.from("pas un gzip")));
  await assert.rejects(T.readTarGzAsync(syncBytes, { maxBytes: 1000 }), "the decompression bound holds in asynchronous mode too");
});

test("encryption: synchronous and asynchronous read each other; wrong password and foreign file refused", async () => {
  const plain = T.createTarGz(sample(), 5);
  const a = await C.encryptBackupAsync(plain, PW, 2000);
  const b = C.encryptBackup(plain, PW, 2000);
  assert.deepEqual([a.length, b.length], [b.length, a.length]);
  for (const enc of [a, b]) {
    for (const dec of [C.decryptBackup(enc, PW, 2000), await C.decryptBackupAsync(enc, PW, 2000)]) { assert.equal(dec.ok, true); assert.ok(dec.plain.equals(plain)); }
    assert.deepEqual(await C.decryptBackupAsync(enc, "un-autre-mot-de-passe", 2000), C.decryptBackup(enc, "un-autre-mot-de-passe", 2000));
    assert.equal((await C.decryptBackupAsync(enc, "un-autre-mot-de-passe", 2000)).error, "wrong-password");
  }
  assert.equal((await C.decryptBackupAsync(Buffer.from("x".repeat(100)), PW)).error, "not-a-backup");
  await assert.rejects(C.encryptBackupAsync(plain, "court"), /password-too-short/);
});

test("compatibility: an archive made by the OLD code (fixture) is read, and what we write is read by openssl (format unchanged)", async () => {
  const enc = fs.readFileSync(path.join(FIX, "ancien-code.chiffre.bin"));
  const dec = await C.decryptBackupAsync(enc, "mot-de-passe-de-reference");
  assert.equal(dec.ok, true);
  assert.ok(dec.plain.equals(fs.readFileSync(path.join(FIX, "ancien-code.plain.tar.gz"))));
  const files = await T.readTarGzAsync(dec.plain);
  assert.deepEqual(files.map((f) => f.path), ["README.txt", "readable/a/é-1.md", "data/big.json"]);
  assert.equal(JSON.parse(files[2].content.toString()).length, 300);
  // The current code rewrites the same archive, byte for byte (same tar, same gzip).
  assert.ok((await T.createTarGzAsync(files, 1_700_000_000)).equals(dec.plain));
  assert.equal((C.decryptBackup(enc, "mot-de-passe-de-reference")).ok, true);
  // Written now, read back by openssl.
  if (spawnSync("openssl", ["version"]).status === 0) {
    const tmp = makeTempDir("bk-");
    try {
      const out = await C.encryptBackupAsync(dec.plain, "mot-de-passe-de-reference", 1000);
      fs.writeFileSync(path.join(tmp, "b.enc"), out);
      const plain = execFileSync("openssl", ["enc", "-d", "-aes-256-cbc", "-pbkdf2", "-iter", "1000", "-md", "sha256", "-in", path.join(tmp, "b.enc"), "-pass", "pass:mot-de-passe-de-reference"]);
      assert.ok(plain.equals(dec.plain));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
});

test("round trip: a real backup exported (asynchronously) restores with the synchronous AND the asynchronous reading", async () => {
  await db.prisma.user.create({ data: { email: "o@example.org", name: "O", role: "owner", passwordHash: "h" } });
  await db.prisma.moduleInstance.create({ data: { id: "inst-1", moduleId: "carnet", key: "carnet-1", basePath: null, nickname: "i" } });
  await S.createStore("inst-1").addMany("notes", Array.from({ length: 50 }, (_, n) => ({ data: { n }, key: `k${n}` })));
  const made = await B.createBackup(PW, { iterations: 1000 });
  const viaSync = Rs.openBackup(made.buffer, PW, 1000);
  const viaAsync = await Rs.openBackupAsync(made.buffer, PW, 1000);
  assert.equal(viaSync.ok && viaAsync.ok, true);
  assert.deepEqual(viaAsync.backup.data.records, viaSync.backup.data.records);
  assert.equal(viaAsync.backup.data.records.length, 50);
  assert.equal((await Rs.openBackupAsync(made.buffer, "mauvais-mot-de-passe", 1000)).error, "wrong-password");
  await db.prisma.moduleRecord.deleteMany();
  assert.equal((await Rs.applyRestore(viaAsync.backup, { confirmCustom: [], actor: "o" })).ok, true);
  assert.equal(await db.prisma.moduleRecord.count(), 50);
  // Tampering with a file of the archive is always detected.
  const files = T.readTarGz(made.plain);
  files.find((f) => f.path === "data/users.json").content = Buffer.from("[]");
  assert.equal((await Rs.parseBackupAsync(T.createTarGz(files))).error, "tampered");
});

// What the timing tests measure (T-095). A 10 ms timer is late for two very different reasons:
//  - OUR code ran synchronously without yielding (the bug these tests exist to catch): the main thread spent that time on the CPU;
//  - the operating system did not run the process at all (other test files on the same CPUs, a busy host): wall-clock time passed, but the main
//    thread used NO CPU. `npm test` runs 6 files at once on 4 CPUs; under that load a CPU-bound process waits for its turn far longer than an idle one,
//    which is why wall-clock lag (even compared with an idle "jitter" probe) went over 200 ms with no long section in our code.
// So each gap between two timer ticks is measured twice: its wall-clock lag (reported) and the CPU time the main thread used during it
// (`process.threadCpuUsage`, this thread only: work handed to the thread pool, such as PBKDF2 or gzip, is not counted, because it never blocks the loop).
// `busy` = that CPU time minus the 10 ms interval itself: the lag OUR thread caused, whatever the load. The bound is asserted on `busy`, strictly, once.
const threadCpuMs = typeof process.threadCpuUsage === "function" ? () => { const u = process.threadCpuUsage(); return (u.user + u.system) / 1000; } : null;
const LIMIT_MS = 200;

/** Runs `work` under a 10 ms timer: `worst` = worst wall-clock lag; `busy` = worst lag caused by this thread's own CPU work (wall lag where `threadCpuUsage` is missing, Node < 22.19). */
async function measureLag(work) {
  let worst = 0, busy = 0, last = performance.now(), lastCpu = threadCpuMs?.() ?? 0;
  const timer = setInterval(() => {
    const now = performance.now(), lag = now - last - 10;
    const cpu = threadCpuMs?.() ?? 0;
    worst = Math.max(worst, lag);
    busy = Math.max(busy, threadCpuMs ? Math.min(lag, cpu - lastCpu - 10) : lag);
    last = now; lastCpu = cpu;
  }, 10);
  try {
    const result = await work();
    await new Promise((r) => setImmediate(r));
    return { result, worst, busy };
  } finally { clearInterval(timer); }
}

function assertNoBlock(label, r) {
  console.log(`  ${label}: own blocking ${Math.round(r.busy)} ms (wall-clock lag ${Math.round(r.worst)} ms)`);
  assert.ok(r.busy < LIMIT_MS, `${label}: the event loop was blocked ${Math.round(r.busy)} ms by synchronous work (wall-clock lag ${Math.round(r.worst)} ms, limit ${LIMIT_MS} ms)`);
}

/** Spends `ms` of this thread's CPU without yielding: a real synchronous block, however loaded the machine is. */
function spinCpu(ms) {
  if (!threadCpuMs) { const end = performance.now() + ms; while (performance.now() < end); return; }
  const end = threadCpuMs() + ms;
  while (threadCpuMs() < end);
}

const seedOwner = async () => {
  await db.prisma.user.create({ data: { email: "o@example.org", name: "O", role: "owner", passwordHash: "h" } });
  await db.prisma.moduleInstance.create({ data: { id: "inst-1", moduleId: "carnet", key: "carnet-1", basePath: null, nickname: "i" } });
};

test("event loop: exporting then restoring 20,000 records never blocks a timer for more than 200 ms", { timeout: 300_000 }, async () => {
  await seedOwner();
  const s = S.createStore("inst-1");
  for (let i = 0; i < 20; i++) await s.addMany("big", Array.from({ length: 1000 }, (_, n) => ({ data: { n, i, texte: "lorem ipsum ".repeat(8) }, key: `k${i}-${n}` })));
  assert.equal(await db.prisma.moduleRecord.count(), 20_000);

  // Real password: 600,000 iterations (they used to block for 2 to 3 s).
  const exported = await measureLag(() => B.createBackup(PW));
  assertNoBlock("export", exported);
  assert.equal(exported.result.manifest.counts.records, 20_000);

  const restored = await measureLag(async () => {
    const opened = await Rs.openBackupAsync(exported.result.buffer, PW);
    assert.equal(opened.ok, true);
    const again = await Rs.parseBackupAsync(opened.plain);
    assert.equal(again.ok, true);
    return opened;
  });
  assertNoBlock("reading for restore", restored);
  assert.equal(restored.result.backup.data.records.length, 20_000);

  const applied = await measureLag(async () => {
    await db.prisma.moduleRecord.deleteMany();
    return Rs.applyRestore(restored.result.backup, { confirmCustom: [], actor: "o" });
  });
  assertNoBlock("writing the restore", applied);
  assert.equal(applied.result.ok, true);
  assert.equal(await db.prisma.moduleRecord.count(), 20_000);
});

test("the measure is valid: the SYNCHRONOUS key derivation (old code) blocks the timer by more than 50 ms; the asynchronous one does not", async () => {
  const plain = Buffer.from("x".repeat(1000));
  const lag = await measureLag(async () => { await new Promise((r) => setTimeout(r, 20)); C.encryptBackup(plain, PW); await new Promise((r) => setTimeout(r, 20)); });
  assert.ok(lag.busy > 50, `measured ${Math.round(lag.busy)} ms`);
  const fine = await measureLag(() => C.encryptBackupAsync(plain, PW));
  assert.ok(fine.busy < 100, `asynchronous: ${Math.round(fine.busy)} ms`);
});

test("the measure still fails when the export path blocks: a 300 ms synchronous section injected into the export is caught", async () => {
  await seedOwner();
  await S.createStore("inst-1").addMany("notes", Array.from({ length: 20 }, (_, n) => ({ data: { n }, key: `k${n}` })));
  // The export serialises every record with JSON.stringify (readRecords): the first call made during the export spins 300 ms of CPU without yielding.
  const original = JSON.stringify;
  let injected = false;
  JSON.stringify = function (...args) { if (!injected) { injected = true; spinCpu(300); } return original.apply(this, args); };
  let r;
  try { r = await measureLag(() => B.createBackup(PW, { iterations: 1000 })); } finally { JSON.stringify = original; }
  assert.equal(injected, true);
  assert.equal(r.result.manifest.counts.records, 20);
  assert.ok(r.busy >= 250, `own blocking measured ${Math.round(r.busy)} ms`);
  assert.throws(() => assertNoBlock("export", r), /export: the event loop was blocked/);
});

test("the measure ignores CPU starvation: the process paused by the system 3 x 300 ms while sliced work runs is not counted as blocking", { skip: !threadCpuMs || process.platform === "win32" ? "needs process.threadCpuUsage and SIGSTOP" : false, timeout: 30_000 }, async () => {
  // A helper process stops THIS process (SIGSTOP) for 300 ms, three times: exactly what a starved process lives through (wall-clock time passes,
  // no CPU). It always sends SIGCONT, even if its wait is interrupted.
  const pauser = `const pid = Number(process.argv[1]); const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
process.stdout.write("ready\\n"); sleep(100);
for (let i = 0; i < 3; i++) { process.kill(pid, "SIGSTOP"); try { sleep(300); } finally { process.kill(pid, "SIGCONT"); } sleep(100); }`;
  const child = spawn(process.execPath, ["-e", pauser, String(process.pid)], { stdio: ["ignore", "pipe", "inherit"] });
  let done = false;
  const exited = new Promise((resolve) => child.on("exit", (code) => { done = true; resolve(code); }));
  await new Promise((resolve) => child.stdout.once("data", resolve));
  // Sliced work, like runAsync: 3 ms of CPU, then a yield, until the helper is done.
  const r = await measureLag(async () => { while (!done) { spinCpu(3); await new Promise((res) => setImmediate(res)); } return exited; });
  assert.equal(r.result, 0);
  assert.ok(r.worst >= 250, `the pauses must show on the wall clock (the old measure would have failed): ${Math.round(r.worst)} ms`);
  assert.ok(r.busy < 50, `own blocking measured ${Math.round(r.busy)} ms`);
  assertNoBlock("sliced work under starvation", r);
});
