// The map of services and topics of the catalogue (docs/MODULE-MAP.md) is GENERATED, never written by hand: it is the rendering of the snapshot docs/module-map.data.json,
// and the snapshot is read from the manifests (node scripts/module-map.mjs --from <catalogue directory>).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { extract, render, SNAPSHOT, MAP } = await import("../../scripts/module-map.mjs");
const { makeTempDir } = await import("../helpers/tmp.mjs");
const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT, "utf8"));

test("module map: docs/MODULE-MAP.md is exactly the rendering of the snapshot (the --check of the generator)", () => {
  assert.equal(fs.readFileSync(MAP, "utf8"), render(snapshot), "run: node scripts/module-map.mjs");
});

test("module map: the renderer is deterministic, sorted, and reads offers, requires (optional or not), provides and consumes", () => {
  const snap = { catalogueVersion: "9.8.7", modules: { b: { offers: ["x.s"], requires: [], requiresOptional: [], provides: ["x.t"], consumes: [] }, a: { offers: [], requires: ["x.s"], requiresOptional: ["y.s"], provides: [], consumes: ["x.t"] } } };
  const text = render(snap);
  assert.equal(render(structuredClone(snap)), text);
  assert.match(text, /\| `x\.s` \| `b` \| `a` \| — \|/);
  assert.match(text, /\| `y\.s` \| — \| — \| `a` \|/);
  assert.match(text, /\| `x\.t` \| `b` \| `a` \|/);
  assert.match(text, /as of catalogue version 9\.8\.7/);
  assert.doesNotMatch(render({ modules: {} }), /as of catalogue version/, "an unknown version is not invented");
  assert.doesNotMatch(text, /declare today|take part:/);
  assert.match(text, /\*Required by\* lists the modules that cannot work without the service.*\*Used if present\*.*\*Consumed by\*/);
  assert.match(text, /2 modules take part, through 2 services and 1 topics\./);
});

test("module map: extract keeps only what a manifest declares, sorted, ignores a malformed entry", (t) => {
  const dir = makeTempDir("modmap-", { t });
  {
    for (const [id, m] of Object.entries({
      z: { offers: [{ service: "a.b" }, { service: "a.b" }, { nope: 1 }], requires: [{ service: "c.d", optional: true }, { service: "e.f" }], provides: [{ topic: "t.1" }], consumes: [{ topic: "t.0" }] },
      y: { name: "nothing to declare" },
      x: { offers: "not a list", requires: [null, 3] },
    })) { fs.mkdirSync(path.join(dir, "modules", id), { recursive: true }); fs.writeFileSync(path.join(dir, "modules", id, "module.json"), JSON.stringify(m)); }
    assert.deepEqual(extract(dir), { catalogueVersion: null, modules: { z: { offers: ["a.b"], requires: ["e.f"], requiresOptional: ["c.d"], provides: ["t.1"], consumes: ["t.0"] } } });
  }
});

test("module map: the tutorial points to the map at its head", () => {
  assert.match(fs.readFileSync("docs/CREATE-A-MODULE.md", "utf8").slice(0, 2500), /\[MODULE-MAP\.md\]\(MODULE-MAP\.md\)/);
});

// The catalogue is not in this repository: when it sits next to it (or at CURIOSA_EXTRAS_DIR), the snapshot must be the current one; otherwise this part is skipped.
const EXTRAS = process.env.CURIOSA_EXTRAS_DIR ?? path.resolve("..", "curiosa-extras");
test("module map: the snapshot is the current catalogue (when it is present)", { skip: !fs.existsSync(path.join(EXTRAS, "modules")) && "curiosa-extras is not next to this repository" }, () => {
  assert.deepEqual(snapshot, extract(EXTRAS), "the catalogue changed: run node scripts/module-map.mjs --from <catalogue directory>");
});

test("module map: the snapshot is documentation only: no code of the core or of its scripts reads it, and the T-019 guard does not scan docs/", () => {
  const readers = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx|mjs|js)$/.test(e.name) && /module-map\.data/.test(fs.readFileSync(p, "utf8"))) readers.push(p.split(path.sep).join("/")); } };
  walk("src");
  walk("scripts");
  assert.deepEqual(readers, ["scripts/module-map.mjs"], "only the generator names the snapshot (src/ never does)");
  assert.match(fs.readFileSync(MAP, "utf8"), /Documentation snapshot, never read by the code of the core/);
  const guard = fs.readFileSync("tests/core/module-coupling-guard.test.mjs", "utf8");
  assert.doesNotMatch(guard, /module-map\.data|MODULE-MAP/, "the frozen list of the guard does not carry the snapshot");
});

test("module map: refreshing the snapshot is a line of the release checklist", () => {
  assert.match(fs.readFileSync("docs/RELEASE-CHECKLIST.md", "utf8"), /node scripts\/module-map\.mjs --from/);
});
