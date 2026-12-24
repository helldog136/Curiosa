// Characterisation of the git / repository plumbing that the module installer and the skin installer share (`src/core/gitSource.ts`): the repository address check,
// the bounded git call, the shallow fetch of a reference, the list of remote tags and the remote head. These tests describe what the code DOES (the exact git
// arguments included, read through a logging `git` shim), so that moving the plumbing into one place cannot change a thing for either side.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { useTestDb } from "../helpers/db.mjs";
import { makeRepo } from "../helpers/repo.mjs";
import { makeTempDir } from "../helpers/tmp.mjs";

process.env.CURIOSA_ALLOW_LOCAL_MODULES = "1";
const shim = makeTempDir("curiosa-gitshim-");
const log = path.join(shim, "calls.log");
const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
// One line per call: the working folder, then every argument, tab-separated.
fs.writeFileSync(path.join(shim, "git"), `#!/bin/sh\n{ printf '%s' "$PWD"; for a in "$@"; do printf '\\t%s' "$a"; done; printf '\\n'; } >> "${log}"\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
process.env.PATH = `${shim}${path.delimiter}${process.env.PATH}`;

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const I = await import("@/core/modules/installer");
const SS = await import("@/core/skins/source");
const MS = await import("@/core/modules/sources");
const RI = await import("@/core/modules/reinstall");
const CAT = await import("@/core/modules/catalogue");
const { SKINS_DIR, MODULES_DIR } = await import("@/core/config");
beforeEach(async () => { await db.reset(); fs.rmSync(log, { force: true }); });
after(() => db.close());

/** The fixed options of every git call of the core (no extension protocol, hooks off, no LFS, no credential helper). */
const PREFIX = ["-c", "protocol.ext.allow=never", "-c", "protocol.file.allow=always", "-c", "core.hooksPath=/dev/null", "-c", "filter.lfs.smudge=", "-c", "filter.lfs.process=", "-c", "filter.lfs.required=false", "-c", "credential.helper="];
/** The calls of the core (they all start with the fixed options, which are removed here): `[cwd, ...git command]`. The test helpers' own git calls, the probe of the git version and the read of the catalogue do not. */
function calls() {
  if (!fs.existsSync(log)) return [];
  return fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")).filter(([, ...args]) => PREFIX.every((p, i) => args[i] === p)).map(([cwd, ...args]) => [cwd, ...args.slice(PREFIX.length)]);
}
/** The commands only, with the temporary folders and the repository address replaced by placeholders (the read of a checkout's `origin`, made before a fetch to look for a saved access code, is left out: see the `git()` test). */
const shape = (url) => calls().filter(([, ...a]) => a.join(" ") !== "config --get remote.origin.url").map(([, ...args]) => args.map((a) => (a === url ? "<url>" : /\/repo$/.test(a) && a.startsWith("/") ? "<checkout>" : a)));
const manifest = (id, version = "1.0.0") => ({ apiVersion: 2, id, name: id, version, main: "index.mjs" });
const moduleRepo = (id = "alpha") => makeRepo({ "module.json": manifest(id), "index.mjs": "export default { sections: {} };\n" });
const change = (repo, version) => { fs.writeFileSync(path.join(repo.dir, "module.json"), JSON.stringify(manifest("alpha", version))); repo.g("add", "-A"); repo.g("commit", "-qm", `v${version}`); };
const FETCH_SEQUENCE = (url, ref, checkout = "FETCH_HEAD") => [
  ["init", "-q", "<checkout>"], ["remote", "add", "origin", "<url>"],
  ["fetch", "-q", "--depth", "1", "--", "origin", ref], ["-c", "advice.detachedHead=false", "checkout", "-q", "--detach", checkout],
];

/* ───────────── the repository address ───────────── */

test("parseRepoUrl: what is accepted, normalised, and every refusal with its reason", () => {
  const ok = (input, repo) => assert.deepEqual(I.parseRepoUrl(input), { ok: true, repo }, input);
  const no = (input, error) => assert.deepEqual(I.parseRepoUrl(input), { ok: false, error }, input);
  ok("https://github.com/etoile_nord/lune_douce", { url: "https://github.com/etoile_nord/lune_douce", ref: undefined });
  ok("  https://github.com/etoile_nord/lune_douce.git/  ", { url: "https://github.com/etoile_nord/lune_douce.git", ref: undefined });
  ok("https://GitHub.com/etoile_nord/lune_douce#v1.2.0", { url: "https://github.com/etoile_nord/lune_douce", ref: "v1.2.0" });
  ok("https://github.com/etoile_nord/lune_douce#v1.2.0:mods/alpha", { url: "https://github.com/etoile_nord/lune_douce", ref: "v1.2.0", subdir: "mods/alpha" });
  ok("https://github.com/etoile_nord/lune_douce#:alpha", { url: "https://github.com/etoile_nord/lune_douce", ref: undefined, subdir: "alpha" });
  ok("https://github.com/etoile_nord/lune_douce#", { url: "https://github.com/etoile_nord/lune_douce", ref: undefined });
  ok("https://gitlab.com/g/sub/repo", { url: "https://gitlab.com/g/sub/repo", ref: undefined });
  no("", "modules.error.url"); no("not an address", "modules.error.url"); no("ssh://github.com/o/r", "modules.error.url"); no("ftp://github.com/o/r", "modules.error.url");
  no("http://github.com/o/r", "modules.error.urlHttp");
  no("https://user:pw@github.com/o/r", "modules.error.urlCreds"); no("https://user@github.com/o/r", "modules.error.urlCreds");
  no("https://github.com/o/r?x=1", "modules.error.urlQuery");
  no("https://example.org/o/r", "modules.error.host"); no("https://www.github.com/o/r", "modules.error.urlWww"); no("https://www.example.org/o/r", "modules.error.host");
  no("https://github.com/o/r/tree/main/alpha", "modules.error.urlPage"); no("https://github.com/o/r/blob/main/x", "modules.error.urlPage"); no("https://github.com/o/r/releases", "modules.error.urlPage");
  no("https://github.com/o", "modules.error.url"); no("https://github.com/", "modules.error.url"); no("https://github.com/o/r/a/b/c", "modules.error.url");
  no("https://github.com/o/r#bad ref", "modules.error.ref"); no("https://github.com/o/r#-x", "modules.error.ref"); no("https://github.com/o/r#a:b:c", "modules.error.ref");
  no("https://github.com/o/r#v1:../x", "modules.error.subdir"); no("https://github.com/o/r#v1:/abs", "modules.error.subdir"); no("https://github.com/o/r#v1:a/b/c/d", "modules.error.subdir"); no("https://github.com/o/r#v1:", "modules.error.subdir");
  assert.equal(I.isSubdir("a/b/c"), true); assert.equal(I.isSubdir("a/b/c/d"), false); assert.equal(I.isSubdir(".hidden"), false); assert.equal(I.isSubdir(3), false);
});

test("parseRepoUrl: the allowed hosts setting, and local repositories only when the development flag is on", () => {
  const prev = { hosts: process.env.MODULES_ALLOWED_HOSTS, local: process.env.CURIOSA_ALLOW_LOCAL_MODULES };
  try {
    process.env.MODULES_ALLOWED_HOSTS = "git.example.org, GitHub.com";
    assert.equal(I.parseRepoUrl("https://git.example.org/o/r").ok, true);
    assert.equal(I.parseRepoUrl("https://github.com/o/r").ok, true);
    assert.equal(I.parseRepoUrl("https://gitlab.com/o/r").ok, false);
    process.env.MODULES_ALLOWED_HOSTS = "*";
    assert.equal(I.parseRepoUrl("https://anything.example/o/r").ok, true);
    process.env.CURIOSA_ALLOW_LOCAL_MODULES = "1";
    assert.deepEqual(I.parseRepoUrl("file:///tmp/x#v1:sub"), { ok: true, repo: { url: "file:///tmp/x", ref: "v1", subdir: "sub" } });
    delete process.env.CURIOSA_ALLOW_LOCAL_MODULES;
    assert.deepEqual(I.parseRepoUrl("file:///tmp/x"), { ok: false, error: "modules.error.local" });
  } finally {
    for (const [k, v] of [["MODULES_ALLOWED_HOSTS", prev.hosts], ["CURIOSA_ALLOW_LOCAL_MODULES", prev.local]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test("parseSkinRepoUrl: the same check with the texts of skins; an unknown reason falls back to the address text", () => {
  const e = (input) => { const r = SS.parseSkinRepoUrl(input); return r.ok ? "ok" : r.error; };
  assert.equal(e("https://github.com/o/r#v1:a"), "ok");
  assert.equal(e("nope"), "skins.error.url");
  assert.equal(e("https://github.com/o/r#bad ref"), "skins.error.ref");
  assert.equal(e("https://github.com/o/r#v1:../x"), "skins.error.subdir");
  assert.equal(e("https://example.org/o/r"), "skins.error.host");
  for (const unmapped of ["http://github.com/o/r", "https://u:p@github.com/o/r", "https://github.com/o/r?x=1", "https://www.github.com/o/r", "https://github.com/o/r/tree/main/a"]) assert.equal(e(unmapped), "skins.error.url", unmapped);
  const delocal = process.env.CURIOSA_ALLOW_LOCAL_MODULES; delete process.env.CURIOSA_ALLOW_LOCAL_MODULES;
  try { assert.equal(e("file:///tmp/x"), "skins.error.local"); } finally { process.env.CURIOSA_ALLOW_LOCAL_MODULES = delocal; }
  const r = SS.parseSkinRepoUrl("https://github.com/o/r#v1:a");
  assert.deepEqual(r.ok && r.repo, { url: "https://github.com/o/r", ref: "v1", subdir: "a" });
});

test("isCommitRef, isInside and the repository-address comparison (modules and skins read the same way)", () => {
  for (const c of ["abcdef1", "ABCDEF1234", "0123456789abcdef0123456789abcdef01234567"]) assert.equal(I.isCommitRef(c), true, c);
  for (const c of ["abcdef", "v1.2.0", "main", "0123456789abcdef0123456789abcdef012345678", "ghijklm", "", null, undefined]) assert.equal(I.isCommitRef(c), false, String(c));
  assert.equal(SS.isCommitRef("abcdef1"), true);
  const dir = makeTempDir("curiosa-inside-");
  fs.mkdirSync(path.join(dir, "repo/sub"), { recursive: true }); fs.writeFileSync(path.join(dir, "repo/file"), "x");
  fs.mkdirSync(path.join(dir, "outside")); fs.symlinkSync(path.join(dir, "outside"), path.join(dir, "repo/escape"));
  fs.symlinkSync(path.join(dir, "repo/sub"), path.join(dir, "repo/inlink"));
  const repo = path.join(dir, "repo");
  assert.equal(I.isInside(repo, path.join(repo, "sub")), true);
  assert.equal(I.isInside(repo, path.join(repo, "inlink")), false, "a link is never a folder of the repository, even one that stays inside");
  assert.equal(I.isInside(repo, path.join(repo, "escape")), false, "a link that leaves it");
  assert.equal(I.isInside(repo, path.join(repo, "file")), false, "a file is not a folder");
  assert.equal(I.isInside(repo, path.join(repo, "missing")), false);
  assert.equal(I.isInside(repo, repo), false, "the repository itself is not inside itself");
  assert.equal(I.isInside(repo, path.join(repo, "..", "outside")), false);
  for (const same of [I.sameRepo, SS.sameRepoUrl]) {
    assert.equal(same("https://github.com/Etoile_Nord/Lune_Douce.git", "https://github.com/etoile_nord/lune_douce/"), true);
    assert.equal(same("https://github.com/o/r", "https://github.com/o/r2"), false);
    assert.equal(same("https://github.com/o/r.git/", "https://github.com/o/r"), false, "only a trailing `.git` or a trailing slash is dropped, not both");
    assert.equal(same(null, undefined), true); assert.equal(same("", null), true); assert.equal(same("https://github.com/o/r", null), false);
  }
  // `moduleOrigin` compares addresses the same way.
  const entry = { id: "alpha", repo: "https://github.com/Etoile_Nord/Lune_Douce.git", subdir: "alpha", personal: false };
  assert.equal(CAT.moduleOrigin({ id: "alpha", source: "git", repoUrl: "https://github.com/etoile_nord/lune_douce", subdir: "alpha" }, [entry]), "catalogue");
  assert.equal(CAT.moduleOrigin({ id: "alpha", source: "git", repoUrl: "https://github.com/etoile_nord/other", subdir: "alpha" }, [entry]), "custom");
  assert.equal(CAT.moduleOrigin({ id: "alpha", source: "git", repoUrl: "https://github.com/etoile_nord/lune_douce", subdir: null }, [entry]), "custom");
});

/* ───────────── the bounded git call ───────────── */

test("git(): fixed options first, the trimmed output back, the working folder honoured, a failure carries a clean error", async () => {
  const repo = moduleRepo();
  assert.equal(await I.git(["rev-parse", "HEAD"], repo.dir), repo.commit);
  assert.deepEqual(calls(), [[repo.dir, "rev-parse", "HEAD"]]);
  // A network command run in a checkout first reads the checkout's `origin` (to find a saved access code); that read is a call of its own.
  const clone = makeTempDir("curiosa-origin-"); fs.rmSync(log);
  await I.git(["init", "-q", clone]); await I.git(["remote", "add", "origin", repo.url], clone); await I.git(["fetch", "-q", "--depth", "1", "--", "origin", "HEAD"], clone);
  assert.deepEqual(calls().map(([, ...a]) => a.join(" ")), [`init -q ${clone}`, `remote add origin ${repo.url}`, "config --get remote.origin.url", "fetch -q --depth 1 -- origin HEAD"]);
  await assert.rejects(I.git(["rev-parse", "no-such-ref"], repo.dir), (e) => e instanceof Error && typeof e.stderr === "string" && e.failure && typeof e.failure.kind === "string");
  await assert.rejects(I.git(["--version"], undefined, undefined, 30_000).then(() => I.git(["definitely-not-a-command"])), /git/);
  assert.equal(typeof I.gitWithCode, "function"); assert.equal(typeof I.gitCheckAccess, "function"); assert.equal(typeof I.gitBlob, "function");
});

test("gitBlob: the content of a file of a checkout, null when missing, empty or too big", async () => {
  const repo = makeRepo({ "a.txt": "hello", "big.txt": "x".repeat(500) });
  assert.equal((await I.gitBlob("HEAD:a.txt", repo.dir, 100))?.toString(), "hello");
  assert.equal(await I.gitBlob("HEAD:big.txt", repo.dir, 100), null);
  assert.equal(await I.gitBlob("HEAD:missing.txt", repo.dir, 100), null);
  const sizes = calls().map(([, ...a]) => a.slice(0, 2).join(" "));
  assert.deepEqual(sizes.slice(0, 4), ["cat-file -s", "show HEAD:a.txt", "cat-file -s", "cat-file -s"]);
});

test("gitCheckAccess reads HEAD of the repository", async () => {
  const repo = moduleRepo();
  await I.gitCheckAccess(repo.url, "unused-code");
  assert.deepEqual(shape(repo.url).filter((a) => a[0] === "ls-remote"), [["ls-remote", "--", "<url>", "HEAD"]]);
});

/* ───────────── the shallow fetch of a reference ───────────── */

test("skin side: the default branch, a tag, a folder of a repository, with the exact git commands", async () => {
  const repo = makeRepo({ "skins/plain/skin.json": "{}", "root.txt": "r" });
  repo.g("tag", "v1.0.0");
  const head = await SS.fetchSkinSource(repo.url, null, null);
  try {
    assert.equal(head.commit, repo.commit); assert.equal(path.basename(head.root), "repo"); assert.ok(fs.existsSync(path.join(head.root, "root.txt")));
    assert.equal(path.dirname(path.dirname(head.root)).startsWith(SKINS_DIR), true, "in a temporary folder of the skins directory");
    assert.match(head.tree, /^[0-9a-f]{40}$/);
  } finally { head.cleanup(); }
  assert.deepEqual(shape(repo.url), [...FETCH_SEQUENCE(repo.url, "HEAD"), ["rev-parse", "HEAD"], ["rev-parse", "HEAD^{tree}"]]);

  fs.rmSync(log);
  const sub = await SS.fetchSkinSource(repo.url, "v1.0.0", "skins/plain");
  try {
    assert.ok(fs.existsSync(path.join(sub.root, "skin.json"))); assert.equal(sub.root.endsWith(path.join("repo", "skins", "plain")), true);
    assert.equal(sub.tree, execFileSync("git", ["rev-parse", "HEAD:skins/plain"], { cwd: repo.dir, encoding: "utf8" }).trim());
  } finally { sub.cleanup(); }
  assert.deepEqual(shape(repo.url), [...FETCH_SEQUENCE(repo.url, "v1.0.0"), ["rev-parse", "HEAD"], ["rev-parse", "HEAD:skins/plain"]]);
  assert.deepEqual(fs.readdirSync(SKINS_DIR).filter((n) => n.startsWith(".incoming-")), [], "cleanup removes the temporary folder");
});

test("skin side: a pinned commit is checked out by its own id; a server that refuses a lone commit gets a full fetch; a failure cleans up and says why", async () => {
  const repo = makeRepo({ "skins/plain/skin.json": "{}" });
  const f = await SS.fetchSkinSource(repo.url, repo.commit, "skins/plain");
  f.cleanup();
  assert.deepEqual(shape(repo.url), [...FETCH_SEQUENCE(repo.url, repo.commit, repo.commit), ["rev-parse", "HEAD"], ["rev-parse", "HEAD:skins/plain"]]);

  fs.rmSync(log);
  const missing = "0123456789abcdef0123456789abcdef01234567";
  await assert.rejects(SS.fetchSkinSource(repo.url, missing, null));
  assert.deepEqual(shape(repo.url), [["init", "-q", "<checkout>"], ["remote", "add", "origin", "<url>"], ["fetch", "-q", "--depth", "1", "--", "origin", missing], ["fetch", "-q", "origin"], ["-c", "advice.detachedHead=false", "checkout", "-q", "--detach", missing]],
    "a commit that cannot be fetched alone is looked for with a full fetch, then the checkout refuses it");

  fs.rmSync(log);
  await assert.rejects(SS.fetchSkinSource(repo.url, "no-such-branch", null));
  assert.deepEqual(shape(repo.url), [["init", "-q", "<checkout>"], ["remote", "add", "origin", "<url>"], ["fetch", "-q", "--depth", "1", "--", "origin", "no-such-branch"]], "a branch or a tag is never retried");

  fs.rmSync(log);
  await assert.rejects(SS.fetchSkinSource(repo.url, null, "skins/none"));
  assert.deepEqual(fs.readdirSync(SKINS_DIR).filter((n) => n.startsWith(".incoming-")), [], "every failure removes the temporary folder");
});

test("module side, installation pinned on a commit: the same four commands with the commit id", async () => {
  const repo = moduleRepo();
  const r = await I.installModule(`${repo.url}#${repo.commit}`, { expectId: "alpha" });
  assert.equal(r.ok, true, JSON.stringify(r));
  const seq = shape(repo.url);
  const at = seq.findIndex((a) => a[0] === "init");
  assert.deepEqual(seq.slice(at, at + 5), [...FETCH_SEQUENCE(repo.url, repo.commit, repo.commit), ["rev-parse", "HEAD"]]);
});

test("module side, installation on a tag or a branch: one shallow single-branch clone", async () => {
  const repo = moduleRepo();
  repo.g("tag", "v1.0.0");
  assert.equal((await I.installModule(`${repo.url}#v1.0.0`, { expectId: "alpha" })).ok, true);
  const clone = shape(repo.url).find((a) => a[0] === "clone");
  assert.deepEqual(clone, ["clone", "--depth", "1", "--single-branch", "--branch", "v1.0.0", "--", "<url>", "<checkout>"]);
});

test("module side, the check of a module that follows a branch: remote head by ls-remote, then the shallow fetch only when it moved", async () => {
  const repo = moduleRepo();
  assert.equal((await I.installModule(`${repo.url}#main`, { expectId: "alpha" })).ok, true);
  fs.rmSync(log);
  assert.deepEqual(await I.checkForUpdateDetailed("alpha"), { check: { available: false, remote: repo.commit }, failed: false });
  assert.deepEqual(shape(repo.url), [["ls-remote", "--", "<url>", "refs/heads/main"]], "same commit: nothing is downloaded");

  change(repo, "1.1.0");
  fs.rmSync(log);
  const c = await I.checkForUpdateDetailed("alpha");
  assert.deepEqual([c.failed, c.check.available, c.check.target, c.check.level], [false, true, "1.1.0", "minor"]);
  assert.deepEqual(shape(repo.url), [["ls-remote", "--", "<url>", "refs/heads/main"], ...FETCH_SEQUENCE(repo.url, "main"), ["rev-parse", "HEAD"]]);
  assert.deepEqual(fs.readdirSync(MODULES_DIR).filter((n) => n.startsWith(".incoming-")), []);
});

test("module side, the diagnostic that compares with the source: the same shallow fetch of the installed reference", async () => {
  const repo = moduleRepo();
  assert.equal((await I.installModule(`${repo.url}#main`, { expectId: "alpha" })).ok, true);
  fs.rmSync(log);
  const d = await RI.diagnoseModule("alpha", { compare: "network" });
  assert.equal(d?.comparison?.state, "identical", JSON.stringify(d?.comparison));
  const seq = shape(repo.url);
  const at = seq.findIndex((a) => a[0] === "init");
  assert.deepEqual(seq.slice(at, at + 5), [...FETCH_SEQUENCE(repo.url, "main"), ["rev-parse", "HEAD"]]);
});

test("module side, a personal repository of modules: the same fetch, in the system temporary folder, of the reference or of HEAD", async () => {
  const repo = moduleRepo();
  const list = await MS.discoverModules({ url: repo.url }, { fresh: true });
  assert.deepEqual(list.map((m) => m.id), ["alpha"]);
  assert.deepEqual(shape(repo.url), FETCH_SEQUENCE(repo.url, "HEAD"));
  fs.rmSync(log);
  repo.g("tag", "v1.0.0");
  await MS.discoverModules({ url: repo.url, ref: "v1.0.0" }, { fresh: true });
  assert.deepEqual(shape(repo.url), FETCH_SEQUENCE(repo.url, "v1.0.0"));
  fs.rmSync(log);
  await MS.discoverModules({ url: repo.url, ref: repo.commit }, { fresh: true });
  assert.deepEqual(shape(repo.url), FETCH_SEQUENCE(repo.url, repo.commit, repo.commit));
  fs.rmSync(log);
  await assert.rejects(MS.discoverModules({ url: repo.url, ref: "no-such-branch" }, { fresh: true }));
  assert.deepEqual(shape(repo.url), FETCH_SEQUENCE(repo.url, "no-such-branch").slice(0, 3), "a branch or a tag is never retried");
});

/* ───────────── the tags and the head of a remote ───────────── */

test("remote tags: stable versions only, one series at a time, from `ls-remote --tags --refs`; the skin side picks the highest", async () => {
  const repo = moduleRepo();
  for (const t of ["v1.0.0", "v1.2.0", "v1.10.0", "v2.0.0-rc.1", "glass/v1.0.1", "glass/v1.1.0", "other/v9.0.0", "release/v9.9.9", "latest"]) repo.g("tag", t);
  repo.g("tag", "-a", "-m", "annotated", "v1.3.0");
  assert.deepEqual(await I.remoteTags(repo.url), ["v1.0.0", "v1.2.0", "v1.3.0", "v1.10.0"]);
  assert.deepEqual(await I.remoteTags(repo.url, "glass/"), ["glass/v1.0.1", "glass/v1.1.0"]);
  assert.deepEqual(await I.remoteTags(repo.url, "none/"), []);
  assert.deepEqual(shape(repo.url), [["ls-remote", "--tags", "--refs", "--", "<url>"], ["ls-remote", "--tags", "--refs", "--", "<url>"], ["ls-remote", "--tags", "--refs", "--", "<url>"]]);
  fs.rmSync(log);
  assert.equal(await SS.latestStableTag(repo.url), "v1.10.0");
  assert.equal(await SS.latestStableTag(repo.url, "glass/"), "glass/v1.1.0");
  assert.equal(await SS.latestStableTag(repo.url, "none/"), null);
  assert.deepEqual(shape(repo.url), [["ls-remote", "--tags", "--refs", "--", "<url>"], ["ls-remote", "--tags", "--refs", "--", "<url>"], ["ls-remote", "--tags", "--refs", "--", "<url>"]]);
  await assert.rejects(SS.latestStableTag("file:///no/such/repo"), "an unreachable repository raises");
});

test("module side, a module pinned on a tag is offered the highest stable tag of its own series", async () => {
  const repo = moduleRepo();
  repo.g("tag", "v1.0.0");
  assert.equal((await I.installModule(`${repo.url}#v1.0.0`, { expectId: "alpha" })).ok, true);
  fs.rmSync(log);
  assert.deepEqual(await I.checkForUpdateDetailed("alpha"), { check: { available: false, remote: "v1.0.0" }, failed: false });
  change(repo, "1.1.0"); repo.g("tag", "v1.1.0"); repo.g("tag", "v1.2.0-rc.1");
  fs.rmSync(log);
  assert.deepEqual(await I.checkForUpdateDetailed("alpha"), { check: { available: true, target: "v1.1.0", remote: "v1.1.0", level: "minor" }, failed: false });
  assert.deepEqual(shape(repo.url), [["ls-remote", "--tags", "--refs", "--", "<url>"]]);
});

test("skin side: the head of a branch or of the default branch, null when there is none", async () => {
  const repo = moduleRepo();
  assert.equal(await SS.remoteHead(repo.url), repo.commit);
  assert.equal(await SS.remoteHead(repo.url, "main"), repo.commit);
  assert.equal(await SS.remoteHead(repo.url, "no-such-branch"), null);
  assert.deepEqual(shape(repo.url), [["ls-remote", "--", "<url>", "HEAD"], ["ls-remote", "--", "<url>", "refs/heads/main"], ["ls-remote", "--", "<url>", "refs/heads/no-such-branch"]]);
  await assert.rejects(SS.remoteHead("file:///no/such/repo"), "an unreachable repository raises");
});

test("remoteCommitOf: the commit of a reference without downloading; an annotated tag by its peeled line; null when unknown or unreachable", async () => {
  const repo = moduleRepo();
  repo.g("tag", "light"); repo.g("tag", "-a", "-m", "annotated", "ann");
  assert.equal(await I.remoteCommitOf(repo.url, "main"), repo.commit);
  assert.equal(await I.remoteCommitOf(repo.url, "light"), repo.commit);
  assert.equal(await I.remoteCommitOf(repo.url, "ann"), repo.commit, "the commit, not the tag object");
  assert.equal(await I.remoteCommitOf(repo.url, null), repo.commit);
  assert.equal(await I.remoteCommitOf(repo.url, "nope"), null);
  assert.equal(await I.remoteCommitOf("file:///no/such/repo", "main"), null);
  assert.deepEqual(shape(repo.url).slice(0, 5), [
    ["ls-remote", "--", "<url>", "main", "main^{}"], ["ls-remote", "--", "<url>", "light", "light^{}"], ["ls-remote", "--", "<url>", "ann", "ann^{}"],
    ["ls-remote", "--", "<url>", "HEAD"], ["ls-remote", "--", "<url>", "nope", "nope^{}"],
  ]);
  // Inside a pass the answer for one (repository, reference) is read once.
  fs.rmSync(log);
  await I.withSharedSources(async () => { await I.remoteCommitOf(repo.url, "main"); await I.remoteCommitOf(repo.url, "main"); });
  assert.equal(shape(repo.url).length, 1);
});

test("the delays of the git calls: 90 s by default, 30 s to read a remote commit, a file of a checkout or an access code", () => {
  // The delays cannot be waited for in a test: they are read from the sources that hold the plumbing (the installer before it moved to gitSource.ts, then both).
  const root = path.resolve(import.meta.dirname, "../../src/core");
  const code = ["modules/installer.ts", "gitSource.ts"].filter((f) => fs.existsSync(path.join(root, f))).map((f) => fs.readFileSync(path.join(root, f), "utf8")).join("\n");
  const count = (re) => (code.match(re) ?? []).length;
  assert.equal(count(/async function git\(args: string\[\], cwd\?: string, env\?: Record<string, string>, timeoutMs = 90_000\)/g), 1, "git(): 90 s");
  assert.equal(count(/\["ls-remote", "--", url, ref \|\| "HEAD", \.\.\.\(ref \? \[`\$\{ref\}\^\{\}`\] : \[\]\)\], undefined, undefined, 30_000\)/g), 1, "the commit of a reference: 30 s");
  assert.equal(count(/runRaw\(a1, cwd, 30_000, 1024\)/g) + count(/runRaw\(a2, cwd, 30_000, maxBytes \+ 1024\)/g), 2, "the size and the content of a file of a checkout: 30 s each");
  assert.equal(count(/runGit\(\["ls-remote", "--", url, "HEAD"\], undefined, undefined, 30_000, \{ url, code \}\)/g), 1, "the check of an access code: 30 s");
  assert.equal(count(/timeout: 10_000/g), 2, "the probe of the git version and the read of an origin: 10 s each");
});
