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
  assert.match(yml, /node scripts\/extras-pin\.mjs clone "\$RUNNER_TEMP\/curiosa-extras"/, "the clone goes through the script that checks the pin first");
  assert.match(yml, /CURIOSA_EXTRAS_DIR=/);
  assert.ok(yml.indexOf("scripts/extras-pin.mjs") < yml.indexOf("run: npm test"), "the clone comes before the tests");
});

// ── The script that reads the pin (CI and `npm run test:extras`) ───────────────────────────────────────────────────────────────────────

const Pin = await import("../../scripts/extras-pin.mjs");
const Dev = await import("../../scripts/test-extras.mjs");
import path from "node:path";

const { makeTempDir } = await import("../helpers/tmp.mjs");
const withPin = (value) => { const f = path.join(makeTempDir("pin-"), "pin.json"); fs.writeFileSync(f, typeof value === "string" ? value : JSON.stringify(value)); return f; };

test("the pin is checked BEFORE anything is cloned: a public repository of the project and a release tag, nothing git could read as an option", () => {
  assert.deepEqual(Pin.readPin(), { repository: pin.repository, ref: pin.ref });
  const ok = { repository: "https://github.com/someone/curiosa-extras.git", ref: "v2.0.1" };
  assert.deepEqual(Pin.readPin(withPin(ok)), ok);
  for (const bad of [
    { ...ok, ref: "--upload-pack=x" }, { ...ok, ref: "main" }, { ...ok, ref: "v1.2" }, { ...ok, ref: "v1.2.3; rm" }, { ...ok, ref: undefined },
    { ...ok, repository: "-c core.sshCommand=x" }, { ...ok, repository: "https://example.org/curiosa-extras.git" }, { ...ok, repository: "git@github.com:a/curiosa-extras.git" },
    { ...ok, repository: "https://github.com/a/other-repo.git" }, { ...ok, repository: "file:///tmp/curiosa-extras.git" }, "not json", "[]",
  ]) assert.throws(() => Pin.readPin(withPin(bad)), /extras-pin|pin\.json/, JSON.stringify(bad));
  assert.throws(() => Pin.readPin("/nonexistent/pin.json"), /cannot be read/);
});

test("the clone arguments put `--` before the address, and take the tag, not a branch", () => {
  const args = Pin.cloneArgs({ repository: "https://github.com/a/curiosa-extras.git", ref: "v1.2.3" }, "/tmp/x");
  assert.deepEqual(args, ["clone", "--depth", "1", "--branch", "v1.2.3", "--", "https://github.com/a/curiosa-extras.git", "/tmp/x"]);
  assert.ok(args.indexOf("--") < args.indexOf("https://github.com/a/curiosa-extras.git"));
});

test("`npm run test:extras` runs exactly the files that read the modules repository (found by what they say), and the skipped ones say how", () => {
  const files = Dev.extrasTestFiles();
  for (const f of ["tests/architecture.test.mjs", "tests/core/admin-map.test.mjs", "tests/core/module-map.test.mjs", "tests/core/module-family.test.mjs", "tests/services/rawg-consumers.test.mjs", "tests/services/mcp-manifest-areas.test.mjs", "tests/core/overlay-module-kit.test.mjs"]) assert.ok(files.includes(f), f);
  assert.ok(files.length >= 10, `${files.length} files`);
  assert.equal(JSON.parse(fs.readFileSync("package.json", "utf8")).scripts["test:extras"], "node scripts/test-extras.mjs");
  for (const f of ["tests/services/mcp-manifest-areas.test.mjs", "tests/services/mcp-tool-labels.test.mjs", "tests/services/rawg-consumers.test.mjs", "tests/core/admin-map.test.mjs", "tests/core/module-family.test.mjs", "tests/core/legacy-labels.test.mjs", "tests/core/overlay-module-kit.test.mjs"])
    assert.match(fs.readFileSync(f, "utf8"), /npm run test:extras/, `${f}: its skip message names the command`);
});

test("a folder left by an earlier run is reused only when it is the pinned tag, untouched, and the tests' own user's", async () => {
  const { spawnSync } = await import("node:child_process");
  const dir = path.join(makeTempDir("extras-"), "checkout");
  fs.mkdirSync(path.join(dir, "modules"), { recursive: true });
  fs.writeFileSync(path.join(dir, "modules", "one.txt"), "one");
  const git = (...a) => assert.equal(spawnSync("git", ["-C", dir, ...a], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } }).status, 0, a.join(" "));
  git("init", "-q"); git("-c", "user.name=t", "-c", "user.email=t@example.org", "add", "-A"); git("-c", "user.name=t", "-c", "user.email=t@example.org", "commit", "-q", "-m", "x");
  const pinned = { repository: pin.repository, ref: "v9.9.9" };
  assert.equal(Pin.isPinnedCheckout(dir, pinned), false, "no tag at all: not the pinned release");
  git("tag", "v9.9.9");
  assert.equal(Pin.isPinnedCheckout(dir, pinned), true, "the pinned tag, nothing changed");
  assert.equal(Pin.isPinnedCheckout(dir, { ...pinned, ref: "v9.9.8" }), false, "another tag is another release");
  fs.mkdirSync(path.join(dir, "modules", "planted"));
  fs.writeFileSync(path.join(dir, "modules", "planted", "module.json"), "{}");
  assert.equal(Pin.isPinnedCheckout(dir, pinned), false, "a module put there by someone else is not the release");
  fs.rmSync(path.join(dir, "modules", "planted"), { recursive: true });
  fs.writeFileSync(path.join(dir, "modules", "one.txt"), "changed");
  assert.equal(Pin.isPinnedCheckout(dir, pinned), false, "a changed file is not the release");
  assert.equal(Pin.isPinnedCheckout(path.join(dir, "nothing-here"), pinned), false, "no folder: clone");
});
