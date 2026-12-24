import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Start-up (src/instrumentation.ts) walks ONE table of steps (src/core/startupSteps.ts). A step that is a one-time conversion is in the migration registry
// (src/core/updates/migrations-registry.json, docs/MIGRATIONS.md rule 2); the three one-time records of the assistant right state are chained in ONE function.
const read = (f) => fs.readFileSync(f, "utf8");
const registry = JSON.parse(read("src/core/updates/migrations-registry.json"));
const TABLE = "src/core/startupSteps.ts";
const RIGHT_RECORDS = ["recordRightBaselineOnce", "recordAreasOnce", "recordEngineToolsOnce"];

// The one-time conversions that start-up launches: the function each one calls. A new one is added by a new row of the table, not here (see the test "every dynamic import ...").
const KNOWN_ONCE = {
  "startup-sweep": "runLegacySweep",
  "first-instances": "runFirstInstances",
  "instance-features": "adoptAllInstanceFeatures",
  "ai-rights-record": "recordRightStateOnce",
  "ai-owner-attribution": "attributeOwnerlessAccesses",
};

function sourceFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out); else if (/\.(ts|tsx)$/.test(e.name)) out.push(p.replaceAll("\\", "/"));
  }
  return out;
}
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

/** Source text of every file that can launch a step at start-up (the walker and the table). */
const startupSource = () => [read("src/instrumentation.ts"), fs.existsSync(TABLE) ? read(TABLE) : ""].join("\n");

test("the table of start-up steps exists, and instrumentation.ts only walks it", () => {
  assert.ok(fs.existsSync(TABLE), `${TABLE} is missing`);
  const boot = read("src/instrumentation.ts");
  assert.match(boot, /runStartupSteps\(\)/);
  assert.ok(boot.split("\n").length <= 15, "instrumentation.ts only walks the table: no step of its own");
  assert.doesNotMatch(stripComments(boot), /await import\("@\/core\/(?!startupSteps)/, "a step belongs in the table, not in instrumentation.ts");
});

test("every one-time conversion that start-up launches has an entry in the migration registry", () => {
  const ids = new Set(registry.active.map((m) => m.id));
  const code = startupSource();
  const missing = Object.entries(KNOWN_ONCE).filter(([id, fn]) => code.includes(fn) && !ids.has(id));
  assert.deepEqual(missing.map(([id, fn]) => `${fn} -> ${id}`), [], "add the entry to migrations-registry.json (docs/MIGRATIONS.md)");
  for (const [id, fn] of Object.entries(KNOWN_ONCE)) assert.ok(code.includes(fn), `${id}: start-up no longer launches ${fn}: delete the entry, or put the step back`);
});

test("every step of the table with a registryId points at an active registry entry, and the registry entries launched at start-up are in the table", async () => {
  assert.ok(fs.existsSync(TABLE), `${TABLE} is missing`);
  const { STARTUP_STEPS } = await import("@/core/startupSteps");
  const active = new Map(registry.active.map((m) => [m.id, m]));
  const stepIds = new Set();
  for (const s of STARTUP_STEPS) {
    if (s.registryId === null) { assert.ok(String(s.why ?? "").length > 10, `${s.name}: a step that is not a conversion says why`); continue; }
    assert.ok(active.has(s.registryId), `${s.name}: registryId "${s.registryId}" is not in the registry`);
    stepIds.add(s.registryId);
  }
  const source = read(TABLE);
  for (const m of registry.active) {
    const launched = (m.present?.files ?? []).some((f) => source.includes(`"@/${f.replace(/^src\//, "").replace(/\.tsx?$/, "")}"`)) || (m.present?.symbols ?? []).some((sym) => new RegExp(`\\b${sym}\\b`).test(stripComments(source)));
    if (launched) assert.ok(stepIds.has(m.id), `${m.id}: its code is launched at start-up but no step of the table carries registryId "${m.id}"`);
  }
  for (const id of Object.keys(KNOWN_ONCE)) assert.ok(stepIds.has(id), `${id}: no step of the table carries it`);
});

test("each step of the table loads what it runs, when it runs", async () => {
  assert.ok(fs.existsSync(TABLE));
  const { STARTUP_STEPS } = await import("@/core/startupSteps");
  const count = (stripComments(read(TABLE)).match(/await import\("@\//g) ?? []).length;
  assert.ok(count >= STARTUP_STEPS.length - 1, "each step loads what it runs, when it runs");
});

test("the order of the start-up steps is unchanged", async () => {
  assert.ok(fs.existsSync(TABLE));
  const { STARTUP_STEPS } = await import("@/core/startupSteps");
  assert.deepEqual(STARTUP_STEPS.map((s) => s.name), [
    "legacy-sweep", "data-version-marker", "interrupted-swaps", "first-instances", "feature-adoption", "right-state", "roles",
    "orphan-access-sweep", "owner-attribution", "update-reconcile",
    "update-scheduler", "stats-scheduler", "task-scheduler", "auto-backup-scheduler", "maintenance-warmup",
  ]);
  assert.equal(new Set(STARTUP_STEPS.map((s) => s.name)).size, STARTUP_STEPS.length);
});

test("a step that throws is journaled and the next steps still run; the marker follows the sweep", async () => {
  assert.ok(fs.existsSync(TABLE));
  const { runStartupSteps } = await import("@/core/startupSteps");
  const ran = [];
  const lines = [];
  const original = console.error;
  console.error = (...a) => lines.push(a.join(" "));
  try {
    const ctx = await runStartupSteps([
      { name: "a", registryId: null, why: "a test step, not a conversion", failure: "[x] a failed:", run: () => { throw new Error("boom"); } },
      { name: "b", registryId: null, why: "a test step, not a conversion", failure: "[x] b failed:", failureDetail: "name", run: async () => { throw new TypeError("no"); } },
      { name: "c", registryId: null, why: "a test step, not a conversion", failure: null, run: () => { throw new Error("silent"); } },
      { name: "d", registryId: null, why: "a test step, not a conversion", failure: "[x] d failed:", run: (ctx) => { ctx.converted = true; ran.push("d"); } },
    ]);
    assert.equal(ctx.converted, true);
  } finally { console.error = original; }
  assert.deepEqual(ran, ["d"]);
  assert.deepEqual(lines, ["[x] a failed: boom", "[x] b failed: TypeError"]);
});

test("the three one-time records of the right state are never called outside the function that chains them", () => {
  const offenders = [];
  for (const f of sourceFiles("src")) {
    if (f === "src/core/modules/mcpRightAck.ts") continue;
    const code = stripComments(read(f));
    for (const name of RIGHT_RECORDS) if (new RegExp(`\\b${name}\\b`).test(code)) offenders.push(`${f}: ${name}`);
  }
  assert.deepEqual(offenders, [], "call recordRightStateOnce() (src/core/modules/mcpRightAck.ts) instead");
  const own = stripComments(read("src/core/modules/mcpRightAck.ts"));
  const order = RIGHT_RECORDS.map((n) => own.indexOf(`await ${n}()`));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], "baseline, then areas, then engine tools: in this order, inside recordRightStateOnce");
  // The callers: start-up and the installer (before an install and before an update).
  assert.match(stripComments(read(TABLE)), /recordRightStateOnce\(\)/);
  assert.equal((stripComments(read("src/core/modules/installer.ts")).match(/recordRightStateOnce\(\)/g) ?? []).length, 2);
});
