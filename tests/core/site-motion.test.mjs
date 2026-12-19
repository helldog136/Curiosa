// Site animations (docs/SITE-MOTION.md): the setting and its normalization, the pure CSS sheet (nothing at level none, nothing hidden without support), the marked-up output (public only),
// the MCP setting and the admin form. No browser here: the real-browser checks (screenshots, layout shifts) are in the pull request.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const C = await import("@/core/motionConfig");
const { getMotion } = await import("@/core/motion");
const { setSetting } = await import("@/core/settings");
const { EntryList } = await import("../../src/components/site/EntryList.tsx");
const { Blocks } = await import("../../src/components/site/Blocks.tsx");
const actions = await import("@/app/admin/(panel)/appearance/actions");
const read = (p) => fs.readFileSync(p, "utf8");

beforeEach(() => db.reset());
after(() => db.close());

// ── the setting ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("level: absent, unknown or damaged = none; the three levels are kept; the key and the defaults are the documented ones", async () => {
  for (const v of [undefined, null, "", "Soft", "SOFT", " soft", "strong", 1, true, {}, [], ["soft"]]) assert.equal(C.normalizeMotion(v), "none", JSON.stringify(v));
  for (const v of ["none", "soft", "full"]) assert.equal(C.normalizeMotion(v), v);
  assert.deepEqual([...C.MOTION_LEVELS], ["none", "soft", "full"]);
  assert.equal(C.MOTION_KEY, "site.motion");
  assert.equal(C.MOTION_DEFAULT, "none", "an existing site looks the same after the update");
  assert.equal(C.MOTION_NEW_SITE, "soft", "a new site starts soft");
});

test("loader: a site that never saved the setting has none; a saved level is read back; a damaged row is none", async () => {
  assert.equal(await getMotion(), "none");
  await setSetting(C.MOTION_KEY, "full");
  assert.equal(await getMotion(), "full");
  await setSetting(C.MOTION_KEY, "loud");
  assert.equal(await getMotion(), "none");
  await setSetting(C.MOTION_KEY, 3);
  assert.equal(await getMotion(), "none");
});

test("setup wizard: a NEW site is written with the soft level (existing sites have no row, so none)", () => {
  const src = read("src/app/admin/(auth)/setup/actions.ts");
  assert.match(src, /\[MOTION_KEY, MOTION_NEW_SITE\]/);
});

test("admin action: saves one of the three levels, refuses anything else and keeps what was there", async () => {
  const u = await db.prisma.user.create({ data: { email: "owner@example.org", name: "Camille", role: "owner", passwordHash: "x" } });
  globalThis.curiosaTestSession = { user: { id: u.id, sv: 0 } };
  const form = (v) => { const f = new FormData(); if (v !== undefined) f.set("motion", v); return f; };
  assert.ok((await actions.saveMotion(null, form("full"))).ok);
  assert.equal(await getMotion(), "full");
  for (const bad of ["loud", "", "FULL", undefined]) {
    const r = await actions.saveMotion(null, form(bad));
    assert.ok(r.errors?.motion, `refused: ${JSON.stringify(bad)}`);
    assert.equal(await getMotion(), "full", "nothing changed");
  }
  assert.ok((await actions.saveMotion(null, form("none"))).ok);
  assert.equal(await getMotion(), "none");
});

// ── the sheet: pure CSS, nothing at level none ────────────────────────────────────────────────────────────────────────────────────────────
const strip = (css) => css.replace(/\n/g, "");

test("none: the page carries no motion byte (identity); the layout appends the sheet only under soft and full (same markup otherwise), and loads no script", () => {
  assert.equal(C.motionCss("none"), "");
  const layout = read("src/app/(site)/layout.tsx");
  assert.match(layout, /<style dangerouslySetInnerHTML=\{\{ __html: motion === "none" \? css : `\$\{css\}\\n\$\{motionCss\(motion\)\}` \}\} \/>/, "the one existing <style>: unchanged at level none, the motion sheet appended after the skin sheet otherwise");
  assert.doesNotMatch(layout, /data-core-motion/, "no extra element");
  assert.match(layout, /\{\.\.\.\(motion === "none" \? \{\} : \{ "data-motion": motion \}\)\}/, "no attribute at level none, not even an undefined prop in the page data");
  assert.doesNotMatch(layout, /REVEAL_SCRIPT|reveal\.js|data-motion-js/);
  assert.equal(fs.existsSync("src/app/skins/reveal.js"), false, "the script route is gone");
  assert.doesNotMatch(read("src/core/motionConfig.ts"), /IntersectionObserver|MutationObserver|createHash/, "no JavaScript for the reveal");
  assert.doesNotMatch(read("src/app/globals.css"), /cu-reveal|data-reveal|data-motion/, "the static sheet is the one of before: nothing in it for the setting");
});

test("sheet: tokens, durations, distances and stagger of each level", () => {
  const soft = strip(C.motionCss("soft")), full = strip(C.motionCss("full"));
  assert.match(soft, /--dur-reveal:300ms;--dur-page:150ms;--ease-out:cubic-bezier\(\.22,1,\.36,1\);--ease-in-out:cubic-bezier\(\.65,0,\.35,1\);--rv-y:12px;/);
  assert.match(full, /--dur-reveal:500ms;--dur-page:220ms;[^}]*--rv-y:24px;/);
  assert.match(soft, /--rv-end:64px;--rv-step:6px/);
  assert.match(full, /--rv-end:96px;--rv-step:10px/);
  assert.equal(C.REVEAL_STAGGER_MAX, 4);
  // the largest shifted range stays inside the entry range: nothing can stay half transparent
  assert.ok(40 + 4 * 6 <= 100 && 60 + 4 * 10 <= 100);
});

test("sheet: the reveal exists only under @supports (animation-timeline: view()); a browser without it hides nothing", () => {
  for (const level of ["soft", "full"]) {
    const css = strip(C.motionCss(level));
    const at = css.indexOf("@supports (animation-timeline: view()){");
    assert.ok(at > 0);
    const supported = css.slice(at, css.indexOf("@view-transition"));
    // outside @supports there is no rule on [data-reveal] and no `opacity: 0` rule: only the keyframes
    const outside = css.slice(0, at) + css.slice(css.indexOf("@view-transition"));
    assert.doesNotMatch(outside, /\[data-reveal\]/);
    assert.doesNotMatch(css.replace(/@keyframes[^{]+\{.*?\}\s*\}/g, ""), /opacity\s*:\s*0\b/, "nothing sets opacity 0 on an element: only keyframes do");
    assert.match(supported, /@media screen and \(prefers-reduced-motion:no-preference\)\{:root\[data-motion\] \[data-reveal\]\{animation:cu-reveal var\(--ease-out\) both;animation-timeline:view\(\);/);
  }
});

test("sheet: reduced motion = opacity only, and only when the level is not none; the core rule that cuts animations is beaten by the more specific !important rule", () => {
  const css = strip(C.motionCss("soft"));
  assert.match(css, /@keyframes cu-reveal-fade\{from\{opacity:0\}\}/);
  assert.match(css, /@media screen and \(prefers-reduced-motion:reduce\)\{:root\[data-motion\] \[data-reveal\]\{animation:cu-reveal-fade linear both !important;animation-timeline:view\(\) !important;animation-range:entry [^;]*? !important;\}\}/);
  assert.doesNotMatch(css.slice(css.indexOf("prefers-reduced-motion:reduce")).replace(/animation-range:[^;]*? !important;/, ""), /animation-range/, "every longhand of the reduced rule is important: an important `animation` shorthand resets a normal range");
  assert.doesNotMatch(css.slice(css.indexOf("prefers-reduced-motion:reduce")), /translate/, "no movement under reduce");
  assert.match(read("src/app/globals.css"), /@media \(prefers-reduced-motion: reduce\) \{\s*\*\s*\{\s*animation: none !important;/, "core rule unchanged (specificity 0 vs 0,3,0 with !important on both)");
});

test("sheet: only opacity and the individual translate move; no transform, no layout property, no will-change; the reveal keyframes have no end state", () => {
  for (const level of ["soft", "full"]) {
    const css = C.motionCss(level);
    assert.match(strip(css), /@keyframes cu-reveal\{from\{opacity:0;translate:0 var\(--rv-y\)\}\}/);
    assert.doesNotMatch(css, /transform|will-change|content-visibility|(?<![-\w])(?:top|left|margin|height|width|padding)\s*:/);
    assert.ok(Buffer.byteLength(css) <= 1800, `${Buffer.byteLength(css)} bytes`);
  }
});

test("sheet: page fade by @view-transition, 150 ms soft and 220 ms full, a cross-fade (opacity only)", () => {
  for (const level of ["soft", "full"]) {
    const css = strip(C.motionCss(level));
    assert.match(css, /@view-transition\{navigation:auto\}/);
    assert.match(css, /::view-transition-old\(root\)\{animation:cu-page-out var\(--dur-page\) var\(--ease-in-out\) both\}/);
    assert.match(css, /::view-transition-new\(root\)\{animation:cu-page-in var\(--dur-page\) var\(--ease-in-out\) both\}/);
    assert.match(css, /@keyframes cu-page-out\{to\{opacity:0\}\}@keyframes cu-page-in\{from\{opacity:0\}\}/);
  }
  assert.match(C.motionCss("soft"), /--dur-page:150ms/);
  assert.match(C.motionCss("full"), /--dur-page:220ms/);
});

test("MCP: site_settings_get shows the level; site_settings_set validates it, plans old -> new, applies it, refuses a stale plan, and nothing else changes", async () => {
  const S = await import("@/core/maintenance/siteSettings");
  assert.equal((await S.siteSettingsGet()).animations, "none", "a site without the setting reads none");
  assert.deepEqual(S.SITE_SETTINGS_INPUT.properties.animations.enum, ["none", "soft", "full"]);
  for (const bad of ["loud", "SOFT", 1, true, null, ""]) await assert.rejects(() => S.prepareSiteSettings({ animations: bad }), /animations: one of none, soft, full/, JSON.stringify(bad));
  await assert.rejects(() => S.prepareSiteSettings({ animations: "none" }), /Nothing to change/, "already none");
  const plan = await S.prepareSiteSettings({ animations: "full" });
  assert.deepEqual(plan.site.changes.map((c) => [c.field, c.from, c.to]), [["animations", "none", "full"]]);
  assert.match(plan.site.names, /site animations: "none" → "full"/);
  assert.equal(await getMotion(), "none", "preparing writes nothing");
  const out = await S.executeSiteSettings(plan, "mcp:test");
  assert.ok(out.ok, out.message);
  assert.equal(await getMotion(), "full");
  assert.equal((await S.siteSettingsGet()).animations, "full");
  const stale = await S.prepareSiteSettings({ animations: "soft" });
  await setSetting(C.MOTION_KEY, "none");
  const refused = await S.executeSiteSettings(stale, "mcp:test");
  assert.equal(refused.ok, false);
  assert.match(refused.message, /site animations changed since the request/);
  assert.equal(await getMotion(), "none");
});

// ── the marked-up output ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const entry = (n) => ({ id: `e${n}`, title: `Entry ${n}`, summary: "s", slug: `e${n}`, locale: "en", cover: null, icon: null, code: null, url: null, expired: false, isFallback: false, publishedAt: new Date("2026-01-01"), expiresAt: null, translations: [], fields: {} });
const list = (display, reveal, n = 7) => renderToStaticMarkup(React.createElement(EntryList, { entries: Array.from({ length: n }, (_, i) => entry(i)), collection: { display, clickAction: "page" }, locale: "en", defaultLocale: "en", reveal }));
const count = (html, re) => (html.match(re) ?? []).length;

test("cards: marked only when asked; the stagger index is capped at 4 and the first card has none; chips are never marked", () => {
  for (const d of ["cards", "list"]) {
    assert.equal(count(list(d, undefined), /data-reveal/g), 0, `${d}: nothing without the flag`);
    const html = list(d, true);
    assert.equal(count(html, /data-reveal/g), 7, d);
    assert.deepEqual([...html.matchAll(/--rv-i:(\d+)/g)].map((m) => Number(m[1])), [1, 2, 3, 4, 4, 4]);
  }
  assert.equal(count(list("links", true), /data-reveal/g), 0);
});

const md = (text) => ({ type: "markdown", text });
async function blocksHtml(props) { return renderToStaticMarkup(await Blocks({ locale: "en", ...props })); }

test("blocks: nothing is marked while the level is none, in the admin kit, in an admin panel or without the public flag", async () => {
  const blocks = [md("one"), md("two"), { type: "panel", kind: "cta", title: "Hi" }];
  await setSetting(C.MOTION_KEY, "none");
  assert.equal(count(await blocksHtml({ blocks, reveal: "all" }), /data-reveal/g), 0, "level none: the markup is the same as before the setting");
  await setSetting(C.MOTION_KEY, "soft");
  assert.equal(count(await blocksHtml({ blocks }), /data-reveal/g), 0, "no reveal prop (footer, banner)");
  assert.equal(count(await blocksHtml({ blocks, reveal: "all", kit: {} }), /data-reveal/g), 0, "admin kit");
  assert.equal(count(await blocksHtml({ blocks, reveal: "all", adminInstanceId: "i1", kit: {} }), /data-reveal/g), 0, "admin panel");
  assert.equal(count(await blocksHtml({ blocks, reveal: "all", adminEntry: { instanceId: "i1", panelId: "p", entryId: "e" } }), /data-reveal/g), 0, "entry section");
});

test("blocks: 'all' marks content blocks and panels; 'after-first' leaves the first block of the page alone; heading, banner, form and table are never marked", async () => {
  await setSetting(C.MOTION_KEY, "full");
  const blocks = [md("one"), md("two"), { type: "panel", kind: "cta", title: "Hi" }, { type: "heading", text: "H" }, { type: "banner", text: "B" }, { type: "table", columns: ["a"], rows: [["x"]] }];
  assert.equal(count(await blocksHtml({ blocks, reveal: "all" }), /data-reveal/g), 3);
  const after = await blocksHtml({ blocks, reveal: "after-first" });
  assert.equal(count(after, /data-reveal/g), 2);
  assert.ok(!/^<div class="[^"]*"><div data-reveal[^>]*>\s*<p[^>]*>one/.test(after), "the first block is not marked");
  assert.match(after, /<p[^>]*>one<\/p>/);
});

test("blocks: swatch and download cards, the copy card and the long article carry the mark; a video panel does not", async () => {
  await setSetting(C.MOTION_KEY, "soft");
  const blocks = [
    { type: "swatches", items: [{ name: "A", hex: "#112233" }, { name: "B", hex: "#445566" }] },
    { type: "downloads", items: [{ src: "/uploads/a.png", label: "A" }] },
    { type: "copy", text: "x" },
    { type: "entryContent", lang: "en", title: "T", body: "b" },
    { type: "panel", kind: "video", video: "/uploads/v.mp4", title: "V" },
  ];
  const html = await blocksHtml({ blocks, reveal: "all" });
  assert.equal(count(html, /data-reveal/g), 5, "2 swatches + 1 download + copy + article; the video panel is left alone");
});

test("public only: the admin and the overlays never ask for a reveal, and the old pages keep their calls", () => {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]));
  for (const f of [...walk("src/app/admin"), ...walk("src/app/overlays"), ...walk("src/components/admin")].filter((f) => /\.(tsx|ts)$/.test(f))) {
    assert.doesNotMatch(read(f), /data-reveal|\breveal=|revealAttrs|motionCss/, f);
  }
  assert.match(read("src/app/(site)/layout.tsx"), /<Blocks blocks=\{bannerBlocks\} locale=\{locale\} \/>/, "the banner is never revealed");
  assert.match(read("src/components/site/Footer.tsx"), /<Blocks blocks=\{blocks\} locale=\{locale\} \/>/, "the footer is never revealed");
});

// ── the admin form and the texts ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("form: three segmented choices, one « ? » on the title, each choice says what it does in its title attribute; texts FR and EN in parity within the length rules", () => {
  const page = read("src/app/admin/(panel)/appearance/options/page.tsx");
  assert.match(page, /<MotionCard action=\{saveMotion\} floating=\{floatingLabels\(t\)\}/);
  assert.match(page, /<Segmented name="motion" label=\{t\("appearance\.motion\.label"\)\} help=\{\[t\("appearance\.motion\.help"\)[^\n]*helpTip equal defaultValue=\{motion\}/);
  assert.match(page, /helpTip equal/, "ONE bubble on the title, equal columns");
  assert.doesNotMatch(page, /tip: t\(`appearance\.motion/, "no bubble per choice");
  const fr = JSON.parse(read("src/locales/fr.json")), en = JSON.parse(read("src/locales/en.json"));
  const keys = ["label", "help", "none", "soft", "full", "noneTip", "softTip", "fullTip", "invalid", "save"].map((k) => `appearance.motion.${k}`);
  for (const k of keys) { assert.equal(typeof fr[k], "string", k); assert.equal(typeof en[k], "string", k); }
  assert.equal(Object.keys(fr).filter((k) => k.startsWith("appearance.motion.")).length, keys.length, "no unused text");
  assert.equal(Object.keys(en).filter((k) => k.startsWith("appearance.motion.")).length, keys.length);
  for (const l of [fr, en]) {
    assert.ok(l["appearance.motion.label"].length <= 60 && !/:/.test(l["appearance.motion.label"]));
    assert.ok(l["appearance.motion.help"].length <= 60);
    for (const k of keys) { assert.doesNotMatch(l[k], /\b(clé|slug|instance|token|jeton|API|JSON|cache|CSS|key|script)\b/i, k); assert.ok(!/!/.test(l[k]), k); }
  }
  assert.deepEqual(["none", "soft", "full"].map((k) => fr[`appearance.motion.${k}`]), ["Aucune", "Douce", "Complète"]);
  assert.deepEqual(["none", "soft", "full"].map((k) => en[`appearance.motion.${k}`]), ["None", "Soft", "Full"]);
});
