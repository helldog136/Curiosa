// Site animations (docs/SITE-MOTION.md): the setting and its normalization, the reveal script (in a fake DOM: every fallback), the marked-up output (public only),
// the core CSS (hidden only when it is safe to hide) and the admin form. No browser here: the real-browser checks are in the pull request.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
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
const route = await import("../../src/app/skins/reveal.js/route.ts");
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

// ── the script, in a fake DOM ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function world({ reduced = false, observer = true, observerThrows = false, hashIndex = -1, scrollY = 0, tiles = [] } = {}) {
  const log = [];
  const mk = (name, top, bottom, parent = null) => {
    const el = { name, top, bottom, parentNode: parent, attrs: new Map([["data-reveal", ""]]), setAttribute(k, v) { this.attrs.set(k, String(v)); log.push([name, k, String(v)]); }, getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }, hasAttribute(k) { return this.attrs.has(k); },
      matches(sel) { return sel === "[data-reveal]" && this.attrs.has("data-reveal"); }, getBoundingClientRect() { return { top: this.top, bottom: this.bottom }; } };
    return el;
  };
  const els = tiles.map((t) => mk(t.name, t.top, t.bottom));
  const root = { name: "html", parentNode: null, attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, String(v)); log.push(["html", k, String(v)]); }, getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; } };
  let io = null; const listeners = {}; let mo = null; const timers = [];
  const select = (sel) => {
    if (sel === "[data-reveal]") return els.filter((e) => e.attrs.has("data-reveal"));
    if (sel === "[data-reveal]:not([data-in])") return els.filter((e) => e.attrs.has("data-reveal") && !e.attrs.has("data-in"));
    return [];
  };
  const doc = {
    documentElement: root, body: { name: "body" },
    querySelectorAll: (sel) => select(sel), querySelector: (sel) => (sel === ":target" ? els[hashIndex] ?? null : null),
    addEventListener(t, f) { (listeners[t] ??= []).push(f); },
  };
  class FakeIO { constructor(cb, opts) { if (observerThrows) throw new Error("boom"); this.cb = cb; this.opts = opts; this.watched = new Set(); io = this; } observe(e) { this.watched.add(e); } unobserve(e) { this.watched.delete(e); } }
  class FakeMO { constructor(cb) { this.cb = cb; mo = this; } observe() {} }
  const win = {
    innerHeight: 800, scrollY, IntersectionObserver: observer ? FakeIO : undefined, MutationObserver: FakeMO,
    matchMedia: (q) => ({ matches: reduced && /reduce/.test(q) }), addEventListener(t, f) { (listeners[`win:${t}`] ??= []).push(f); },
  };
  const sandbox = { document: doc, window: win, MutationObserver: FakeMO, IntersectionObserver: win.IntersectionObserver, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } };
  vm.runInNewContext(C.REVEAL_SCRIPT, sandbox, { timeout: 1000 });
  return { els, root, log, listeners, timers, mk, get io() { return io; }, get mo() { return mo; }, flag: () => root.attrs.has("data-motion-js"), state: () => Object.fromEntries(els.map((e) => [e.name, e.getAttribute("data-in")])) };
}
const TILES = [{ name: "visible", top: 100, bottom: 300 }, { name: "below", top: 900, bottom: 1100 }, { name: "far", top: 2000, bottom: 2200 }];

test("script: under 1 KB, same origin address with a fingerprint, served immutable and never inline", async () => {
  assert.ok(Buffer.byteLength(C.REVEAL_SCRIPT) <= 1024, `${Buffer.byteLength(C.REVEAL_SCRIPT)} bytes`);
  assert.match(C.REVEAL_SCRIPT_URL, /^\/skins\/reveal\.js\?v=[0-9a-f]{10}$/);
  const res = route.GET();
  assert.equal(await res.text(), C.REVEAL_SCRIPT);
  assert.match(res.headers.get("cache-control"), /immutable/);
  assert.equal(res.headers.get("content-type"), "text/javascript; charset=utf-8");
  const layout = read("src/app/(site)/layout.tsx");
  assert.match(layout, /\{motion !== "none" && <script src=\{REVEAL_SCRIPT_URL\} \/>\}/, "loaded only when the level is not none");
  assert.doesNotMatch(layout, /REVEAL_SCRIPT\b(?!_URL)/, "never written inline in the page");
});

test("script: what is on screen is shown at once WITHOUT animation, the rest waits and is observed once (threshold 10 %, 8 % off the bottom), and the flag comes LAST", () => {
  const w = world({ tiles: TILES });
  assert.deepEqual(w.state(), { visible: "1", below: "0", far: "0" });
  assert.deepEqual([w.io.opts.threshold, w.io.opts.rootMargin], [0.1, "0px 0px -8% 0px"]);
  assert.deepEqual([...w.io.watched].map((e) => e.name), ["below", "far"]);
  assert.ok(w.flag());
  const last = w.log.at(-1);
  assert.deepEqual(last, ["html", "data-motion-js", ""], "the flag is the last write: before it nothing is hidden");
  // scrolling: the observer answers for one element: it animates ("" = animate), once, and is no longer watched
  w.io.cb([{ target: w.els[1], isIntersecting: true }, { target: w.els[2], isIntersecting: false }]);
  assert.deepEqual(w.state(), { visible: "1", below: "", far: "0" });
  assert.deepEqual([...w.io.watched].map((e) => e.name), ["far"]);
});

test("script: no flag (so nothing is ever hidden) without IntersectionObserver, when the visitor asks for less motion, or when the observer cannot even be created", () => {
  for (const o of [{ observer: false }, { reduced: true }, { observerThrows: true }]) {
    const w = world({ ...o, tiles: TILES });
    assert.equal(w.flag(), false, JSON.stringify(o));
    assert.deepEqual(w.state(), { visible: null, below: null, far: null }, "no element was touched");
  }
});

test("script: focus and an anchor show the element and its parents at once, even before the observer says anything", () => {
  const w = world({ tiles: TILES });
  const inner = { name: "link", parentNode: w.els[2], attrs: new Map(), hasAttribute() { return false; }, matches() { return false; } };
  w.listeners.focusin[0]({ target: inner });
  assert.equal(w.state().far, "1", "the card holding the focused link appears, without animation");
  assert.equal(w.state().below, "0", "the others keep waiting");
  // an anchor: the page opens on #below (or the hash changes later)
  const a = world({ tiles: TILES, hashIndex: 1 });
  assert.deepEqual(a.state(), { visible: "1", below: "1", far: "0" });
  const b = world({ tiles: TILES });
  b.listeners["win:hashchange"][0]();   // no target: nothing breaks
  assert.deepEqual(b.state(), { visible: "1", below: "0", far: "0" });
});

test("script: an element added later is shown (on screen) or waits (below), and a card hidden before the observer answered cannot stay hidden", () => {
  const w = world({ tiles: TILES });
  const late = w.mk("late", 200, 400), later = w.mk("later", 3000, 3200);
  w.els.push(late, later);
  w.mo.cb([{ addedNodes: [] }]);
  assert.deepEqual([late.getAttribute("data-in"), later.getAttribute("data-in")], ["1", "0"]);
  assert.ok([...w.io.watched].includes(later));
});

test("script: safety after 2.5 s: observer silent = everything shown; observer answering = nothing forced; scrolled with nothing revealed = everything shown", () => {
  const silent = world({ tiles: TILES });
  assert.equal(silent.timers[0].ms, 2500);
  silent.timers[0].fn();
  assert.deepEqual(silent.state(), { visible: "1", below: "1", far: "1" });

  const fine = world({ tiles: TILES });
  fine.io.cb([]);   // the observer did answer; the page did not scroll
  fine.timers[0].fn();
  assert.deepEqual(fine.state(), { visible: "1", below: "0", far: "0" });

  const stuck = world({ tiles: TILES, scrollY: 400 });
  stuck.io.cb([{ target: stuck.els[2], isIntersecting: false }]);
  stuck.timers[0].fn();
  assert.deepEqual(stuck.state(), { visible: "1", below: "1", far: "1" }, "scrolled, yet nothing was revealed: show all");
});

test("script: an element shown at once (anchor) is not animated again when the observer reaches it later", () => {
  const w = world({ tiles: TILES });
  w.els[2].setAttribute("data-in", "1");
  w.io.cb([{ target: w.els[2], isIntersecting: true }]);
  assert.equal(w.els[2].getAttribute("data-in"), "1");
});

// ── the core CSS ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("css: elements are hidden only under the flag, on screen, without a motion preference; only opacity and translate move; the keyframes have no end state", () => {
  const css = read("src/app/globals.css");
  const start = css.indexOf("@keyframes cu-reveal");
  const block = css.slice(start, css.indexOf("/* ── DOM stable"));
  assert.match(block, /@keyframes cu-reveal \{ from \{ opacity: 0; translate: 0 var\(--rv-y, 12px\); \} \}/);
  const media = block.slice(block.indexOf("@media"));
  assert.match(media, /^@media screen and \(prefers-reduced-motion: no-preference\) \{/);
  const hidden = block.split("\n").filter((l) => /opacity: 0; \}/.test(l));
  assert.equal(hidden.length, 1);
  assert.ok(block.indexOf(hidden[0]) > block.indexOf("@media screen and (prefers-reduced-motion: no-preference)"), "the hiding rule sits inside the media query");
  assert.match(hidden[0], /^\s*html\[data-motion-js\]\[data-motion\] \[data-reveal\]:not\(\[data-in=""\], \[data-in="1"\]\)/);
  assert.doesNotMatch(block, /transform|will-change|content-visibility|(?<!-)(?:top|left|margin|height|width)\s*:/, "no layout property, no transform");
  assert.match(block, /html\[data-motion="soft"\] \{ --rv-d: 450ms; --rv-y: 12px; --rv-s: 0ms; \}/);
  assert.match(block, /html\[data-motion="full"\] \{ --rv-d: 750ms; --rv-y: 24px; --rv-s: 70ms; \}/);
  assert.match(block, /cubic-bezier\(0\.22, 1, 0\.36, 1\) backwards/);
  assert.ok(Buffer.byteLength(block.replace(/\/\*[\s\S]*?\*\//g, "")) <= 1024, "the CSS stays under 1 KB");
  // the core sheet still cuts every animation when the visitor asks for less motion (unchanged, and it wins over a skin)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\*\s*\{\s*animation: none !important;/);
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
    assert.doesNotMatch(read(f), /data-reveal|\breveal=|revealAttrs|REVEAL_SCRIPT/, f);
  }
  assert.match(read("src/app/(site)/layout.tsx"), /<Blocks blocks=\{bannerBlocks\} locale=\{locale\} \/>/, "the banner is never revealed");
  assert.match(read("src/components/site/Footer.tsx"), /<Blocks blocks=\{blocks\} locale=\{locale\} \/>/, "the footer is never revealed");
});

// ── the admin form and the texts ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("form: a short help stays under the control, the detail is in the bubble, three segmented choices; texts FR and EN in parity within the length rules", () => {
  const page = read("src/app/admin/(panel)/appearance/page.tsx");
  assert.match(page, /<ActionForm action=\{saveMotion\} floating=\{floatingLabels\(t\)\}/);
  assert.match(page, /<Segmented name="motion" label=\{t\("appearance\.motion\.label"\)\} help=\{t\("appearance\.motion\.help"\)\} tip=\{t\("appearance\.motion\.tip"\)\}/);
  const fr = JSON.parse(read("src/locales/fr.json")), en = JSON.parse(read("src/locales/en.json"));
  const keys = ["label", "help", "tip", "none", "soft", "full", "save"].map((k) => `appearance.motion.${k}`);
  for (const k of keys) { assert.equal(typeof fr[k], "string", k); assert.equal(typeof en[k], "string", k); }
  for (const l of [fr, en]) {
    assert.ok(l["appearance.motion.label"].length <= 60 && !/:/.test(l["appearance.motion.label"]));
    assert.ok(l["appearance.motion.help"].length <= 60 && !/!/.test(l["appearance.motion.help"]));
    assert.ok(l["appearance.motion.tip"].split(/(?<=[.!?])\s+/).every((s) => s.split(/\s+/).length <= 20), "sentences of 20 words at most");
  }
  assert.equal(fr["appearance.motion.help"], "Fait apparaître les blocs au défilement.");
  assert.equal(en["appearance.motion.help"], "Blocks fade in as visitors scroll.");
  assert.deepEqual(["none", "soft", "full"].map((k) => fr[`appearance.motion.${k}`]), ["Aucune", "Douce", "Complète"]);
  assert.deepEqual(["none", "soft", "full"].map((k) => en[`appearance.motion.${k}`]), ["None", "Soft", "Full"]);
});
