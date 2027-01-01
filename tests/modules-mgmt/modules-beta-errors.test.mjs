// Errors on the beta file alone (core 0.59.0, review S2): "absent" (404, missing path) means "this catalogue has no beta"; any OTHER failure (5xx, timeout, network,
// unreadable body) means the channel of THAT catalogue is unknown, so its unmarked modules count as beta; the other catalogues are not affected. For the official
// catalogue (read over https and over git), the extra index and a personal catalogue. Invented names, no network.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { makeRepo } from "../helpers/repo.mjs";
import { createCatalogue } from "../helpers/catalogue.mjs";
import { TEST_CORE } from "../helpers/skins.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { setCoreVersionForTests } = await import("@/core/modules/compat");
setCoreVersionForTests(TEST_CORE);
const R = await import("@/core/modules/recognized");
const Raw = await import("@/core/modules/rawRead");
const P = await import("@/core/modules/personalCatalogues");
const addTrusted = (url, name, actor, code) => P.addCatalogue(url, name, actor, code, true);   // the gesture of the form: the sentence and its button
const B = await import("@/core/modules/betaChannel");
const { DATA_DIR } = await import("@/core/config");

const OFFICIAL_GH = "https://github.com/test-owner/official-cat";
const EXTRA = "https://extra.example.test/cat/index.json";
const PERSONAL = "https://github.com/test-owner/third-cat";
const entry = (id, repo) => ({ id, name: id, description: "d", repo, subdir: `modules/${id}`, ref: `${id}-v1.0.0`, version: "1.0.0", apiVersion: 2 });
/** Installed modules (rows only: betaIndex reads where they come from, nothing is loaded). */
const rows = async (list) => { for (const [id, repoUrl] of list) await db.prisma.module.create({ data: { id, source: "git", repoUrl, version: "1.0.0" } }); };
const states = async (ids) => { R.clearRecognizedCache(); const idx = await B.betaIndex(); return ids.map((id) => idx.stateOf(id)); };
const json = (v) => new Response(JSON.stringify(v), { status: 200 });

const realFetch = globalThis.fetch;
beforeEach(async () => {
  await db.reset();
  delete process.env.MODULES_INDEX_URL;
  globalThis.fetch = realFetch;
  Raw.setRawFetch(null);
  fs.rmSync(path.join(DATA_DIR, "cache", "recognized-index.json"), { force: true });
  fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");
  R.clearRecognizedCache();
});
after(() => { globalThis.fetch = realFetch; Raw.setRawFetch(null); db.close(); });

/** The official catalogue read over https (raw files of a GitHub repository): `beta` is the answer for its beta-index.json. */
function officialOverHttps(beta) {
  process.env.CURIOSA_CATALOGUE_REPO = OFFICIAL_GH;
  Raw.setRawFetch(async (url) => {
    const u = String(url);
    if (u.endsWith("/catalogue/index.json")) return json({ version: 1, modules: [entry("lune-douce", OFFICIAL_GH)] });
    if (u.endsWith("/catalogue/beta-index.json")) return beta();
    return new Response("", { status: 404 });
  });
}

for (const [name, beta, unknown] of [
  ["404", () => new Response("", { status: 404 }), false],
  ["500", () => new Response("", { status: 500 }), true],
  ["timeout", () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }, true],
  ["unreadable JSON", () => new Response("{ not json", { status: 200 }), true],
]) {
  test(`official catalogue over https, beta file ${name}: ${unknown ? "channel unknown for ITS modules only" : "no beta, nothing unknown"}`, async () => {
    officialOverHttps(beta);
    await rows([["etoile-nord", OFFICIAL_GH], ["solo-mod", "https://github.com/test-owner/solo"]]);
    assert.deepEqual(await states(["etoile-nord", "solo-mod"]), [unknown ? "beta" : null, null]);
  });
}

test("official catalogue over git: absent file = no beta; unreadable JSON or a git error other than 'absent' = channel unknown", async () => {
  const cat = createCatalogue();
  await cat.add("lune-douce");
  await rows([["etoile-nord", cat.url], ["solo-mod", "https://github.com/test-owner/solo"]]);
  assert.deepEqual(await states(["etoile-nord", "solo-mod"]), [null, null], "no beta file");
  await cat.betaFile("{ not json", { raw: true });
  assert.deepEqual(await states(["etoile-nord", "solo-mod"]), ["beta", null], "unreadable");
  await cat.betaFile(null);
  // A git that fails on the beta file with another error than "absent".
  const { execFileSync } = await import("node:child_process");
  const realGit = (args, cwd, env = {}) => execFileSync("git", ["-c", "protocol.file.allow=always", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
  // A server in a translated locale: every git message is in French. The ABSENT beta file must still read as "no beta".
  const french = async (args, cwd) => {
    try { return realGit(args, cwd, { LANG: "fr_FR.UTF-8", LANGUAGE: "fr", LC_ALL: "fr_FR.UTF-8" }); } catch (e) { throw Object.assign(new Error("La commande a échoué"), { stderr: "fatal : le chemin n'existe pas dans 'FETCH_HEAD'" }); }
  };
  R.clearRecognizedCache();
  const fr = await R.getRecognizedDetailed({ git: french });
  assert.equal(fr.unread?.officialBeta, undefined, "translated locale, absent file: no beta, nothing unknown");
  assert.deepEqual((await B.betaIndex()).stateOf("etoile-nord"), null);
  // A git that fails on the beta file with a real error (in French too): channel unknown.
  const failing = async (args, cwd) => {
    if (args.includes(`FETCH_HEAD:${R.BETA_INDEX_PATH}`) || args.includes("ls-tree")) throw Object.assign(new Error("La commande a échoué"), { stderr: "fatal : objet invalide FETCH_HEAD" });
    return realGit(args, cwd);
  };
  R.clearRecognizedCache();
  const got = await R.getRecognizedDetailed({ git: failing });
  assert.equal(got.unread?.officialBeta, true);
  const idx = await B.betaIndex();   // served from the same reading
  assert.deepEqual([idx.stateOf("etoile-nord"), idx.stateOf("solo-mod")], ["beta", null]);
  cat.close();
});

for (const [name, beta, unknown] of [
  ["404", () => new Response("", { status: 404 }), false],
  ["500", () => new Response("", { status: 500 }), true],
  ["timeout", () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }, true],
  ["unreadable JSON", () => new Response("{ not json", { status: 200 }), true],
]) {
  test(`extra index, beta file ${name}: ${unknown ? "unattributed modules count as beta, the official ones do not" : "no beta, nothing unknown"}`, async () => {
    const cat = createCatalogue();
    await cat.add("lune-douce");
    process.env.MODULES_INDEX_URL = EXTRA;
    globalThis.fetch = async (url) => (String(url) === EXTRA ? json({ version: 1, modules: [entry("aube-claire", "https://github.com/test-owner/aube")] }) : beta());
    await rows([["solo-mod", "https://github.com/test-owner/solo"], ["etoile-nord", cat.url]]);
    assert.deepEqual(await states(["solo-mod", "etoile-nord"]), [unknown ? "beta" : null, null]);
    cat.close();
  });
}

test("personal catalogue: absent beta file = no beta; unreadable beta file = ITS modules unknown, the other personal catalogue and the official one are not affected", async () => {
  const official = createCatalogue();
  await official.add("blog");
  process.env.CURIOSA_ALLOW_LOCAL_MODULES = "1";
  const make = (https, files) => { const repo = makeRepo(files); fs.appendFileSync(process.env.GIT_CONFIG_GLOBAL, `[url "${repo.url}"]\n\tinsteadOf = ${https}\n`); return repo; };
  const OTHER = "https://github.com/test-owner/other-cat";
  const a = make(PERSONAL, { "catalogue/index.json": { version: 1, modules: [entry("lune-douce", PERSONAL)] } });
  make(OTHER, { "catalogue/index.json": { version: 1, modules: [entry("sacha-mod", OTHER)] } });
  R.clearRecognizedCache();
  assert.equal((await addTrusted(PERSONAL, "Camille", "o")).ok, true);
  assert.equal((await addTrusted(OTHER, "Sacha", "o")).ok, true);
  await rows([["lune-douce", PERSONAL], ["sacha-mod", OTHER], ["blog-row", official.url]]);
  assert.deepEqual(await states(["lune-douce", "sacha-mod", "blog-row"]), [null, null, null], "absent file: no beta");
  fs.writeFileSync(path.join(a.dir, "catalogue/beta-index.json"), "{ not json");
  a.g("add", "-A"); a.g("commit", "-q", "--no-verify", "-m", "broken beta file");
  assert.deepEqual(await states(["lune-douce", "sacha-mod", "blog-row"]), ["beta", null, null]);
  official.close();
});
