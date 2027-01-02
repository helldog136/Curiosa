// Sources, the scan (core 0.71.0): the reason of a refusal, how long a scan is kept, and what is never scanned (hidden folders, node_modules, symbolic links).
// A fake `git` first in the PATH counts the downloads and can answer "authentication failed"; real local repositories behind `insteadOf`.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { useTestDb } from "../helpers/db.mjs";
import { makeRepo } from "../helpers/repo.mjs";
import { copySkin, TEST_CORE } from "../helpers/skins.mjs";
import { makeTempDir } from "../helpers/tmp.mjs";

process.env.AUTH_SECRET = "test-auth-secret-git-sources-scan";
const bin = makeTempDir("curiosa-fakegit-scan-");
const LOG = path.join(bin, "calls.log");
const MODE = path.join(bin, "mode");
const REAL_GIT = execFileSync("which", ["git"]).toString().trim();
fs.writeFileSync(MODE, "ok");
fs.writeFileSync(path.join(bin, "git"), `#!/bin/bash
mode=$(cat "${MODE}")
case " $* " in
  *" fetch "*|*" clone "*|*" ls-remote "*)
    echo "DOWNLOAD" >> "${LOG}"
    [ "$mode" = "401" ] && { echo "fatal: Authentication failed for 'https://github.com/etoile_nord/assets-prives/'" >&2; exit 128; };;
esac
exec "${REAL_GIT}" "$@"
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

const db = await useTestDb();
const { setCoreVersionForTests } = await import("@/core/modules/compat");
setCoreVersionForTests(TEST_CORE);
const G = await import("@/core/gitSources");
const { setSetting, getSetting } = await import("@/core/settings");

const URL_ = "https://github.com/etoile_nord/assets-prives";
const KEY = "etoile_nord/assets-prives";
const priv = makeRepo({ "README.md": "# etoile_nord assets\n" });
fs.appendFileSync(process.env.GIT_CONFIG_GLOBAL, `[url "${priv.url}"]\n\tinsteadOf = ${URL_}\n`);
const downloads = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).length : 0);
const commit = (msg) => { priv.g("add", "-A"); priv.g("commit", "-q", "--allow-empty", "--no-verify", "-m", msg); };

beforeEach(async () => {
  await db.reset();
  fs.writeFileSync(MODE, "ok"); fs.rmSync(LOG, { force: true });
  for (const d of ["skins", ".hidden", "node_modules", "vrac", "lien"]) fs.rmSync(path.join(priv.dir, d), { recursive: true, force: true });
  copySkin("plain-light", path.join(priv.dir, "skins/etoile-verre"), { id: "etoile-verre", version: "1.0.0" });
  commit("reset");
});

test("a scan that is refused says \"access\", keeps the list and the commit read before, and the reason can be read", async () => {
  await G.addSource({ url: URL_ }, { trusted: true, actor: "o@example.org", coreVersion: TEST_CORE });
  const first = (await getSetting("git.sources.scan"))[KEY];
  assert.deepEqual(first.skins.map((k) => k.id), ["etoile-verre"]);
  fs.writeFileSync(MODE, "401");
  const got = (await G.scanSources(TEST_CORE, { force: true }))[KEY];
  assert.equal(got.error, "access", "the reason is the refusal, not \"unreachable\"");
  assert.deepEqual(got.skins.map((k) => k.id), ["etoile-verre"], "the list of before is kept");
  assert.equal(got.commit, first.commit);
  assert.equal(await G.lastScanError(URL_), "access");
  fs.writeFileSync(MODE, "ok");
  assert.equal((await G.scanSources(TEST_CORE, { force: true }))[KEY].error, undefined, "read again: the reason goes away");
});

test("how long a scan is kept: two minutes for \"Check now\", six hours otherwise, and a scan made by another core version is read again", async () => {
  await G.addSource({ url: URL_ }, { trusted: true, actor: "o@example.org", coreVersion: TEST_CORE });
  const scans = async (age, core = TEST_CORE) => { const all = await getSetting("git.sources.scan"); all[KEY] = { ...all[KEY], at: Date.now() - age, core }; await setSetting("git.sources.scan", all); };
  const n0 = downloads();
  await scans(60_000);
  await G.scanSources(TEST_CORE, { fresh: true });
  assert.equal(downloads(), n0, "one minute old: kept, also for \"Check now\"");
  await scans(3 * 60_000);
  await G.scanSources(TEST_CORE, { fresh: true });
  assert.equal(downloads(), n0 + 1, "three minutes old: \"Check now\" reads it again");
  await scans(3 * 60_000);
  await G.scanSources(TEST_CORE);
  assert.equal(downloads(), n0 + 1, "three minutes old without \"Check now\": kept (six hours)");
  await scans(7 * 3600_000);
  await G.scanSources(TEST_CORE);
  assert.equal(downloads(), n0 + 2, "seven hours old: read again");
  await scans(1_000, "0.0.1");
  await G.scanSources(TEST_CORE);
  assert.equal(downloads(), n0 + 3, "made by another core version: read again at once");
});

test("never scanned: hidden folders, node_modules, a folder that is a symbolic link; a skin two levels down is not looked for", async () => {
  for (const [dir, id] of [[".hidden/x", "cache-cache"], ["node_modules/x", "module-npm"], ["vrac/profond/x", "trop-profond"]]) copySkin("plain-light", path.join(priv.dir, dir), { id, version: "1.0.0" });
  copySkin("plain-light", path.join(priv.dir, "vrac/vrai"), { id: "vrai-skin", version: "1.0.0" });
  fs.mkdirSync(path.join(priv.dir, "dehors"), { recursive: true });
  copySkin("plain-light", path.join(priv.dir, "dehors/skin"), { id: "par-lien", version: "1.0.0" });
  fs.symlinkSync(path.join(priv.dir, "dehors/skin"), path.join(priv.dir, "lien"));
  commit("traps");
  await G.addSource({ url: URL_ }, { trusted: true, actor: "o@example.org", coreVersion: TEST_CORE });
  const ids = (await getSetting("git.sources.scan"))[KEY].skins.map((k) => k.id).sort();
  assert.ok(ids.includes("etoile-verre"));
  for (const bad of ["cache-cache", "module-npm", "trop-profond", "par-lien"]) assert.ok(!ids.includes(bad), `${bad} must not be scanned: ${ids}`);
  fs.rmSync(path.join(priv.dir, "dehors"), { recursive: true, force: true });
});

test("the journal line of the migration is written before the list: a journal that cannot be written does not stop the migration", async () => {
  await setSetting("modules.catalogues", [{ name: "Mes modules", url: URL_ }]);
  const real = db.prisma.auditLog.create;
  db.prisma.auditLog.create = async () => { throw new Error("journal busy"); };
  try {
    const list = await G.readSources();
    assert.deepEqual(list.map((s) => G.sourceKey(s.url)), [KEY], "the migration ran");
  } finally { db.prisma.auditLog.create = real; }
  assert.equal(await getSetting("git.sources.migrated"), true);
});

test("\"Check now\" of the skins reads the repositories again (a scan older than two minutes), so a skin pushed a minute ago is there and not six hours later", async () => {
  await G.addSource({ url: URL_ }, { trusted: true, actor: "o@example.org", coreVersion: TEST_CORE });
  const all = await getSetting("git.sources.scan"); all[KEY] = { ...all[KEY], at: Date.now() - 10 * 60_000 }; await setSetting("git.sources.scan", all);
  copySkin("plain-light", path.join(priv.dir, "skins/etoile-ciel"), { id: "etoile-ciel", version: "1.0.0" });
  commit("a new skin");
  const { runSkinsCheck } = await import("@/core/skins/updateStatus");
  await runSkinsCheck();
  const ids = (await getSetting("git.sources.scan"))[KEY].skins.map((k) => k.id).sort();
  assert.deepEqual(ids, ["etoile-ciel", "etoile-verre"]);
});

test("\"Check now\" reads a repository again even when it was scanned a few seconds ago; the timer does not", async () => {
  await G.addSource({ url: URL_ }, { trusted: true, actor: "o@example.org", coreVersion: TEST_CORE });
  copySkin("plain-light", path.join(priv.dir, "skins/etoile-lune"), { id: "etoile-lune", version: "1.0.0" });
  commit("another skin");
  const { runSkinsCheck } = await import("@/core/skins/updateStatus");
  await runSkinsCheck();
  assert.deepEqual((await getSetting("git.sources.scan"))[KEY].skins.map((k) => k.id), ["etoile-verre"], "the timer keeps a scan younger than two minutes");
  await runSkinsCheck({ forceSources: true });
  assert.deepEqual((await getSetting("git.sources.scan"))[KEY].skins.map((k) => k.id).sort(), ["etoile-lune", "etoile-verre"]);
});

test("the words \"3 skins, 2 modules\": only what is there, singular for one, and the helper is plain (shared by the server table and the client form)", async () => {
  const { countsText } = await import("../../src/app/admin/(panel)/extensions/personal/counts.ts");
  const labels = { "personal.count.skins": "{n} skins", "personal.count.skins.one": "{n} skin", "personal.count.modules": "{n} modules", "personal.count.modules.one": "{n} module" };
  assert.equal(countsText(labels, 3, 2), "3 skins, 2 modules");
  assert.equal(countsText(labels, 1, 1), "1 skin, 1 module");
  assert.equal(countsText(labels, 0, 2), "2 modules");
  assert.equal(countsText(labels, 0, 0), "");
  const fs2 = await import("node:fs");
  assert.ok(!/^"use client"/m.test(fs2.readFileSync("src/app/admin/(panel)/extensions/personal/counts.ts", "utf8")), "a server component calls it: it must not be a client file");
});

test("a folder that is a symbolic link is never followed: `skins`, `modules`, `catalogue` (and a skin or module folder) cannot read what is outside the repository", async () => {
  const host = makeTempDir("curiosa-host-");
  fs.mkdirSync(path.join(host, "skins/secret-skin"), { recursive: true });
  fs.writeFileSync(path.join(host, "skins/secret-skin/skin.json"), JSON.stringify({ id: "secret-skin", name: { fr: "Secret", en: "Secret" }, kind: "site" }));
  fs.mkdirSync(path.join(host, "modules/secret-mod"), { recursive: true });
  fs.writeFileSync(path.join(host, "modules/secret-mod/module.json"), JSON.stringify({ id: "secret-mod", name: "Secret", version: "9.9.9" }));
  fs.mkdirSync(path.join(host, "catalogue"), { recursive: true });
  fs.writeFileSync(path.join(host, "catalogue/index.json"), JSON.stringify({ modules: [{ id: "secret-idx", name: "Secret", repo: URL_, ref: "v1" }] }));
  const root = makeTempDir("curiosa-checkout-");
  fs.symlinkSync(path.join(host, "skins"), path.join(root, "skins"));
  fs.symlinkSync(path.join(host, "modules"), path.join(root, "modules"));
  fs.symlinkSync(path.join(host, "catalogue"), path.join(root, "catalogue"));
  assert.deepEqual(G.findSkins(root).map((s) => s.id), [], "a linked `skins` folder");
  assert.deepEqual(G.findModules(root), { indexed: false, modules: [] }, "a linked `modules` and a linked `catalogue` folder");
  // A skin folder and a module folder that are links themselves.
  const root2 = makeTempDir("curiosa-checkout-");
  fs.mkdirSync(path.join(root2, "skins"), { recursive: true }); fs.mkdirSync(path.join(root2, "modules"), { recursive: true });
  fs.symlinkSync(path.join(host, "skins/secret-skin"), path.join(root2, "skins/secret-skin"));
  fs.symlinkSync(path.join(host, "modules/secret-mod"), path.join(root2, "modules/secret-mod"));
  assert.deepEqual(G.findSkins(root2).map((s) => s.id), []);
  assert.deepEqual(G.findModules(root2).modules, []);
  // The address check reads an ANY address before the gesture of trust: same rule.
  fs.mkdirSync(path.join(priv.dir, "vrac"), { recursive: true });
  fs.symlinkSync(path.join(host, "skins"), path.join(priv.dir, "skins-lien"));
  fs.symlinkSync(path.join(host, "modules"), path.join(priv.dir, "modules"));
  commit("links to the host");
  const got = await G.scanAddress(URL_, null);
  assert.ok(!got.skins.some((s) => s.id === "secret-skin") && got.modules.length === 0, JSON.stringify([got.skins.map((s) => s.id), got.modules]));
  fs.rmSync(path.join(priv.dir, "skins-lien"), { force: true }); fs.rmSync(path.join(priv.dir, "modules"), { force: true });
});

test("the modules an index names are counted the way the page offers them: only those that name THIS repository and pin a reference", async () => {
  fs.mkdirSync(path.join(priv.dir, "catalogue"), { recursive: true });
  fs.writeFileSync(path.join(priv.dir, "catalogue/index.json"), JSON.stringify({ version: 1, modules: [
    { id: "etoile-nord", name: "A", repo: URL_, ref: "etoile-nord/v1.0.0", version: "1.0.0" },
    { id: "lune-douce", name: "B", ref: "lune-douce/v1.0.0" },                                            // no repository
    { id: "vitrine-douce", name: "C", repo: "https://github.com/test-owner/ailleurs", ref: "v1" },        // another repository
    { id: "sans-etiquette", name: "D", repo: URL_ },                                                      // not pinned
  ] }));
  commit("an index of four entries");
  const got = await G.scanAddress(URL_, null);
  assert.deepEqual([got.indexed, got.modules.map((m) => m.id)], [true, ["etoile-nord"]]);
  fs.rmSync(path.join(priv.dir, "catalogue"), { recursive: true, force: true });
});
