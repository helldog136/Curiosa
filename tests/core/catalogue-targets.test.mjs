// Catalogue (Admin > Modules > Add), 390 px: the "Adds settings to ..." links were 17 px high underlined words (52-128 px wide) and the pill shape was 11.2 px.
// Now: each page is a tag of at least 32 px (WCAG 2.5.8 asks 24 px), 8 px or more between neighbours, a 44 x 44 px reach for a finger (R39), nothing under 12 px,
// no horizontal scroll, and NOTHING LOST: the same links (same `href`, same words, same order) as the markup it replaces (frozen below as `legacyTopics`).
// The real-browser part uses the compiled core stylesheet (no server, no database needed); it is skipped when Chromium or Playwright is missing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";

const React = (await import("react")).default;
const { renderToPipeableStream } = await import("react-dom/server");
const html = (el) => new Promise((resolve, reject) => {
  let out = "";
  const sink = new Writable({ write(c, _e, cb) { out += c.toString(); cb(); } });
  const stream = renderToPipeableStream(el, { onAllReady() { stream.pipe(sink); sink.on("finish", () => resolve(out)); }, onError: reject, onShellError: reject });
});
const { CatalogueTopics } = await import("@/components/admin/CatalogueTopics");
const { StatusPill } = await import("@/components/admin/StatusPill");
const { ui } = await import("@/components/admin/ui");

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const h = React.createElement;

const LABEL = "Adds settings to";
const ADD = "/admin/extensions/add";
// Invented modules; the topic words are the ones of the places vocabulary.
const CARDS = [
  { id: "etoile_nord", name: "Etoile Nord alerts", topics: [["alerts", "Alerts"], ["chat", "Chat"], ["rewards", "Rewards"]] },
  { id: "lune_douce", name: "Lune douce", topics: [["other-accounts", "Other accounts"]] },
  { id: "camille_tools", name: "Camille tools", topics: [["other-accounts", "Other accounts"], ["numbers", "Numbers"], ["planning", "Planning"], ["participation", "Participation"], ["a-longer-page-name", "A longer page name here"]] },
  { id: "short_ones", name: "Short ones", topics: [["ia", "IA"], ["fx", "FX"], ["tv", "TV"]] },
  { id: "no_topic", name: "No topic", topics: [] },
];

/** The markup this change replaces, kept word for word (an underlined link in a sentence, a ", " between two links). */
const legacyTopics = (c) => c.topics.length === 0 ? null : h("p", { className: "text-sm text-muted", "data-testid": `topics-${c.id}` },
  LABEL, " ", c.topics.map(([id, title], i) => h("span", { key: id }, i > 0 ? ", " : "", h("a", { href: `${ADD}?topic=${id}`, className: "underline hover:text-accent" }, title))));
const nextTopics = (c) => h(CatalogueTopics, { label: LABEL, testid: `topics-${c.id}`, topics: c.topics.map(([id, title]) => ({ id, href: `${ADD}?topic=${id}`, title })) });

const card = (c, topics) => h("li", { key: c.id, "data-catalogue-item": "", className: `${ui.card} flex flex-col gap-4` },
  h("p", { className: "text-lg font-semibold leading-tight" }, c.name),
  h("p", { className: "mt-1 line-clamp-4 text-sm leading-5 text-muted" }, "A short description of this module, long enough to take two lines on a phone screen."),
  topics(c),
  h("div", { className: "mt-auto flex flex-wrap items-center justify-between gap-3" }, h("span", { className: "flex flex-wrap items-center gap-2" }, h(StatusPill, { tone: "ok" }, "suggested")), h("a", { href: `/admin/extensions/add/details?id=${c.id}`, className: ui.btnPrimary }, "Discover")));
const list = (topics) => h("ul", { className: "grid gap-4 sm:grid-cols-2" }, CARDS.map((c) => card(c, topics)));

const linksOf = (markup) => [...markup.matchAll(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map((m) => `${m[1].replaceAll("&amp;", "&")}|${m[2].replace(/<[^>]*>/g, "")}`);

test("nothing lost: the same links, with the same address, words and order, as the markup it replaces", async () => {
  const before = await html(list(legacyTopics));
  const after = await html(list(nextTopics));
  const topicLinks = (m) => linksOf(m).filter((l) => l.includes("?topic="));
  assert.equal(topicLinks(before).length, 3 + 1 + 5 + 3, "the fixture has twelve topic links");
  assert.deepEqual(topicLinks(after), topicLinks(before));
  assert.deepEqual(linksOf(after), linksOf(before), "every link of the cards (topics and Discover button)");
  assert.equal(after.includes('data-testid="topics-etoile_nord"'), true, "the test id is kept");
  assert.equal(after.includes("topics-no_topic"), false, "a module with no topic draws nothing, as before");
  for (const [, title] of CARDS.flatMap((c) => c.topics)) assert.ok(after.includes(`>${title}</a>`), `${title} is still the text of its link`);
  assert.ok(after.includes(`>${LABEL}</span>`), "the sentence start is still written");
});

test("static: the page uses the component, and the pill shape is no longer drawn at 0.7rem", () => {
  const page = read("src/app/admin/(panel)/extensions/add/page.tsx");
  assert.match(page, /<CatalogueTopics label=\{t\("catalogue\.addsTo"\)\}/);
  assert.doesNotMatch(page, /className="underline hover:text-accent">\{topicTitle/, "no underlined 17 px topic link left in the page");
  const topics = read("src/components/admin/CatalogueTopics.tsx");
  assert.match(topics, /tap-area inline-flex min-h-8 /, "32 px tag with the 44 px hit area");
  assert.match(topics, /border-line-strong/, "the tag outline is the strong line (3:1), not the 1.2:1 hairline");
  assert.match(topics, /text-accent-text/, "the tag text looks like a link (action colour), not like the muted sentence");
  assert.doesNotMatch(topics, /\bborder-line\b(?!-)/, "no hairline outline left");
  assert.doesNotMatch(read("src/components/admin/StatusPill.tsx"), /text-\[0\.7rem\]/);
});

// ── real Chromium ──
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found (set PLAYWRIGHT_MODULE and CHROMIUM_PATH): the real render was not tried";

/** Runs in the page: what the audit measures (targets under 24 px, text under 12 px, horizontal scroll) and what a finger reaches. */
const measure = () => {
  const visible = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; };
  const targets = [...document.querySelectorAll("main a, main button, main summary, main [role=button], main input:not([type=hidden])")].filter(visible);
  // Page coordinates (the tags are measured one at a time, scrolled to the middle of the screen: `elementFromPoint` answers null below the fold).
  const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left + scrollX, t: r.top + scrollY, r: r.right + scrollX, b: r.bottom + scrollY, w: r.width, h: r.height }; };
  const smallTargets = targets.filter((e) => e.getBoundingClientRect().height < 24).map((e) => e.textContent.trim().slice(0, 24));
  const smallText = []; const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT); let n;
  while ((n = walker.nextNode())) { if (!n.textContent.trim() || !visible(n.parentElement)) continue; const fs = parseFloat(getComputedStyle(n.parentElement).fontSize); if (fs < 12) smallText.push(`${n.textContent.trim().slice(0, 12)} ${fs}px`); }
  const owns = (el, x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t)); };
  const tags = [...document.querySelectorAll("[data-testid^=topics-] a")].filter(visible).map((a) => {
    a.scrollIntoView({ block: "center", inline: "nearest" });
    const b = box(a), cx = (b.l + b.r) / 2 - scrollX, cy = (b.t + b.b) / 2 - scrollY;
    return { name: a.textContent.trim(), ...b, reachUp: owns(a, cx, cy - 20), reachDown: owns(a, cx, cy + 20), reachSide: owns(a, Math.max(b.l - scrollX + 1, cx - 20), cy) && owns(a, Math.min(b.r - scrollX - 1, cx + 20), cy) };
  });
  scrollTo(0, 0);
  // Colours as the screen draws them: a 1x1 canvas turns any CSS colour into plain RGB.
  const rgb = (c) => { const x = document.createElement("canvas").getContext("2d"); x.fillStyle = "#000"; x.clearRect(0, 0, 1, 1); x.fillStyle = c; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
  const first = document.querySelector("[data-testid^=topics-] a");
  const bg = rgb(getComputedStyle(document.body).backgroundColor);
  const contrast = first ? { border: ratio(rgb(getComputedStyle(first).borderTopColor), bg), text: ratio(rgb(getComputedStyle(first).color), bg), muted: ratio(rgb(getComputedStyle(first.parentElement).color), bg) } : null;
  // The gap between two neighbouring targets: the larger of the horizontal and the vertical distance (0 or less = they touch or overlap).
  const gaps = []; for (let i = 0; i < tags.length; i++) for (let j = i + 1; j < tags.length; j++) { const a = tags[i], c = tags[j]; const dx = Math.max(c.l - a.r, a.l - c.r), dy = Math.max(c.t - a.b, a.t - c.b); const g = Math.max(dx, dy); if (g < 30) gaps.push(g); }
  const buttons = targets.filter((e) => e.className.includes("bg-accent")).map((e) => e.getBoundingClientRect().height);
  return { contrast, smallTargets, smallText, hscroll: document.documentElement.scrollWidth - document.documentElement.clientWidth, tags, minGap: gaps.length ? Math.min(...gaps) : null, buttons, glyphs: [...document.querySelectorAll("[data-pill-glyph]")].map((g) => parseFloat(getComputedStyle(g).fontSize)) };
};

test("real browser: no target under 24 px, nothing under 12 px, no horizontal scroll, 8 px between tags, 44 px reach, the same links (390 and 1280 px)", { skip: skipBrowser, timeout: 180000 }, async () => {
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const css = await coreCss();
  const page = (inner) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body class="bg-bg text-fg"><main class="p-4 sm:p-8">${inner}</main></body></html>`;
  // The old pill shape, frozen: the same glyph drawn at 0.7rem (11.2 px).
  const oldGlyph = '<p><span aria-hidden="true" data-pill-glyph="ok" class="mr-1 text-[0.7rem] leading-none">✓</span></p>';
  const [before, after] = [(await html(list(legacyTopics))) + oldGlyph, await html(list(nextTopics))];
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const width of [390, 1280]) {
      const run = async (markup) => {
        const ctx = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 600, isMobile: width < 600 });
        const p = await ctx.newPage();
        await p.setContent(page(markup));
        const m = await p.evaluate(measure);
        const links = await p.evaluate(() => [...document.querySelectorAll("main a")].map((a) => `${a.getAttribute("href")}|${a.textContent.trim()}`));
        await ctx.close();
        return { ...m, links };
      };
      const was = await run(before), now = await run(after);
      // The measure sees the problem on the old markup (so the test fails without the change), and not on the new one.
      assert.ok(was.smallTargets.length >= 10, `${width}: the old markup has topic links under 24 px (a long one wraps to two lines) (${was.smallTargets.length})`);
      assert.ok(was.smallText.length > 0, `${width}: the old pill shape is under 12 px`);
      assert.deepEqual(now.smallTargets, [], `${width}: a target is under 24 px high`);
      assert.deepEqual(now.smallText, [], `${width}: a text is under 12 px`);
      assert.ok(now.glyphs.length === CARDS.length && now.glyphs.every((g) => g >= 12), `${width}: the pill shapes are 12 px or more (${now.glyphs})`);
      // The tag still looks like a link: its text is the action colour at 4.5:1 or more against the page (WCAG 1.4.3), and no longer the muted colour of the sentence.
      assert.ok(now.contrast.text >= 4.5, `${width}: the tag text is ${now.contrast.text.toFixed(2)}:1 (4.5:1 at least)`);
      assert.ok(Math.abs(now.contrast.text - now.contrast.muted) > 0.01, `${width}: the tag text has the colour of the muted sentence`);
      assert.ok(now.hscroll <= 0, `${width}: horizontal scroll (${now.hscroll} px)`);
      assert.equal(now.tags.length, 12, `${width}: twelve tags`);
      for (const t of now.tags) {
        assert.ok(t.h >= 32 - 0.5, `${width}: ${t.name} is ${t.h} px high`);
        assert.ok(t.reachUp && t.reachDown && t.reachSide, `${width}: ${t.name} answers 20 px from its centre in each direction (the 44 x 44 px area) (up ${t.reachUp}, down ${t.reachDown}, sides ${t.reachSide})`);
      }
      assert.ok(now.minGap === null || now.minGap >= 8 - 0.5, `${width}: two tags are ${now.minGap} px apart (8 px at least)`);
      // A button that is alone (the card's action) keeps its 44 px on a phone, as before.
      if (width < 600) for (const b of now.buttons) assert.ok(b >= 44 - 0.5, `${width}: the action button is ${b} px high (44 px on a phone)`);
      // Nothing lost, in the real page: the same links in the same order, before and after.
      assert.deepEqual(now.links, was.links, `${width}: the links of the cards are the same`);
    }
  } finally { await browser.close(); }
});
