// `pageBackground` of a site skin (manifest key), `ctx.theme.background` and `ctx.api.fonts.library()` (module API, read only, no permission).
// The key DESCRIBES the background the skin's style sheet paints; the core never draws it. See docs/SKINS.md, docs/MODULES.md, docs/POLICES.md.
import test, { beforeEach, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { copySkin, createSkinsRepo, FIXTURES, TEST_CORE } from "../helpers/skins.mjs";
import { makeTempDir } from "../helpers/tmp.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { setCoreVersionForTests } = await import("@/core/modules/compat");
setCoreVersionForTests(TEST_CORE);
const { parseSkinManifest } = await import("@/core/skins/manifest");
const V = await import("@/core/skins/validate");
const M = await import("@/core/skins/messages");
const PB = await import("@/core/skins/pageBackground");
const B = await import("@/core/background");
const S = await import("@/core/skins/service");
const A = await import("@/core/skins/appearance");
const { SKINS_DIR } = await import("@/core/config");
const { setSetting, getSiteConfig } = await import("@/core/settings");
const { bumpSettingsGeneration } = await import("@/core/settingsGeneration");
const { prisma } = await import("@/core/db");
const RN = await import("@/core/skins/render");
const { resetBackgroundTraceForTests } = await import("@/core/modules/context");
const { createInstance } = await import("@/core/instanceService");
const { buildContext } = await import("@/core/modules/context");
const R = await import("@/core/modules/registry");
const { getInstanceById } = await import("@/core/instances");
const { FIXTURE_MODULES } = await import("../helpers/fixtureModules.mjs");
const { makeApi } = await import("@/core/modules/api");
const { loadLibrary, urlNameOf } = await import("@/core/fonts/library");
const route = await import("../../src/app/fonts/[file]/route.ts");

const cat = createSkinsRepo();
const tmp = makeTempDir("curiosa-pagebg-");
let n = 0;
after(() => { db.close(); cat.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(async () => {
  await db.reset();
  fs.rmSync(SKINS_DIR, { recursive: true, force: true });
  await cat.clear();
  S.clearSkinCaches();
});

const manifestOf = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name, "skin.json"), "utf8"));
const withPage = (pageBackground, over = {}) => ({ ...manifestOf("plain-light"), ...over, pageBackground });
const refused = (m) => { const r = parseSkinManifest(m); assert.equal(r.ok, false, JSON.stringify(m.pageBackground)); return r.issues; };
const mk = (patch, files) => { const dir = path.join(tmp, `s${++n}`, "page-bg"); copySkin("page-bg", dir, { patch, files }); return dir; };
const check = (dir) => V.validateSkinFolder(dir, { coreVersion: TEST_CORE, folderName: path.basename(dir) });
const png = fs.readFileSync(path.join(FIXTURES, "page-bg/images/grain.png"));
const layer = (type, extra = {}) => ({ type, ...extra });
const STOPS = [{ color: "accent", a: 30 }, { color: "bg", a: 0 }];

// ── (a) the manifest ───────────────────────────────────────────────────────────────────────────────────────────────

test("manifest: a valid pageBackground is accepted with EVERY layer type (stripes and height-limited linear included)", () => {
  const sets = [
    [layer("linear", { angle: 180, height: 26, from: "bottom", stops: STOPS }), layer("radial", { stops: STOPS }), layer("dots", { color: "fg" })],
    [layer("grid", { color: "accent2" }), layer("stripes", { angle: 90, pitch: 88, thickness: 1, color: "#000000", a: 28 }), layer("spots", { count: 3, seed: 2 })],
    [layer("svg", { svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="{accent}"/></svg>' }), layer("image", { src: "skin:images/grain.png", fit: "tile" })],
    Array.from({ length: 6 }, () => layer("grid")),
  ];
  for (const set of sets) {
    const r = parseSkinManifest(withPage(set));
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.equal(r.manifest.pageBackground.length, set.length);
    assert.deepEqual(r.warnings, []);
  }
  const r = parseSkinManifest(withPage(sets[0]));
  assert.equal(r.manifest.pageBackground[0].height, 26, "checked and normalised layers (same parser as defaults.background)");
  assert.equal(r.manifest.pageBackground[1].type, "radial");
});

test("manifest: an invalid pageBackground REFUSES the manifest with a plain message in French and English", () => {
  const cases = {
    "7 layers": Array.from({ length: 7 }, () => layer("grid")),
    "unknown type": [layer("magic")],
    "not a list": { layers: [layer("grid")] },
    "a text": "grid",
    "an item that is not an object": [42],
    "https source": [layer("image", { src: "https://ok.example/a.png" })],
    "upload source": [layer("image", { src: "/uploads/123e4567-e89b-12d3-a456-426614174000.png" })],
    "parent folder": [layer("image", { src: "skin:../x.png" })],
    "parent folder inside": [layer("image", { src: "skin:images/../x.png" })],
    "not an image extension": [layer("image", { src: "skin:images/x.txt" })],
    "a font file": [layer("image", { src: "skin:fonts/x.woff2" })],
    "no picture folder": [layer("image", { src: "skin:x.png" })],
    "bad colour": [layer("grid", { color: "rouge" })],
    "bad stripes side": [layer("stripes", { side: "diagonal" })],
    "bad height": [layer("linear", { stops: STOPS, height: "tall" })],
    "bad from": [layer("linear", { stops: STOPS, height: 5, from: "left" })],
    "drawing with a script": [layer("svg", { svg: "<svg viewBox='0 0 1 1'><script>alert(1)</script></svg>" })],
  };
  for (const [name, set] of Object.entries(cases)) {
    const issues = refused(withPage(set));
    assert.deepEqual(issues.map((i) => i.code), ["page-background-bad"], name);
    assert.ok(issues[0].message.fr.length > 20 && issues[0].message.en.length > 20 && issues[0].hint.en.includes("skin:images"), name);
    assert.match(issues[0].message.en, /^The skin's page background/);
  }
  assert.match(refused(withPage([layer("grid"), layer("image", { src: "https://x.example/a.png" })]))[0].message.en, /\(pageBackground\.1\.src\)/, "says WHERE (layer and field), never what the author wrote");
  assert.ok(!JSON.stringify(refused(withPage([layer("image", { src: "https://evil.example/secret.png" })]))).includes("evil.example"));
});

test("manifest: an overlay skin ignores pageBackground with a warning; a skin without the key is exactly what it was", () => {
  const overlay = parseSkinManifest({ ...withPage([layer("grid")]), kind: "overlay", skinContract: 3 });
  assert.equal(overlay.ok, true, JSON.stringify(overlay.issues));
  assert.equal("pageBackground" in overlay.manifest, false);
  assert.deepEqual(overlay.warnings.map((w) => [w.code, w.severity]), [["manifest-unknown-key", "warning"]]);
  for (const name of fs.readdirSync(FIXTURES).filter((f) => f !== "page-bg")) {
    const raw = manifestOf(name);
    const r = parseSkinManifest(raw);
    if (!r.ok) continue;
    assert.equal("pageBackground" in r.manifest, false, name);
    assert.equal(r.warnings.some((w) => /pageBackground/.test(JSON.stringify(w))), false, name);
    // the same manifest with an EMPTY list declares nothing either
    const empty = parseSkinManifest({ ...raw, pageBackground: [] });
    assert.equal(empty.ok && "pageBackground" in empty.manifest, false, name);
  }
});

test("validation: a picture of pageBackground must be a file DECLARED in assets (kind image) and present; the fixture skin is valid", () => {
  const ok = check(path.join(FIXTURES, "page-bg"));
  assert.deepEqual(ok.issues, []);
  assert.equal(ok.ok, true);
  assert.equal(ok.manifest.pageBackground.length, 6);
  const undeclared = check(mk((m) => { m.pageBackground = [layer("image", { src: "skin:images/other.png" })]; }, { "images/other.png": png }));
  assert.deepEqual(undeclared.issues.map((i) => [i.code, i.severity]), [["asset-not-declared", "error"], ["skin-file-unlisted", "error"]]);
  assert.equal(undeclared.ok, false);
  assert.match(undeclared.issues[0].message.en, /images\/other\.png/);
  const missing = check(mk((m) => { m.assets.push({ file: "images/gone.png", kind: "image" }); m.pageBackground = [layer("image", { src: "skin:images/gone.png" })]; }));
  assert.equal(missing.ok, false);
  assert.ok(missing.issues.some((i) => i.code === "asset-missing"));
  const wrongKind = check(mk((m) => { m.assets = m.assets.map((a) => ({ ...a, kind: a.file === "images/grain.png" ? "font" : a.kind })); }));
  assert.equal(wrongKind.ok, false, "a file declared as a font is not a picture");
});

test("messages: the new problem has FR/EN text with the same {variables}", () => {
  const e = M.catalogEntry("page-background-bad");
  assert.deepEqual(e.fr.match(/\{\w+\}/g), e.en.match(/\{\w+\}/g));
  assert.deepEqual(e.hintFr.match(/\{\w+\}/g) ?? [], e.hintEn.match(/\{\w+\}/g) ?? []);
  const m = M.catalogEntry("background-mincore");
  assert.ok(m.fr.trim() && m.en.trim() && m.hintFr.trim() && m.hintEn.trim());
  assert.deepEqual(m.fr.match(/\{\w+\}/g) ?? [], m.en.match(/\{\w+\}/g) ?? []);
  assert.deepEqual(m.hintFr.match(/\{\w+\}/g) ?? [], m.hintEn.match(/\{\w+\}/g) ?? []);
});

// ── (a2) minCore of a skin whose defaults.background needs core 0.68.0 ────────────────────────────────────────────

test("minCore: stripes (or a height-limited linear) in defaults.background needs minCore 0.68.0; pageBackground never does", () => {
  const checkAt = (dir) => V.validateSkinFolder(dir, { coreVersion: "0.68.0", folderName: path.basename(dir) });
  const codes = (r) => r.issues.map((i) => i.code);
  const withBg = (background, minCore) => mk((m) => { m.defaults.background = background; if (minCore === undefined) delete m.minCore; else m.minCore = minCore; });
  const stripes = [layer("stripes", { pitch: 6, a: 10 })];
  const limited = [layer("linear", { angle: 180, height: 20, from: "bottom", stops: STOPS })];
  // refused with an older minCore, or none
  for (const [what, bg] of [["stripes", stripes], ["linear with height", limited], ["stripes among others", [layer("grid"), ...stripes]]]) {
    for (const minCore of ["0.67.0", "0.4.0", undefined]) {
      const r = checkAt(withBg(bg, minCore));
      assert.equal(r.ok, false, `${what} / ${minCore}`);
      assert.ok(codes(r).includes("background-mincore"), `${what} / ${minCore}: ${codes(r)}`);
    }
  }
  const refusedIssue = checkAt(withBg(stripes, "0.67.0")).issues.find((i) => i.code === "background-mincore");
  assert.equal(refusedIssue.severity, "error");
  // a skin that is ALREADY installed is only warned about when it is read again (the core was updated, the skin was not): it never becomes invalid
  const reread = V.validateSkinFolder(withBg(stripes, "0.67.0"), { coreVersion: "0.68.0", folderName: "page-bg", reading: true });
  const rereadIssue = reread.issues.find((i) => i.code === "background-mincore");
  assert.equal(rereadIssue.severity, "warning");
  assert.equal(reread.ok, true, JSON.stringify(reread.issues.filter((i) => i.severity === "error")));
  assert.match(refusedIssue.message.en, /0\.68\.0/);
  assert.match(refusedIssue.message.fr, /0\.68\.0/);
  // accepted from 0.68.0 on
  for (const bg of [stripes, limited]) {
    const r = checkAt(withBg(bg, "0.68.0"));
    assert.equal(codes(r).includes("background-mincore"), false);
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.equal(V.validateSkinFolder(withBg(bg, "0.69.1"), { coreVersion: "0.70.0", folderName: "page-bg" }).issues.some((i) => i.code === "background-mincore"), false);
  }
  // `stripes` only in pageBackground: an older core ignores the whole key with a warning, so nothing is asked (the fixture itself declares them with minCore 0.4.0)
  const onlyPage = check(mk((m) => { m.defaults.background = [layer("grid")]; m.minCore = "0.4.0"; m.pageBackground = [layer("stripes", { pitch: 5 }), layer("linear", { height: 30, stops: STOPS })]; }));
  assert.equal(onlyPage.ok, true, JSON.stringify(onlyPage.issues));
  assert.equal(onlyPage.issues.some((i) => i.code === "background-mincore"), false);
  // layers that an older core reads as they are: nothing asked ("from" alone changes nothing; a plain linear, a preset, "none")
  for (const bg of [[layer("linear", { stops: STOPS }), layer("grid")], [layer("linear", { from: "bottom", stops: STOPS })], "dusk", "none"]) {
    const r = check(withBg(bg, "0.4.0"));
    assert.equal(r.issues.some((i) => i.code === "background-mincore"), false, JSON.stringify(bg));
  }
  assert.equal(V.usesNewBackgroundLayers(undefined), false);
  assert.equal(V.usesNewBackgroundLayers([null, 3, "x"]), false);
  assert.equal(V.usesNewBackgroundLayers([{ type: "linear", height: "" }]), false);
  assert.equal(V.usesNewBackgroundLayers([{ type: "linear", height: 12 }]), true);
  // the shipped fixtures are untouched by the rule
  for (const name of fs.readdirSync(FIXTURES)) assert.equal(V.usesNewBackgroundLayers(manifestOf(name).defaults?.background), false, name);
});

// ── pure exposure helpers ────────────────────────────────────────────────────────────────────────────────────────

test("exposeLayers: a copy; skin pictures get the served address; https is external without src; drawings keep their tokens; no skin address without a base", () => {
  const base = "/skins/demo/2.0.0/";
  const read = (set, opts) => { const r = B.parseBackground(set, opts); assert.equal(r.ok, true, JSON.stringify(r)); return r.layers; };
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="{accent}" style="background:url(https://evil.example/x)"/></svg>';
  const skinLayers = read([layer("image", { src: "skin:images/grain.png" }), layer("svg", { svg }), layer("grid")], { images: "skin" });
  const out = PB.exposeLayers(skinLayers, base);
  assert.deepEqual(out.map((l) => l.type), ["image", "svg", "grid"]);
  assert.equal(out[0].src, base + "images/grain.png");
  assert.match(out[1].svg, /fill="\{accent\}"/, "the token is kept");
  assert.ok(!/evil\.example|style=/.test(out[1].svg), "what the checker drops never reaches a module: " + out[1].svg);
  assert.equal(skinLayers[0].src, "skin:images/grain.png", "the layers of the cache are not touched");
  out[2].gap = 1; out[1].svg = "x";
  assert.equal(skinLayers[2].gap, 48);
  assert.deepEqual(PB.exposeLayers(skinLayers).map((l) => l.type), ["svg", "grid"], "without an asset base a skin picture is left out, never exposed as skin:…");
  const site = read([layer("image", { src: "https://cdn.example/a.png?k=1", opacity: 40 }), layer("image", { src: "/uploads/123e4567-e89b-12d3-a456-426614174000.webp" })]);
  const [ext, up] = PB.exposeLayers(site);
  assert.deepEqual(ext, { type: "image", fit: "cover", position: "center", opacity: 40, external: true });
  assert.equal(up.src, "/uploads/123e4567-e89b-12d3-a456-426614174000.webp");
  // a drawing that happens to use the colour the checker is given for a token is left out rather than turned into a token
  const tricky = read([layer("svg", { svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="9" height="9" fill="#FE0A01"/></svg>' })]);
  assert.deepEqual(PB.exposeLayers(tricky), []);
});

// ── (b) ctx.theme.background ─────────────────────────────────────────────────────────────────────────────────────

async function install(id, from = id, opts = {}) {
  await cat.publish(id, { from, ...opts });
  const r = await S.installFromCatalogue(id);
  assert.equal(r.ok, true, JSON.stringify(r));
}
async function ctxOf() {
  await db.fixture("pages");
  const manifest = FIXTURE_MODULES.find((b) => b.manifest.id === "pages").manifest;
  const inst = await createInstance(db.prisma, { manifest, names: { en: "Pages", fr: "Pages" }, nickname: "Pages" });
  const mod = await R.getModule("pages");
  return () => getInstanceById(inst.id).then((i) => buildContext(mod, i, "en"));
}

test("ctx.theme.background: a site with no background and no skin gives { layers: [], skin: [] } and the colours of the theme are untouched", async () => {
  const ctx = await ctxOf();
  const c = await ctx();
  assert.deepEqual(c.theme.background, { layers: [], skin: [] });
  for (const k of ["accent", "bg", "fg", "surface", "gradient", "font", "fontKey"]) assert.equal(typeof c.theme[k], "string", k);
});

test("ctx.theme.background: `layers` follow the person's setting, else the skin's defaults.background; `skin` is the pageBackground with served addresses", async () => {
  const ctx = await ctxOf();
  await install("page-bg", "page-bg", { patch: (m) => { m.defaults.background = [{ type: "grid", color: "fg", gap: 32 }]; } });
  assert.equal((await A.chooseSkin("page-bg")).ok, true);
  let bg = (await ctx()).theme.background;
  assert.equal(bg.layers.length, 1, "the skin's own start");
  assert.deepEqual([bg.layers[0].type, bg.layers[0].gap], ["grid", 32]);
  assert.deepEqual(bg.skin.map((l) => l.type), ["linear", "stripes", "radial", "image", "image", "svg"]);
  assert.deepEqual(bg.skin.filter((l) => l.type === "image").map((l) => l.src), ["/skins/page-bg/1.0.0/images/grain.png", "/skins/page-bg/1.0.0/images/stone.svg"]);
  assert.deepEqual([bg.skin[0].height, bg.skin[0].from, bg.skin[1].pitch], [26, "top", 3]);
  assert.match(bg.skin[5].svg, /fill="\{accent\}"/, "tokens of a drawing stay tokens for the module");
  // the person's own setting wins for `layers`; `skin` is never replaceable
  await setSetting("theme.bgPreset", "custom");
  await setSetting("theme.bgCustom", JSON.stringify([{ type: "dots", color: "accent", gap: 20 }, { type: "stripes", pitch: 6 }]));
  bg = (await ctx()).theme.background;
  assert.deepEqual(bg.layers.map((l) => l.type), ["dots", "stripes"]);
  assert.equal(bg.skin.length, 6);
  // a preset
  await setSetting("theme.bgPreset", "dusk");
  assert.equal((await ctx()).theme.background.layers.length, 2);
});

test("ctx.theme.background: never CSS, never the raw bgCustom text, never an https picture, never an upload that no layer uses", async () => {
  const ctx = await ctxOf();
  await install("page-bg");
  await A.chooseSkin("page-bg");
  const upload = "/uploads/123e4567-e89b-12d3-a456-426614174000.png";
  await setSetting("theme.bgImage", upload);
  await setSetting("theme.bgPreset", "custom");
  const raw = JSON.stringify([{ type: "image", src: "https://cdn.example/secret.png?token=abc", fit: "tile" }, { type: "grid" }]);
  await setSetting("theme.bgCustom", raw);
  const bg = (await ctx()).theme.background;
  assert.deepEqual(bg.layers.map((l) => l.type), ["image", "image", "grid"], "the person's picture below, then their layers");
  assert.equal(bg.layers[0].src, upload, "an upload that a layer uses is listed (it is on the public page already)");
  assert.deepEqual(bg.layers[1], { type: "image", fit: "tile", position: "center", opacity: 100, external: true }, "https: the layer stays, without src, external");
  const text = JSON.stringify(bg);
  for (const never of ["cdn.example", "token=abc", "secret", "bgCustom", "gradient(", "nth-child", "background-image", ".cbg", "@font-face", "stylesheet"]) assert.ok(!text.includes(never), never);
  // no upload outside a layer
  await setSetting("theme.bgImage", "");
  await setSetting("theme.bgCustom", "[]");
  assert.ok(!JSON.stringify((await ctx()).theme.background).includes("/uploads/"));
  // a copy for each context: a module that changes it changes nothing for the next one
  const a = await ctx(); a.theme.background.skin.length = 0; a.theme.background.layers.push("x");
  const b = await ctx();
  assert.equal(b.theme.background.skin.length, 6);
  assert.equal(b.theme.background.layers.includes("x"), false);
});

test("ctx.theme.background: switching skin changes `skin` at the next request; basic and a skin without the key give []; a preview is never read", async () => {
  const ctx = await ctxOf();
  await install("page-bg");
  await install("plain-light");
  await A.chooseSkin("page-bg");
  assert.equal((await ctx()).theme.background.skin.length, 6);
  await A.chooseSkin("plain-light");
  assert.deepEqual((await ctx()).theme.background, { layers: [], skin: [] }, "a skin that declares nothing");
  await A.chooseSkin("page-bg");
  assert.equal((await ctx()).theme.background.skin.length, 6);
  await setSetting("skin.active", "basic");
  S.clearSkinCaches();
  assert.deepEqual((await ctx()).theme.background.skin, [], "basic declares no page background");
  // the skin that is only previewed (or only installed, not active) is not exposed
  await setSetting("skin.active", "plain-light");
  S.clearSkinCaches();
  assert.deepEqual((await ctx()).theme.background.skin, [], "installed but not active: nothing");
  assert.ok(!/previewSkinId|pageSkinId/.test(fs.readFileSync("src/core/skins/render.ts", "utf8").split("export const siteBackground")[1]), "siteBackground never passes a preview or a page skin");
});

test("ctx.theme.background: a skin whose files changed on disk falls back like the page does (basic: no skin layers)", async () => {
  const ctx = await ctxOf();
  await install("page-bg");
  await A.chooseSkin("page-bg");
  assert.equal((await ctx()).theme.background.skin.length, 6);
  fs.appendFileSync(path.join(SKINS_DIR, "page-bg", "1.0.0", "skin.css"), "\n/* tampered */\n");
  S.clearSkinCaches();
  assert.deepEqual((await ctx()).theme.background.skin, [], "same rule as the public page: a modified skin is replaced by basic");
});

// ── (b2) short memo of the site background per language (outside a page render) ───────────────────────────────────

const withMemo = (ms, fn) => async () => {
  RN.setBackgroundMemoMsForTests(ms);
  try { await fn(); } finally { RN.setBackgroundMemoMsForTests(null); }
};
const readBg = async (locale = "en") => RN.siteBackground(await getSiteConfig(locale), locale);

test("memo: off by default under test (no memo: a setting written is read at once)", async () => {
  RN.setBackgroundMemoMsForTests(null);
  assert.equal(RN.BACKGROUND_MEMO_MS, 2000);
  assert.equal((await readBg()).layers.length, 0);
  await setSetting("theme.bgPreset", "dusk");
  assert.equal((await readBg()).layers.length, 2, "the existing behaviour");
});

test("memo: with a duration, two reads give the same value even if the background setting changed in between", withMemo(60_000, async () => {
  assert.equal((await readBg()).layers.length, 0);
  await setSetting("theme.bgPreset", "dusk");
  assert.equal((await readBg()).layers.length, 0, "memoized");
  assert.equal((await ctxOf().then((c) => c())).theme.background.layers.length, 0, "a module context reads the memo too");
}));

test("memo: invalidateSkinCache() (and so a skin switch) makes the next read fresh", withMemo(60_000, async () => {
  await readBg();
  await setSetting("theme.bgPreset", "dusk");
  assert.equal((await readBg()).layers.length, 0);
  const { invalidateSkinCache } = await import("@/core/skins/invalidate");
  invalidateSkinCache();
  assert.equal((await readBg()).layers.length, 2);
  // a skin chosen later shows at the next read too
  await install("page-bg");
  assert.equal((await readBg()).skin.length, 0, "memoized: installing alone changes the generation but the entry was made after it");
  assert.equal((await A.chooseSkin("page-bg")).ok, true);
  assert.equal((await readBg()).skin.length, 6, "choosing a skin invalidates");
}));

test("memo: an entry too old is read again", withMemo(30, async () => {
  await readBg();
  await setSetting("theme.bgPreset", "dusk");
  assert.equal((await readBg()).layers.length, 0);
  await new Promise((r) => setTimeout(r, 70));
  assert.equal((await readBg()).layers.length, 2);
}));

test("memo: an invalidation that happens WHILE the background is being read leaves an entry that the next read refuses", withMemo(60_000, async () => {
  const { invalidateSkinCache } = await import("@/core/skins/invalidate");
  const realFind = prisma.module.findMany.bind(prisma.module);
  let once = true;
  // the module layer is the first thing the look reads: a skin or module change lands right then
  const undo = swapMethod(prisma.module, "findMany", (...args) => { if (once) { once = false; invalidateSkinCache(); } return realFind(...args); });
  try { await readBg(); } finally { undo(); }
  await setSetting("theme.bgPreset", "dusk");
  assert.equal((await readBg()).layers.length, 2, "the entry was made across an invalidation: it is not served");
  await setSetting("theme.bgPreset", "none");
  assert.equal((await readBg()).layers.length, 2, "an entry made after it is served again");
}));

test("memo: one entry per language", withMemo(60_000, async () => {
  await setSetting("i18n.enabled", ["en", "fr"]);
  assert.equal((await readBg("en")).layers.length, 0);
  await setSetting("theme.bgPreset", "dusk");
  assert.equal((await readBg("fr")).layers.length, 2, "another language is not served the entry of this one");
  assert.equal((await readBg("en")).layers.length, 0, "this language keeps its own entry");
  assert.equal((await readBg("fr")).layers.length, 2);
}));

test("memo: what is returned is always a copy (the first read, a read of the memo)", withMemo(60_000, async () => {
  await install("page-bg");
  assert.equal((await A.chooseSkin("page-bg")).ok, true);
  await setSetting("theme.bgPreset", "dusk");
  const mutate = (v) => { v.layers.push("x"); v.layers[0].type = "changed"; v.skin.length = 0; };
  const first = await readBg();
  mutate(first);
  const second = await readBg();
  assert.equal(second.skin.length, 6);
  assert.equal(second.layers.includes("x"), false);
  assert.equal(second.layers[0].type !== "changed", true, "the stored entry is not the object the first caller got");
  mutate(second);
  const third = await readBg();
  assert.deepEqual([third.layers.length, third.skin.length], [2, 6]);
  assert.notEqual(third, second);
  assert.notEqual(third.skin[0], second.skin[0]);
}));

// ── (b3) a failure to read the background: the module still works, one log line a minute ──────────────────────────

// the delegates of the extended client answer through a proxy (`mock.method` cannot see the method): replace the property, then put the method read before back
function swapMethod(delegate, name, fn) {
  const before = delegate[name];
  const old = Object.getOwnPropertyDescriptor(delegate, name);
  Object.defineProperty(delegate, name, { ...old, value: fn });
  return () => Object.defineProperty(delegate, name, { ...old, value: before });
}

/** Makes the NEXT read of the look fail without touching production code: while the module layer is read (first thing `resolveLook` does) the settings cache is dropped and the next settings read throws once. */
function armBackgroundFailure() {
  const realFind = prisma.setting.findMany.bind(prisma.setting);
  let armed = false;
  const undoSettings = swapMethod(prisma.setting, "findMany", (...args) => {
    if (!armed) return realFind(...args);
    armed = false;
    return Promise.reject(new Error("database unavailable (simulated)"));
  });
  const undoModules = swapMethod(prisma.module, "findMany", () => { armed = true; bumpSettingsGeneration(); return Promise.reject(new Error("module list unavailable")); });
  return () => { undoSettings(); undoModules(); };
}

test("ctx.theme.background: when the look cannot be read the module still gets its context, without `background`, and ONE log line a minute says why", async () => {
  const ctx = await ctxOf();
  // the module layer is cached for the whole process: drop it so that the read goes through the (failing) module list
  globalThis.curiosaModuleSkinLayer = undefined;
  resetBackgroundTraceForTests();
  const lines = [];
  const log = mock.method(console, "error", (...a) => { lines.push(a); });
  const restore = armBackgroundFailure();
  try {
    const first = await ctx();
    assert.equal("background" in first.theme && first.theme.background !== undefined, false, "no background: the same as an older core");
    assert.equal(typeof first.theme.accent, "string", "the rest of the theme is there");
    const traces = () => lines.filter((a) => String(a[0]).startsWith("[modules] site background unavailable:"));
    assert.equal(traces().length, 1);
    assert.deepEqual(traces()[0], ["[modules] site background unavailable:", "database unavailable (simulated)"], "the message of the error, never the object");
    // a second failure right after: no second line
    globalThis.curiosaModuleSkinLayer = undefined;
    const again = armBackgroundFailure;
    restore();
    const restore2 = again();
    try {
      const second = await ctx();
      assert.equal(second.theme.background, undefined);
      assert.equal(traces().length, 1, "at most one line a minute");
      // a minute later the next failure is written again
      globalThis.curiosaModuleSkinLayer = undefined;
      const realNow = Date.now.bind(Date);
      const clock = mock.method(Date, "now", () => realNow() + 61_000);
      try {
        restore2();
        const restore3 = again();
        try { await ctx(); } finally { restore3(); }
      } finally { clock.mock.restore(); }
      assert.equal(traces().length, 2);
    } finally { restore2(); }
  } finally {
    restore();
    log.mock.restore();
    globalThis.curiosaModuleSkinLayer = undefined;
  }
  // and the failure is not remembered: the next context reads the background normally
  assert.deepEqual((await ctx()).theme.background, { layers: [], skin: [] });
});

test("memo: a failure is never memoized (the next read works)", withMemo(60_000, async () => {
  const ctx = await ctxOf();
  globalThis.curiosaModuleSkinLayer = undefined;
  resetBackgroundTraceForTests();
  const log = mock.method(console, "error", () => {});
  const restore = armBackgroundFailure();
  try { assert.equal((await ctx()).theme.background, undefined); } finally { restore(); log.mock.restore(); globalThis.curiosaModuleSkinLayer = undefined; }
  assert.deepEqual((await ctx()).theme.background, { layers: [], skin: [] });
}));

// ── (c) ctx.api.fonts.library() ─────────────────────────────────────────────────────────────────────────────────

const apiOf = () => makeApi({ id: "i1", key: "k", moduleId: "pages", basePath: null }, "en", []);

test("fonts.library(): the shape, only the core's library, public addresses with the short hash, no upload, no path", async () => {
  const list = apiOf().fonts.library();
  const lib = loadLibrary();
  assert.equal(list.length, lib.families.length);
  assert.ok(list.length >= 20);
  assert.deepEqual(list.map((f) => f.id), lib.families.map((f) => f.id));
  for (const f of list) {
    assert.deepEqual(Object.keys(f).sort(), ["family", "files", "id", "weights"]);
    assert.equal(typeof f.family, "string");
    assert.deepEqual(f.weights, [...new Set(f.files.map((x) => x.weight))].sort((a, b) => a - b));
    for (const file of f.files) {
      assert.deepEqual(Object.keys(file).sort(), ["subset", "url", "weight"]);
      assert.match(file.url, /^\/fonts\/[a-z0-9][a-z0-9-]*-(?:400|700)-(?:latin|latin-ext)\.[0-9a-f]{10}\.woff2$/);
      assert.ok(lib.byUrlName.has(file.url.slice("/fonts/".length)), "an address the core serves for a library file");
    }
  }
  const json = JSON.stringify(list);
  assert.ok(!/\/fonts\/u-|"u-|sha256|[0-9a-f]{64}|\/home\/|\/tmp\/|library\.json|files\/|abs/.test(json), "no upload, no full hash, no disk path");
  assert.equal(JSON.stringify(apiOf().fonts.library()), json, "the same answer every time");
});

test("fonts.library(): an uploaded font is never listed, and a family outside the library is not either", async () => {
  const before = JSON.stringify(apiOf().fonts.library());
  await setSetting("theme.fontFiles", [{ id: "a".repeat(16), slug: "zzz-test", name: "Zzz Test", weight: 400, style: "normal", bytes: 1000 }]);
  await setSetting("theme.fontHeading", "up:zzz-test");
  const after = JSON.stringify(apiOf().fonts.library());
  assert.equal(after, before, "the library does not move with the person's own fonts");
  assert.ok(!/zzz|u-a{16}/i.test(after));
});

test("fonts.library(): every address is served by the core as font/woff2 (200)", async () => {
  const list = apiOf().fonts.library();
  for (const f of [list[0], list.at(-1), list[Math.floor(list.length / 2)]]) {
    for (const file of f.files) {
      const name = file.url.slice("/fonts/".length);
      const res = await route.GET(new Request(`http://localhost${file.url}`), { params: Promise.resolve({ file: name }) });
      assert.equal(res.status, 200, file.url);
      assert.equal(res.headers.get("content-type"), "font/woff2");
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    }
  }
  assert.equal(urlNameOf(loadLibrary().families[0].files[0]), list[0].files[0].url.slice(7), "same function as the core's own @font-face");
});

test("ctx.api.fonts is wired in the context and needs no permission", async () => {
  const ctx = await ctxOf();
  const c = await ctx();
  assert.equal(typeof c.api.fonts.library, "function");
  assert.ok(c.api.fonts.library().length >= 20);
});

// ── docs ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test("docs: MODULES.md, SKINS.md, POLICES.md and BACKGROUND.md describe the new surface (and what is never exposed)", () => {
  const read = (f) => fs.readFileSync(path.join("docs", f), "utf8");
  const modules = read("MODULES.md");
  for (const needle of ["ctx.theme.background", "ctx.api.fonts.library()", "absent on an older core", "then `layers`, then `skin` on top", "external: true", "`/fonts/u-…`", "no permission"]) assert.ok(modules.includes(needle), needle);
  const skins = read("SKINS.md");
  for (const needle of ["`pageBackground`", "skin:images/", "`defaults.background`", "does not draw it", "asset-not-declared"]) assert.ok(skins.includes(needle), needle);
  assert.ok(read("POLICES.md").includes("ctx.api.fonts.library()"));
  const bg = read("BACKGROUND.md");
  for (const needle of ["`stripes`", "`height`", "`from`", "An older core refuses a background that contains `stripes`"]) assert.ok(bg.includes(needle), needle);
});
