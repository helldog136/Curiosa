// Modules in beta for EVERY catalogue (core 0.59.0): the official one, a personal one (a third-party repository the owner registered) and the extra index
// (MODULES_INDEX_URL). Same file name and format everywhere, `confirmBeta` everywhere, fail-closed per catalogue. Local fixture repositories mapped with `insteadOf`,
// a stubbed fetch for the extra index; invented names, no network.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";
import { makeRepo } from "../helpers/repo.mjs";
import { createCatalogue } from "../helpers/catalogue.mjs";
import { TEST_CORE } from "../helpers/skins.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { setCoreVersionForTests } = await import("@/core/modules/compat");
setCoreVersionForTests(TEST_CORE);
const P = await import("@/core/modules/personalCatalogues");
const R = await import("@/core/modules/recognized");
const C = await import("@/core/modules/catalogue");
const I = await import("@/core/modules/installer");
const B = await import("@/core/modules/betaChannel");

const CAT_A = "https://github.com/test-owner/third-cat";      // a third-party catalogue with a beta-index.json
const CAT_B = "https://github.com/test-owner/plain-cat";      // a third-party catalogue without one: no beta there
const code = 'export default { marker: "v1" };\n';
const man = (id) => ({ apiVersion: 2, id, name: id, version: "1.0.0", main: "index.mjs" });

/** A catalogue repository of a third party: `stable` ids in catalogue/index.json, `beta` ids in catalogue/beta-index.json (only when there is one). */
function makeCatalogue(https, { stable = [], beta = null }) {
  const files = {};
  const entry = (id) => ({ id, name: id, description: "d", repo: https, subdir: `modules/${id}`, ref: `${id}-v1.0.0`, version: "1.0.0", apiVersion: 2 });
  for (const id of [...stable, ...(beta ?? [])]) { files[`modules/${id}/module.json`] = man(id); files[`modules/${id}/index.mjs`] = code; }
  files["catalogue/index.json"] = { version: 1, modules: stable.map(entry) };
  if (beta) files["catalogue/beta-index.json"] = { version: 1, modules: beta.map(entry) };
  const repo = makeRepo(files);
  for (const id of [...stable, ...(beta ?? [])]) repo.g("tag", "-f", `${id}-v1.0.0`);
  fs.appendFileSync(process.env.GIT_CONFIG_GLOBAL, `[url "${repo.url}"]\n\tinsteadOf = ${https}\n`);
  return repo;
}
/** The repository stops answering (its address no longer maps to anything). */
const cut = (repo) => { fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, fs.readFileSync(process.env.GIT_CONFIG_GLOBAL, "utf8").replace(`[url "${repo.url}"]`, '[url "/nonexistent/repo"]')); R.clearRecognizedCache(); };

let official;
const realFetch = globalThis.fetch;
beforeEach(async () => {
  await db.reset();
  delete process.env.MODULES_INDEX_URL;
  globalThis.fetch = realFetch;
  process.env.CURIOSA_ALLOW_LOCAL_MODULES = "1";
  fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");
  official = createCatalogue();
  process.env.CURIOSA_CATALOGUE_REPO = official.https;
  await official.add("blog");
  R.clearRecognizedCache();
});
after(() => { globalThis.fetch = realFetch; db.close(); });

test("a third-party catalogue: its beta-index.json is read like the official one; a catalogue without one has no beta", async () => {
  makeCatalogue(CAT_A, { stable: ["lune-douce"], beta: ["aube-claire"] });
  makeCatalogue(CAT_B, { stable: ["etoile-nord"] });
  assert.equal((await P.addCatalogue(CAT_A, "Camille", "o")).ok, true);
  assert.equal((await P.addCatalogue(CAT_B, "Sacha", "o")).ok, true);
  assert.deepEqual((await C.getCatalogue()).map((e) => e.id).sort(), ["blog", "etoile-nord", "lune-douce"], "hidden by default, whatever the catalogue");
  const all = await C.getCatalogue({ withBeta: true });
  const beta = all.find((e) => e.id === "aube-claire");
  assert.deepEqual([beta.channel, beta.origin, beta.personal?.name], ["beta", "extra", "Camille"]);
  assert.equal(all.find((e) => e.id === "etoile-nord").channel, "stable");
  assert.equal(all.filter((e) => e.channel === "beta").length, 1, "the switch counts every source");
});

test("confirmBeta for a third-party beta: refused without it, and still refused without confirmExtra; installed and marked with both", async () => {
  makeCatalogue(CAT_A, { stable: ["lune-douce"], beta: ["aube-claire"] });
  await P.addCatalogue(CAT_A, "Camille", "o");
  assert.deepEqual(await I.installFromCatalogue("aube-claire", { confirmExtra: true }), { ok: false, error: "modules.error.betaConfirm" });
  assert.deepEqual(await I.installFromCatalogue("aube-claire", { confirmBeta: true }), { ok: false, error: "modules.error.extraConfirm" });
  assert.equal((await I.installFromCatalogue("aube-claire", { confirmBeta: true, confirmExtra: true })).ok, true);
  assert.deepEqual(Object.keys(await B.betaMarks()), ["aube-claire"]);
  assert.equal((await B.betaIndex()).stateOf("aube-claire"), "beta");
});

test("fail-closed PER catalogue: a third-party catalogue that cannot be read makes ITS unmarked modules count as beta, and no other", async () => {
  const a = makeCatalogue(CAT_A, { stable: ["lune-douce"], beta: ["aube-claire"] });
  makeCatalogue(CAT_B, { stable: ["etoile-nord"] });
  await P.addCatalogue(CAT_A, "Camille", "o");
  await P.addCatalogue(CAT_B, "Sacha", "o");
  // Unmarked: installed from its address (the address path is unchanged), and a stable module of each catalogue.
  assert.equal((await I.installModule(`${CAT_A}#aube-claire-v1.0.0:modules/aube-claire`)).ok, true);
  assert.equal((await I.installFromCatalogue("lune-douce", { confirmExtra: true })).ok, true);
  assert.equal((await I.installFromCatalogue("etoile-nord", { confirmExtra: true })).ok, true);
  assert.equal((await I.installFromCatalogue("blog")).ok, true);
  assert.deepEqual(await B.betaMarks(), {});
  const up = await B.betaIndex();
  assert.deepEqual(["aube-claire", "lune-douce", "etoile-nord", "blog"].map((id) => up.stateOf(id)), ["beta", null, null, null], "readable: the catalogue says");
  cut(a);
  const down = await B.betaIndex();
  assert.deepEqual(["aube-claire", "lune-douce", "etoile-nord", "blog"].map((id) => down.stateOf(id)), ["beta", "beta", null, null], "catalogue A down: its modules are unknown, B and the official one are not affected");
  assert.deepEqual(await B.withoutBeta(["aube-claire", "lune-douce", "etoile-nord", "blog"]), ["etoile-nord", "blog"]);
});

test("the extra index (MODULES_INDEX_URL): a beta-index.json next to it is read the same way; when it cannot be read, only unattributed modules count as beta", async () => {
  const entry = (id) => ({ id, name: id, description: "d", repo: `https://github.com/test-owner/${id}`, ref: "v1.0.0", version: "1.0.0", apiVersion: 2 });
  const files = { "https://extra.example.test/cat/index.json": { version: 1, modules: [entry("lune-douce")] }, "https://extra.example.test/cat/beta-index.json": { version: 1, modules: [entry("aube-claire")] } };
  let down = false;
  globalThis.fetch = async (url) => {
    const body = files[String(url)];
    if (down) throw new TypeError("fetch failed");
    return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response("no", { status: 404 });
  };
  process.env.MODULES_INDEX_URL = "https://extra.example.test/cat/index.json";
  R.clearRecognizedCache();
  const all = await C.getCatalogue({ withBeta: true });
  assert.deepEqual(all.filter((e) => e.origin === "extra").map((e) => [e.id, e.channel]), [["lune-douce", "stable"], ["aube-claire", "beta"]]);
  assert.deepEqual(await I.installFromCatalogue("aube-claire", { confirmExtra: true }), { ok: false, error: "modules.error.betaConfirm" });
  // A module installed from an address that no catalogue claims, and an official one.
  const solo = makeRepo({ "module.json": man("solo-mod"), "index.mjs": code });
  assert.equal((await I.installModule(solo.url)).ok, true);
  assert.equal((await I.installFromCatalogue("blog")).ok, true);
  assert.equal((await B.betaIndex()).stateOf("solo-mod"), null);
  down = true;
  R.clearRecognizedCache();
  const idx = await B.betaIndex();
  assert.deepEqual([idx.stateOf("solo-mod"), idx.stateOf("blog")], ["beta", null], "it may come from the unread extra index; the official module is not affected");
});
