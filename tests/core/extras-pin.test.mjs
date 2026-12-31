// The version of the catalogue the core CI runs against (tests/extras-pin.json). It must name a release, and the map of services (docs/module-map.data.json) must have been
// made from that very release: moving the pin without the references is the drift this file exists to prevent.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const pin = JSON.parse(fs.readFileSync("tests/extras-pin.json", "utf8"));
const map = JSON.parse(fs.readFileSync("docs/module-map.data.json", "utf8"));

test("the pin names a catalogue release of the public modules repository", () => {
  assert.match(pin.ref, /^v\d+\.\d+\.\d+$/);
  assert.match(pin.repository, /^https:\/\/github\.com\/[\w.-]+\/curiosa-extras\.git$/);
});

test("the map of services was made from the pinned release (move both together)", () => {
  assert.equal(`v${map.catalogueVersion}`, pin.ref, "run node scripts/module-map.mjs --from <catalogue at the pinned tag>, see docs/RELEASE-CHECKLIST.md");
});

test("the CI clones the pinned release and hands it to the tests", () => {
  const yml = fs.readFileSync(".github/workflows/security.yml", "utf8");
  assert.match(yml, /tests\/extras-pin\.json/);
  assert.match(yml, /CURIOSA_EXTRAS_DIR=/);
  assert.ok(yml.indexOf("tests/extras-pin.json") < yml.indexOf("run: npm test"), "the clone comes before the tests");
});
