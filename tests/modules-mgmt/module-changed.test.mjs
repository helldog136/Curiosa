import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { makeRepo } from "../helpers/repo.mjs";

// O5: the installer announces "module changed" (`forgetModule`, `installModule`) and the cache of the "outdated modules" report subscribes to it.
// No caller has to remember to forget the report by hand any more: install, update, removal and reinstall all clear it, from whatever path they were started.
const db = await useTestDb();
const MC = await import("@/core/modules/moduleChanged").catch(() => null);
const R = await import("@/core/modules/registry");
const I = await import("@/core/modules/installer");
const X = await import("@/core/modules/reinstall");
const { getModulesReport, peekModulesReport, updateModules } = await import("@/core/modules/updateStatus");

beforeEach(() => db.reset());
after(() => db.close());

const manifest = (id, version) => ({ apiVersion: 2, id, name: id, version, main: "index.mjs" });
function moduleRepo(id, version = "1.0.0") {
  const repo = makeRepo({ "module.json": manifest(id, version), "index.mjs": "export default {};\n" });
  repo.g("tag", `v${version}`);
  repo.release = (v) => {
    fs.writeFileSync(path.join(repo.dir, "module.json"), JSON.stringify(manifest(id, v)));
    repo.g("commit", "-qam", `release ${v}`); repo.g("tag", `v${v}`);
  };
  return repo;
}
const install = async (repo, ref = "v1.0.0") => assert.equal((await I.installModule(`${repo.url}#${ref}`, { firstInstance: false })).ok, true);

/** Fills the report cache (and checks it is filled). */
async function primed() {
  await getModulesReport(true);
  assert.ok(peekModulesReport(), "the report is kept");
}
/** The report was forgotten: nothing is served until a new check (peek answers null, and starts that check in the background: let it end). */
async function assertForgotten(label) {
  assert.equal(peekModulesReport(), null, label);
  await getModulesReport();
}
/** Records the ids announced while `fn` runs. */
async function announced(fn) {
  const seen = [];
  const off = MC ? MC.onModuleChanged((id) => seen.push(id)) : () => {};
  try { await fn(); } finally { off(); }
  return seen;
}

test("the announcement point exists and is dependency-free (a module of its own, imported by the registry and by updateStatus)", () => {
  assert.ok(MC, "src/core/modules/moduleChanged.ts exists");
  const src = fs.readFileSync("src/core/modules/moduleChanged.ts", "utf8");
  assert.deepEqual(src.match(/^import .*$/gm) ?? [], [], "no import: it can be imported from anywhere without a cycle");
});

test("forgetModule announces the module id to every subscriber; a subscriber that leaves is not called again; a subscriber that throws does not stop the others", async () => {
  const a = [], b = [];
  const offA = MC.onModuleChanged((id) => a.push(id));
  const offB = MC.onModuleChanged((id) => b.push(id));
  const offBad = MC.onModuleChanged(() => { throw new Error("broken subscriber"); });
  try {
    R.forgetModule("demo");
    R.forgetModule("other", { id: "other", version: "1.0.0", commit: null });
    offA();
    R.forgetModule("third");
  } finally { offA(); offB(); offBad(); }
  assert.deepEqual(a, ["demo", "other"]);
  assert.deepEqual(b, ["demo", "other", "third"]);
});

test("updateStatus is subscribed: any forgetModule clears the kept report (even for a module it knows nothing about)", async () => {
  await primed();
  R.forgetModule("any-module");
  await assertForgotten("subscribed at load");
});

test("installation by a path that never forgot the report (a plain installModule: starter, suggestion, maintenance, social…) announces the module and clears the report", async () => {
  await primed();
  const seen = await announced(async () => { await install(moduleRepo("alpha")); });
  await assertForgotten("install");
  assert.ok(seen.includes("alpha"), "announced");
});

test("update by a path that never forgot the report (plain updateModule) announces the module and clears the report", async () => {
  const repo = moduleRepo("alpha"); await install(repo);
  repo.release("1.1.0");
  await primed();
  const seen = await announced(async () => { assert.equal((await I.updateModule("alpha")).ok, true); });
  await assertForgotten("update");
  assert.ok(seen.includes("alpha"));
});

test("removal by a path that never forgot the report (plain uninstallModule) announces the module and clears the report", async () => {
  await install(moduleRepo("alpha"));
  await primed();
  const seen = await announced(async () => { assert.equal((await I.uninstallModule("alpha", { keepData: true })).ok, true); });
  await assertForgotten("removal");
  assert.ok(seen.includes("alpha"));
});

test("reinstallation (plain reinstallModule) announces the module and clears the report", async () => {
  const repo = moduleRepo("alpha"); await install(repo);
  await primed();
  const seen = await announced(async () => { assert.equal((await X.reinstallModule("alpha")).ok, true); });
  await assertForgotten("reinstall");
  assert.ok(seen.includes("alpha"));
});

test("« Update all » keeps its shortcut: the modules it updates leave the report WITHOUT a new network check (the report is not forgotten for them)", async () => {
  const repo = moduleRepo("alpha"); await install(repo);
  repo.release("1.0.1");
  const before = await getModulesReport(true);
  assert.deepEqual(before.outdated.map((o) => o.id), ["alpha"]);
  const summary = await updateModules(["alpha"]);
  assert.deepEqual(summary.updated, ["alpha"]);
  assert.deepEqual(peekModulesReport()?.outdated, [], "still served, alpha no longer outdated");
});

test("nobody under src/ forgets the report by hand any more: the single way is the announcement of the installer", () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|mjs|js)$/.test(entry.name) && /forgetModulesReport/.test(fs.readFileSync(full, "utf8"))) offenders.push(full);
    }
  };
  walk("src");
  assert.deepEqual(offenders, [], "forgetModulesReport is gone: use the announcement (moduleChanged.ts)");
});
