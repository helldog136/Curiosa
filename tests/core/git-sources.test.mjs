// Sources (core 0.70.0): a repository the owner added ONCE is scanned whole and what it holds is offered in the catalogue of skins next to the official entries, installable in one
// click and updated like them. With REAL local git repositories (served under github.com addresses by `insteadOf`): no network, no access code shown anywhere.
//   the owner's case: a private repository (access code already saved) holding a site skin and an overlay skin, none of them in an index, no skin.json at its root.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { makeRepo } from "../helpers/repo.mjs";
import { copySkin, createSkinsRepo, TEST_CORE } from "../helpers/skins.mjs";

process.env.AUTH_SECRET = "test-auth-secret-git-sources";
const db = await useTestDb();
const { setCoreVersionForTests } = await import("@/core/modules/compat");
setCoreVersionForTests(TEST_CORE);
const S = await import("@/core/skins/service");
const R = await import("@/core/skins/registry");
const G = await import("@/core/gitSources");
const A = await import("@/core/gitAccess");
const { setSetting, getSetting } = await import("@/core/settings");

const official = createSkinsRepo();
const PRIVATE_HTTPS = "https://github.com/etoile_nord/assets-prives";
const CODE = "github_pat_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6";
const priv = makeRepo({ "README.md": "# etoile_nord assets\n" });
fs.appendFileSync(process.env.GIT_CONFIG_GLOBAL, `[url "${priv.url}"]\n\tinsteadOf = ${PRIVATE_HTTPS}\n`);
// Every other repository of the tests answers "not found" at once (no network, no waiting).
fs.appendFileSync(process.env.GIT_CONFIG_GLOBAL, `[url "file:///nonexistent-curiosa-tests/"]\n\tinsteadOf = https://github.com/lune_douce/\n`);

/** Publishes a skin in the private repository (a folder of `skins/`), no tag, no index. Returns the commit. */
function publish(id, { from = "plain-light", version = "1.0.0", patch } = {}) {
  copySkin(from, path.join(priv.dir, "skins", id), { id, version, patch });
  priv.g("add", "-A"); priv.g("commit", "-q", "--allow-empty", "--no-verify", "-m", `${id} ${version}`);
  return fs.readFileSync(path.join(priv.dir, ".git/refs/heads/main"), "utf8").trim();
}
const reset = async () => {
  await db.reset();
  fs.rmSync(path.join(db.dir, "skins"), { recursive: true, force: true });
  await official.clear(); await official.up();
  for (const d of ["skins", "autre"]) fs.rmSync(path.join(priv.dir, d), { recursive: true, force: true });
  priv.g("add", "-A"); priv.g("commit", "-q", "--allow-empty", "--no-verify", "-m", "empty");
};
beforeEach(reset);
const ids = (l) => l.items.map((i) => `${i.id}:${i.origin}`).sort();

test("the owner's case: a repository with a saved access code and two skins, no index, nothing at its root => both are offered, with no other gesture", async () => {
  publish("etoile-verre", { version: "1.0.0" });
  publish("etoile-verre-ecran", { version: "2.1.0", patch: (m) => { m.kind = "overlay"; m.skinContract = 2; } });
  // What the owner did before 0.70.0: only the access code of the repository was saved (no list says "this is a source").
  assert.equal(await A.storeAccess(PRIVATE_HTTPS, CODE), true);
  assert.equal(await getSetting("git.sources"), undefined, "nothing in the new list yet");
  const site = await S.listCatalogue({ fresh: true, kind: "site" });
  const overlay = await S.listCatalogue({ kind: "overlay" });
  assert.ok(ids(site).includes("etoile-verre:source"), JSON.stringify(ids(site)));
  assert.ok(ids(overlay).includes("etoile-verre-ecran:source"), JSON.stringify(ids(overlay)));
  const mine = site.items.find((i) => i.id === "etoile-verre");
  assert.equal(mine.repo, PRIVATE_HTTPS); assert.equal(mine.subdir, "skins/etoile-verre"); assert.equal(mine.version, "1.0.0"); assert.equal(mine.compatible, true);
  assert.match(mine.ref, /^[0-9a-f]{40}$/, "pinned on the commit the scan read");
  // The migration wrote the list from what was configured, and changed nothing else.
  assert.deepEqual((await getSetting("git.sources")).map((s) => s.url), [PRIVATE_HTTPS]);
  assert.equal((await A.accessState(PRIVATE_HTTPS)).state, "configured");
  assert.ok(!JSON.stringify(await getSetting("git.sources.scan")).includes(CODE), "the scan record holds no access code");
});

test("installed in one click from the source; a newer version is signalled by the rescan and by \"Check now\", and applied like an official one", async () => {
  const c1 = publish("etoile-verre", { version: "1.0.0" });
  await G.addSource({ url: PRIVATE_HTTPS }, { trusted: true, actor: "owner@example.org", coreVersion: TEST_CORE });
  const r = await S.installFromCatalogue("etoile-verre", { actor: "owner@example.org" });
  assert.equal(r.ok, true, JSON.stringify(r));
  const row = (await R.readRows()).find((x) => x.id === "etoile-verre");
  assert.equal(row.source, "personal", "the mark of the origin stays (an installed skin keeps its origin if the source goes away)");
  assert.equal(row.repo, PRIVATE_HTTPS); assert.equal(row.commit, c1);
  assert.equal((await S.checkUpdate("etoile-verre", { fresh: true })).available, false);
  const c2 = publish("etoile-verre", { version: "1.1.0" });
  await G.scanSources(TEST_CORE, { force: true }); S.clearSkinCaches();   // what the "Rescan" button and the 6-hourly check do
  const listed = await S.listCatalogue({ fresh: true, kind: "site" });
  assert.equal(listed.items.find((i) => i.id === "etoile-verre").updateAvailable, true, "the catalogue says an update exists");
  const chk = await S.checkUpdate("etoile-verre", { fresh: true });
  assert.equal(chk.available, true); assert.equal(chk.target, "1.1.0");
  // "Check now" alone (no rescan before) finds a version published after the last scan: it reads the repository again first.
  publish("etoile-verre", { version: "1.2.0" });
  assert.equal((await S.checkUpdate("etoile-verre", { fresh: true })).target, "1.2.0");
  const up = await S.update("etoile-verre", { actor: "owner@example.org" });
  assert.equal(up.ok, true, JSON.stringify(up));
  const after = (await R.readRows()).find((x) => x.id === "etoile-verre");
  assert.equal(after.version, "1.2.0"); assert.notEqual(after.commit, c1); assert.notEqual(after.commit, c2);
});

test("migration: a personal catalogue, a private skin already installed and a saved access code all become ONE source (same repository written three ways); nothing old is touched; read twice = the same", async () => {
  publish("etoile-verre");
  await setSetting("modules.catalogues", [{ name: "Mes modules", url: PRIVATE_HTTPS + ".git" }, { name: "Autre", url: "https://github.com/lune_douce/autre-depot" }]);
  await R.writeRows([{ id: "vieux-skin", version: "1.0.0", source: "personal", repo: PRIVATE_HTTPS + "/", subdir: "skins/vieux-skin", ref: null, commit: "a".repeat(40), tree: "b".repeat(40), installedAt: new Date().toISOString() }]);
  await A.storeAccess(PRIVATE_HTTPS, CODE);
  const first = await G.readSources();
  assert.deepEqual(first.map((s) => G.sourceKey(s.url)), ["etoile_nord/assets-prives", "lune_douce/autre-depot"], "one entry per repository, the catalogue's name kept");
  assert.equal(first[0].name, "Mes modules");
  assert.deepEqual(await G.readSources(), first, "idempotent");
  const carried = (await db.prisma.auditLog.findMany()).filter((a) => a.action === "source.carried");
  assert.deepEqual(carried.map((a) => a.target).sort(), ["etoile_nord/assets-prives", "lune_douce/autre-depot"], "one journal line per repository kept, read twice = still one");
  assert.ok(!JSON.stringify(carried).includes(CODE), "never the code");
  assert.equal((await getSetting("modules.catalogues")).length, 2, "the personal catalogues are not touched");
  assert.equal((await A.accessState(PRIVATE_HTTPS)).state, "configured", "the sealed code is not touched");
  assert.equal((await R.readRows()).length, 1);
});

test("adding a source: the gesture of trust is required, an address with credentials, a query or a folder is refused, a repository is added once, ten at most; the journal line holds no code", async () => {
  const add = (url, trusted = true) => G.addSource({ url }, { trusted, actor: "owner@example.org", coreVersion: TEST_CORE });
  assert.deepEqual(await add(PRIVATE_HTTPS, false), { ok: false, error: "trust" });
  assert.deepEqual(await G.readSources(), [], "nothing added without the gesture");
  for (const bad of ["https://user:pass@github.com/etoile_nord/assets-prives", "https://github.com/etoile_nord/assets-prives?x=1", "https://github.com/etoile_nord/assets-prives#v1:skins/a", "file:///tmp/x", "ftp://github.com/a/b", "not an address"]) assert.deepEqual(await add(bad), { ok: false, error: "url" }, bad);
  publish("etoile-verre");
  const ok = await add(PRIVATE_HTTPS);
  assert.equal(ok.ok, true); assert.equal(ok.skins, 1);
  assert.deepEqual(await add(PRIVATE_HTTPS + ".git"), { ok: false, error: "duplicate" });
  for (let i = 0; i < 9; i++) assert.equal((await add(`https://github.com/lune_douce/depot-${i}`)).ok, true);
  assert.deepEqual(await add("https://github.com/lune_douce/depot-de-trop"), { ok: false, error: "full" });
  const log = (await db.prisma.auditLog.findMany()).filter((a) => a.action === "source.add");
  assert.equal(log.length, 10); assert.ok(log.every((a) => !a.target.includes("github_pat") && !a.target.includes("http")), "the repository, never an address with a code");
});

test("the official entry wins an identifier it has; the first source added wins an identifier two sources offer; a repository that cannot be read keeps the rest and says why", async () => {
  await official.publish("etoile-verre", { version: "3.0.0" });
  publish("etoile-verre", { version: "1.0.0" });
  publish("autre-skin", { version: "1.0.0" });
  await G.addSource({ url: PRIVATE_HTTPS }, { trusted: true, actor: "o@example.org", coreVersion: TEST_CORE });
  await G.addSource({ url: "https://github.com/lune_douce/introuvable" }, { trusted: true, actor: "o@example.org", coreVersion: TEST_CORE });
  const l = await S.listCatalogue({ fresh: true, kind: "site" });
  assert.equal(l.items.find((i) => i.id === "etoile-verre").origin, "official", "the official entry wins");
  assert.equal(l.items.find((i) => i.id === "autre-skin").origin, "source");
  const scans = await getSetting("git.sources.scan");
  assert.ok(scans["lune_douce/introuvable"].error, "the failure is written with its reason");
  assert.ok(!scans["etoile_nord/assets-prives"].error);
});

test("removing a source removes nothing that is installed, nor the access code", async () => {
  publish("etoile-verre");
  await A.storeAccess(PRIVATE_HTTPS, CODE);
  await G.addSource({ url: PRIVATE_HTTPS }, { trusted: true, actor: "o@example.org", coreVersion: TEST_CORE });
  assert.equal((await S.installFromCatalogue("etoile-verre", {})).ok, true);
  assert.equal(await G.removeSource(PRIVATE_HTTPS, { actor: "o@example.org" }), true);
  assert.deepEqual(await G.readSources(), []);
  assert.equal((await R.readRows()).length, 1, "the skin stays installed");
  assert.equal((await A.accessState(PRIVATE_HTTPS)).state, "configured", "the code is removed by its own button");
  assert.ok(!(await S.listCatalogue({ fresh: true, kind: "site" })).items.some((i) => i.origin === "source"), "no longer offered");
});

test("a skin.json that is a symbolic link to a file outside the repository is never read; the scan and the address check walk the same folders", async () => {
  publish("etoile-verre");
  const outside = path.join(db.dir, "outside-skin.json");
  fs.writeFileSync(outside, JSON.stringify({ id: "etoile-dehors", name: { fr: "Dehors", en: "Outside" }, kind: "site" }));
  fs.mkdirSync(path.join(priv.dir, "skins", "etoile-dehors"), { recursive: true });
  fs.symlinkSync(outside, path.join(priv.dir, "skins", "etoile-dehors", "skin.json"));
  fs.mkdirSync(path.join(priv.dir, "autre"), { recursive: true });
  fs.writeFileSync(path.join(priv.dir, "autre", "skin.json"), JSON.stringify({ id: "etoile-dossier", name: { fr: "Dossier", en: "Folder" }, kind: "site" }));
  priv.g("add", "-A"); priv.g("commit", "-q", "--no-verify", "-m", "a link and a folder");
  const scanned = G.findSkins(priv.dir).map((s) => s.id).sort();
  assert.ok(!scanned.includes("etoile-dehors"), JSON.stringify(scanned));
  const added = await G.addSource({ url: PRIVATE_HTTPS }, { trusted: true, actor: "o@example.org", coreVersion: TEST_CORE });
  assert.equal(added.ok, true);
  assert.deepEqual((await S.listCatalogue({ fresh: true, kind: "site" })).items.filter((i) => i.origin === "source").map((i) => i.id).sort(), ["etoile-dossier", "etoile-verre"]);
  // The address check of ONE repository lists exactly what the scan lists (same walk).
  const checked = await S.inspect(PRIVATE_HTTPS);
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.deepEqual(checked.candidates.map((c) => c.id).sort(), scanned);
});

test("a source read once and then unreachable keeps what it offered and says why; two reads less than six hours apart make ONE download", async () => {
  publish("etoile-verre");
  await G.addSource({ url: PRIVATE_HTTPS }, { trusted: true, actor: "o@example.org", coreVersion: TEST_CORE });
  const first = (await getSetting("git.sources.scan"))["etoile_nord/assets-prives"];
  assert.equal(first.skins.length, 1); assert.ok(!first.error);
  // A second skin published after the scan: a read without "fresh" must not download again, so it does not see it.
  publish("etoile-ciel");
  assert.deepEqual((await S.listCatalogue({ kind: "site" })).items.filter((i) => i.origin === "source").map((i) => i.id), ["etoile-verre"]);
  assert.equal((await getSetting("git.sources.scan"))["etoile_nord/assets-prives"].at, first.at, "the record was not rewritten: no second download");
  // The repository disappears: a forced rescan keeps the list and the commit already read, and writes the reason.
  const away = priv.dir + ".away";
  fs.renameSync(priv.dir, away);
  try {
    const got = (await G.scanSources(TEST_CORE, { force: true }))["etoile_nord/assets-prives"];
    assert.ok(got.error, "the reason is written");
    assert.deepEqual(got.skins.map((k) => k.id), ["etoile-verre"]);
    assert.equal(got.commit, first.commit);
    S.clearSkinCaches();
    assert.deepEqual((await S.listCatalogue({ kind: "site" })).items.filter((i) => i.origin === "source").map((i) => i.id), ["etoile-verre"], "still offered");
    assert.ok(await G.lastScanError(PRIVATE_HTTPS));
  } finally { fs.renameSync(away, priv.dir); }
});

test("an assistant installs and updates a skin of a source like an official one (same approval circuit); a skin that only the additional index offers stays out; no address is given", async () => {
  const M = await import("@/core/maintenance/skins");
  publish("etoile-verre", { version: "1.0.0" });
  await G.addSource({ url: PRIVATE_HTTPS }, { trusted: true, actor: "o@example.org", coreVersion: TEST_CORE });
  const list = await M.skinList({});
  const mine = list.available.find((s) => s.id === "etoile-verre");
  assert.equal(mine.origin, "private");
  assert.equal(mine.installable, true);
  assert.ok(!JSON.stringify(list).includes("assets-prives"), "the address of the repository is not given");
  const plan = await M.prepareSkin("skin_install", { skin: "etoile-verre" });
  assert.equal(plan.skin, "etoile-verre");
  assert.equal((await S.installFromCatalogue("etoile-verre", { actor: "assistant" })).ok, true);
  publish("etoile-verre", { version: "1.1.0" });
  await G.scanSources(TEST_CORE, { force: true }); S.clearSkinCaches();
  const up = await M.prepareSkinUpdate({ skin: "etoile-verre" });
  assert.deepEqual([up.from, up.to], ["1.0.0", "1.1.0"]);
  const lines = (await M.skinUpdates()).skins;
  assert.equal(lines.find((l) => l.id === "etoile-verre").canUpdateByAssistant, true);
});
