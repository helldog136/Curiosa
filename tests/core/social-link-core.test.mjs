import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { makeRepo } from "../helpers/repo.mjs";

// A social network module without code: the core builds its `social.link` button from the manifest (modules/socialLink.ts), reading the `profile` setting with
// `recognizeOne`. These tests write every expected value BY HAND (nothing is computed by the code under test), so they are the safety net of the address reading rule.
const db = await useTestDb();
process.env.CURIOSA_ALLOW_LOCAL_MODULES = "1";
const S = await import("@/core/social");
const SC = await import("@/core/socialCheck");
const R = await import("@/core/modules/registry");
const I = await import("@/core/modules/installer");
const { createInstance } = await import("@/core/instanceService");
const { getInstanceById } = await import("@/core/instances");
const { setSetting } = await import("@/core/settings");
const { parseManifest } = await import("@/core/modules/manifest");
const { recognizeOne } = await import("@/core/socialRecognize");
const { makeApi } = await import("@/core/modules/api");

beforeEach(() => db.reset());
after(() => db.close());

/** The `social` blocks of five real networks (copied from their manifests): hosts + template, aliases, forms and prefixes, a federated network, a site address only. */
const BLOCKS = {
  instagram: { name: "Instagram", icon: "instagram", hosts: ["instagram.com"], template: "https://www.instagram.com/{h}/", example: { en: "https://www.instagram.com/myname", fr: "https://www.instagram.com/monpseudo" },
    shapes: [{ re: "^/@?(?!(?:p|reel|reels|stories|explore|accounts|direct|tv)(?:/|$))([A-Za-z0-9._]{1,30})/?$", handle: true }] },
  "x-twitter": { name: "X", icon: "x", hosts: ["x.com"], template: "https://x.com/{h}", aliases: [["twitter.com", "x.com"]],
    shapes: [{ re: "^/@?(?!(?:home|explore|i|search|intent|share|hashtag|messages|notifications|settings|compose)(?:/|$))([A-Za-z0-9_]{1,15})/?$", handle: true }] },
  reddit: { name: "Reddit", icon: "reddit", hosts: ["reddit.com"], template: "https://www.reddit.com/user/{h}", tag: "u/",
    forms: [["^/?r/([A-Za-z0-9_]{2,21})/?$", "https://www.reddit.com/r/{1}"], ["^/?(?:u|user)/([A-Za-z0-9_-]{2,21})/?$", "https://www.reddit.com/user/{1}"]],
    shapes: [{ re: "^/(?:u|user)/([A-Za-z0-9_-]{2,21})/?$", handle: true }, { re: "^/r/([A-Za-z0-9_]{2,21})/?$", prefix: "r/", template: "https://www.reddit.com/r/{h}" }] },
  mastodon: { name: "Mastodon", icon: "mastodon", hosts: null, template: null, fediverse: true,
    shapes: [{ re: "^/@([A-Za-z0-9_.-]{1,60})/?$", withHost: true }, { re: "^/users/([A-Za-z0-9_.-]{1,60})/?$", withHost: true }, { re: "^/@([A-Za-z0-9_.-]{1,60}@[A-Za-z0-9.-]{1,200})/?$" }] },
  curiosa: { name: "Curiosa", icon: "curiosa", hosts: null, template: null, detect: false,
    shapes: [{ host: "^(?=[a-z0-9.-]{3,100}$)(?=.*\\.[a-z][a-z0-9-]*$)(?!.*\\.\\.)([a-z0-9][a-z0-9.-]*)$", fromHost: true, re: "^/?$", handle: true }] },
};
const manifestOf = (id, over = {}) => ({
  apiVersion: 2, id, name: { en: id, fr: id }, version: "1.0.0", type: "social", instances: "multiple", provides: [{ topic: "social.link" }],
  settings: [{ key: "profile", type: "text", label: { en: "Your profile address", fr: "Adresse de votre profil" }, example: "https://example.test/me" }], social: BLOCKS[id], ...over,
});
/** A network repository WITHOUT a main file: the manifest is all there is. */
const codeless = (id, over) => makeRepo({ "module.json": manifestOf(id, over) });
const stubCtx = (profile) => ({ setting: (key) => (key === "profile" ? profile : undefined) });
const button = async (id, profile) => {
  const loaded = await R.getModule(id);
  assert.ok(loaded, `${id} loads`);
  return loaded.def.exports["social.link"](stubCtx(profile), {});
};

/* ───────────── the reading rule, expected values written by hand ───────────── */

const CASES = [
  // [network, what the person typed, expected button as [label, url, icon]]
  ["instagram", "@MonPseudo", ["Instagram · MonPseudo", "https://www.instagram.com/MonPseudo/", "instagram"]],
  ["instagram", "MonPseudo", ["Instagram · MonPseudo", "https://www.instagram.com/MonPseudo/", "instagram"]],
  ["instagram", "  <https://www.instagram.com/MonPseudo/?igsh=1&utm_source=qr#a>  ", ["Instagram · MonPseudo", "https://www.instagram.com/MonPseudo/", "instagram"]],
  ["instagram", "instagram.com/MonPseudo", ["Instagram · MonPseudo", "https://www.instagram.com/MonPseudo/", "instagram"]],
  ["instagram", "WWW.Instagram.com/MonPseudo/", ["Instagram · MonPseudo", "https://www.instagram.com/MonPseudo/", "instagram"]],
  ["instagram", "“https://instagram.com/mon.pseudo”", ["Instagram · mon.pseudo", "https://www.instagram.com/mon.pseudo/", "instagram"]],
  ["instagram", "https://www.instagram.com:8443/x", ["Instagram · x", "https://www.instagram.com/x/", "instagram"]],   // a port is dropped by the address parser, as the generated code did
  ["instagram", "https://www.instagram.com/p/Cabc/", ["Instagram", "https://www.instagram.com/p/Cabc/", "instagram"]],
  ["x-twitter", "https://twitter.com/Moi?s=20", ["X · Moi", "https://x.com/Moi", "x"]],
  ["x-twitter", "@Moi", ["X · Moi", "https://x.com/Moi", "x"]],
  ["reddit", "u/pseudo", ["Reddit · u/pseudo", "https://www.reddit.com/user/pseudo", "reddit"]],
  ["reddit", "r/communaute", ["Reddit · r/communaute", "https://www.reddit.com/r/communaute", "reddit"]],
  ["reddit", "https://www.reddit.com/user/pseudo/", ["Reddit · u/pseudo", "https://www.reddit.com/user/pseudo", "reddit"]],
  ["mastodon", "@Nom@Piaille.FR", ["Mastodon · Nom@piaille.fr", "https://piaille.fr/@Nom", "mastodon"]],
  ["mastodon", "https://mastodon.social/@a", ["Mastodon · a@mastodon.social", "https://mastodon.social/@a", "mastodon"]],
  ["curiosa", "https://mysite.example", ["Curiosa · mysite.example", "https://mysite.example/", "curiosa"]],
];
const REFUSED = [
  // [network, what the person typed]: nothing is shown
  ["instagram", ""], ["instagram", "   "], ["instagram", "mon pseudo"], ["instagram", "@@x"], ["instagram", "http://www.instagram.com/x"],
  ["instagram", "https://www.instagram.com.evil.example/x"], ["instagram", "evil.example/instagram.com/x"], ["instagram", "https://user:pw@www.instagram.com/x"],
  ["instagram", "javascript:alert(1)"], ["instagram", "a".repeat(301)],
  ["x-twitter", "https://x.com.evil.example/x"], ["reddit", "R/Communaute"], ["mastodon", "mastodon.social:8443/@a"], ["mastodon", "nom"], ["mastodon", "https://mastodon.social/about"],
  ["curiosa", "localhost"], ["curiosa", "127.0.0.1"], ["curiosa", "monpseudo"], ["curiosa", "mysite.example"],
];

test("a module with a `social` block and NO main file gets its button from the core: same label, address and icon as the generated code gave", async () => {
  for (const id of Object.keys(BLOCKS)) assert.equal((await I.installModule(codeless(id).url)).ok, true, `${id} installs without a main file`);
  for (const [id, typed, [label, url, icon]] of CASES) {
    assert.deepEqual(await button(id, typed), [{ label, url, icon }], `${id} ← ${JSON.stringify(typed)}`);
  }
  for (const [id, typed] of REFUSED) assert.deepEqual(await button(id, typed), [], `${id} ← ${JSON.stringify(typed)}`);
  assert.deepEqual(await button("instagram", undefined), [], "setting never saved");
});

test("the button is the same for the same account however the address was pasted, and the icon falls back to the module id", async () => {
  const noIcon = { ...BLOCKS.instagram }; delete noIcon.icon;
  assert.equal((await I.installModule(codeless("instagram", { id: "my-insta", social: noIcon }).url)).ok, true);
  assert.deepEqual(await button("my-insta", "@MonPseudo"), [{ label: "Instagram · MonPseudo", url: "https://www.instagram.com/MonPseudo/", icon: "my-insta" }]);
});

test("end to end: an instance of a module without code shows in the site header, and the address is checked before saving", async () => {
  await I.installModule(codeless("instagram").url);
  const inst = await createInstance(db.prisma, { manifest: (await R.getModule("instagram")).manifest, nickname: "Mine", names: { en: "Mine" } });
  assert.deepEqual(await S.loadSocialLinks("en"), [], "nothing until the address is set");
  await setSetting(`instance.${inst.id}.profile`, "@MonPseudo");
  const links = await S.loadSocialLinks("en");
  assert.deepEqual(links.map((l) => [l.label, l.href, l.icon, l.module]), [["Instagram · MonPseudo", "https://www.instagram.com/MonPseudo/", "instagram", "instagram"]]);
  const mod = await R.getModule("instagram"), view = await getInstanceById(inst.id);
  assert.equal(SC.isSocialProfileField(mod, "profile"), true, "the Social page treats `profile` as an address to check");
  assert.deepEqual(await SC.previewSocialButton(mod, view, "instagram.com/AutrePseudo", "en"), { label: "Instagram · AutrePseudo", url: "https://www.instagram.com/AutrePseudo/" });
  assert.equal(await SC.previewSocialButton(mod, view, "https://www.facebook.com/x", "en"), null, "another network's address is not this one's");
});

/* ───────────── priority ───────────── */

test("a module that has its OWN `social.link` export keeps it: the core adds nothing", async () => {
  const own = makeRepo({ "module.json": manifestOf("instagram", { main: "index.mjs" }), "index.mjs": 'export default { exports: { "social.link": () => [{ label: "OWN", url: "https://own.example/", icon: "own" }] } };\n' });
  assert.equal((await I.installModule(own.url)).ok, true);
  assert.deepEqual(await button("instagram", "@MonPseudo"), [{ label: "OWN", url: "https://own.example/", icon: "own" }]);
});

test("a module that keeps code for something else but has no `social.link` export gets the button from the core, and its other exports stay", async () => {
  const stat = makeRepo({ "module.json": manifestOf("instagram", { main: "index.mjs" }), "index.mjs": 'export default { exports: { "social.stat": () => [{ label: "followers", value: 3 }] } };\n' });
  assert.equal((await I.installModule(stat.url)).ok, true);
  const loaded = await R.getModule("instagram");
  assert.deepEqual(await loaded.def.exports["social.link"](stubCtx("@MonPseudo"), {}), [{ label: "Instagram · MonPseudo", url: "https://www.instagram.com/MonPseudo/", icon: "instagram" }]);
  assert.deepEqual(await loaded.def.exports["social.stat"](stubCtx(""), {}), [{ label: "followers", value: 3 }]);
});

test("a module that does not provide `social.link`, or has no valid block, gets no export from the core", async () => {
  const quiet = makeRepo({ "module.json": manifestOf("instagram", { provides: [] }) });
  assert.equal((await I.installModule(quiet.url)).ok, true);
  assert.equal((await R.getModule("instagram")).def.exports, undefined, "no topic announced: nothing injected");
  await db.reset();
  const withCode = makeRepo({ "module.json": manifestOf("instagram", { main: "index.mjs", social: undefined }), "index.mjs": "export default {};\n" });
  assert.equal((await I.installModule(withCode.url)).ok, true, "a module with code may provide the topic without a block (its code answers or not)");
  assert.equal((await R.getModule("instagram")).def.exports, undefined);
});

/* ───────────── manifest guard ───────────── */

test("a module that provides `social.link` with no main file and no valid `social` block is refused, with the way out", async () => {
  const damaged = { ...BLOCKS.instagram, shapes: [{ re: "(a+)+b", handle: true }] };   // a nested quantifier: the block is dropped by the reader
  const refused = [["no block", { social: undefined }], ["a damaged block", { social: damaged }], ["a block of the wrong type", { social: "instagram" }]];
  for (const [label, over] of refused) {
    const parsed = parseManifest(manifestOf("instagram", over));
    assert.equal(parsed.ok, false, label);
    assert.match(parsed.error, /social/, label);
    assert.match(parsed.error, /main/, `${label}: the message names the way out`);
    assert.equal((await I.installModule(codeless("instagram", over).url)).ok, false, `${label}: installation refused`);
    assert.equal(await R.getModule("instagram"), null, label);
  }
  for (const [label, over] of [["a main file", { main: "index.mjs", social: undefined }], ["a valid block", {}], ["no topic", { provides: [], social: undefined }]]) {
    assert.equal(parseManifest(manifestOf("instagram", over)).ok, true, label);
  }
});

/* ───────────── same-process update ───────────── */

test("hot update in the same process: version N-1 WITH its own main, then N WITHOUT main: the core's button replaces the module's, and back", async () => {
  const oldCode = 'export default { exports: { "social.link": (ctx) => ctx.setting("profile") ? [{ label: "OLD " + ctx.setting("profile"), url: "https://old.example/", icon: "instagram" }] : [] } };\n';
  const repo = makeRepo({ "module.json": manifestOf("instagram", { main: "index.mjs", version: "1.0.0" }), "index.mjs": oldCode });
  repo.g("tag", "v1.0.0");
  assert.equal((await I.installModule(`${repo.url}#v1.0.0`)).ok, true);
  const inst = await createInstance(db.prisma, { manifest: (await R.getModule("instagram")).manifest, nickname: "Mine", names: { en: "Mine" } });
  await setSetting(`instance.${inst.id}.profile`, "@MonPseudo");
  assert.deepEqual((await S.loadSocialLinks("en")).map((l) => l.label), ["OLD @MonPseudo"], "N-1: the module's own code answers");

  // N: the code is gone from the repository (no main, no index.mjs), the manifest says so
  const release = (version, files, remove = []) => {
    for (const f of remove) fs.rmSync(path.join(repo.dir, f), { force: true });
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(repo.dir, name), typeof content === "string" ? content : JSON.stringify(content));
    repo.g("add", "-A"); repo.g("commit", "-q", "-m", `release ${version}`); repo.g("tag", `v${version}`);
  };
  release("1.1.0", { "module.json": manifestOf("instagram", { version: "1.1.0" }) }, ["index.mjs"]);
  const done = await I.updateModule("instagram");
  assert.deepEqual([done.ok, done.id], [true, "instagram"], JSON.stringify(done));
  assert.equal((await R.getModule("instagram")).manifest.main, undefined);
  assert.equal(fs.existsSync(path.join(R.moduleDir("instagram"), "index.mjs")), false, "the code file is gone from the installed folder");
  assert.deepEqual((await S.loadSocialLinks("en")).map((l) => [l.label, l.href]), [["Instagram · MonPseudo", "https://www.instagram.com/MonPseudo/"]], "N: the core answers, same instance, same setting");

  // and N+1 brings the code back: the module's own export wins again, still in the same process
  release("1.2.0", { "module.json": manifestOf("instagram", { main: "index.mjs", version: "1.2.0" }), "index.mjs": oldCode.replaceAll("OLD ", "NEW ") });
  assert.equal((await I.updateModule("instagram")).ok, true);
  assert.deepEqual((await S.loadSocialLinks("en")).map((l) => l.label), ["NEW @MonPseudo"]);
});

test("the load check of an update accepts a module without main (nothing to run) and the injected export has the right shape", async () => {
  await I.installModule(codeless("instagram").url);
  const loaded = await R.getModule("instagram");
  assert.equal(typeof loaded.def.exports["social.link"], "function");
  const checked = await R.verifyModuleLoad(await db.prisma.module.findUnique({ where: { id: "instagram" } }));
  assert.deepEqual(checked, { ok: true });
});

/* ───────────── the service ───────────── */

test("ctx.api.social.profile reads an address with the block of the caller's manifest, like the core's own button", async () => {
  const inst = { id: "i1", key: "reddit", moduleId: "reddit", names: {} };
  const api = makeApi(inst, "en", [], undefined, parseManifest(manifestOf("reddit")).manifest.social);
  assert.deepEqual(api.social.profile("u/pseudo"), { url: "https://www.reddit.com/user/pseudo", handle: "pseudo", tag: "u/pseudo" });
  assert.deepEqual(api.social.profile("https://www.reddit.com/r/communaute/?ref=x"), { url: "https://www.reddit.com/r/communaute", handle: null, tag: "r/communaute" });
  assert.equal(api.social.profile("https://www.instagram.com/x"), null, "another site");
  assert.equal(api.social.profile(""), null);
  assert.equal(api.social.profile(undefined), null);
  assert.deepEqual(api.social.profile(42), { url: "https://www.reddit.com/user/42", handle: "42", tag: "u/42" }, "a number is read as its text, like the setting would be");
  const spec = parseManifest(manifestOf("reddit")).manifest.social;
  for (const typed of ["u/pseudo", "r/Communaute", "reddit.com/user/x?utm_source=y", "", "mon pseudo"]) assert.deepEqual(api.social.profile(typed), recognizeOne(spec, typed), typed);
  const none = makeApi(inst, "en", []);
  assert.equal(none.social.profile("u/pseudo"), null, "a module whose manifest has no `social` block");
});

test("the test kit: fakeCtx({ social }).api.social.profile gives the core's answer; without a valid block it answers null", async () => {
  const { fakeCtx } = await import("../../testsupport/fakeCtx.mjs");
  const ctx = fakeCtx({ social: BLOCKS.instagram });
  assert.deepEqual(ctx.api.social.profile("@MonPseudo"), { url: "https://www.instagram.com/MonPseudo/", handle: "MonPseudo", tag: "MonPseudo" });
  assert.equal(ctx.api.social.profile("https://www.facebook.com/x"), null);
  assert.equal(fakeCtx().api.social.profile("@MonPseudo"), null, "no block");
  assert.equal(fakeCtx({ social: { name: "X" } }).api.social.profile("@MonPseudo"), null, "a block the core would refuse");
});
