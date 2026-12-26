// CARD TITLES AND THE FULL-TEXT TOOLTIP (T-157, core part of T-155 option A). A skin may now cut a card title at 3 to 6 lines with `line-clamp`
// (docs/SKINS.md §6.3): the end of the title is then hidden by the drawing, never by the page. The core therefore puts `title=` (the browser tooltip)
// with the FULL text on every heading link of a card or a list item, and changes nothing else: same accessible name, same HTML otherwise.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import React from "react";
import { renderToStaticMarkup, renderToPipeableStream } from "react-dom/server";
import { Writable } from "node:stream";

const { EntryList } = await import("@/components/site/EntryList");
const { SearchView } = await import("@/components/site/SearchView");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const { highlight, snippet } = await import("@/core/search/text");
const { sanitizeSkinCss } = await import("@/core/skins/sanitize");

const LONG = "Camille et etoile_nord racontent « une très longue histoire » & d'autres \"détours\" <b>sans fin</b> ".repeat(8).trim();
const view = (over = {}) => ({ id: "1", instanceId: "i", instanceKey: "blog", basePath: "blog", slug: "un", locale: "fr", isFallback: false, title: LONG, summary: "Un résumé", body: "", cover: null, icon: null, url: null, code: null, featured: false, tags: [], expired: false, publishedAt: null, expiresAt: null, fields: {}, availableLocales: ["fr"], translations: [], ...over });
const ENTRIES = [view(), view({ id: "2", slug: "deux", title: "Court", summary: "" }), view({ id: "3", slug: "trois", title: "Étoile d'été", summary: "Trois" })];
const list = (display) => renderToStaticMarkup(React.createElement(EntryList, { entries: ENTRIES, collection: { display, clickAction: "detail" }, locale: "fr", defaultLocale: "fr" }));
const html = (el) => new Promise((resolve, reject) => {
  let out = "";
  const sink = new Writable({ write(c, _e, cb) { out += c.toString(); cb(); } });
  const stream = renderToPipeableStream(el, { onAllReady() { stream.pipe(sink); sink.on("finish", () => resolve(out)); }, onError: reject, onShellError: reject });
});
const item = (title, o = {}) => ({ id: `entry:${title}`, title: highlight(title, ["histoire"]), typeLabel: "Blog", url: `/blog/${encodeURIComponent(title.length)}`, external: false, lang: null, date: new Date("2026-01-12T10:00:00Z"), excerpt: snippet("Le texte.", ["texte"]), ...o });
const search = () => html(React.createElement(SearchView, { outcome: { kind: "results", shown: "histoire", trimmed: false, items: [item(LONG), item("Court")], total: 2, reachable: 2, page: 1, pages: 1, perPage: 10, indexTruncated: false }, locale: "fr", defaultLocale: "fr", t: makeTranslator("fr") }));

/** The heading links of a markup: attributes and inner text (tags removed, entities decoded). */
const decode = (s) => s.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
function headingLinks(markup) {
  return [...markup.matchAll(/<h([23]) data-skin-part="heading"[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => {
    const a = /<a ([^>]*)>([\s\S]*?)<\/a>/.exec(m[2]);
    return { attrs: a[1], text: decode(a[2]), title: /(?:^| )title="([^"]*)"/.exec(a[1])?.[1] };
  });
}
const FIXTURE = JSON.parse(fs.readFileSync("tests/fixtures/card-title-before.json", "utf8"));

test("every card title link carries title= with the full text of the title (cards, rows, search results)", async () => {
  for (const [name, markup] of [["cards", list("cards")], ["list", list("list")], ["search", await search()]]) {
    const links = headingLinks(markup);
    assert.ok(links.length >= 2, `${name}: heading links found`);
    for (const l of links) {
      assert.notEqual(l.title, undefined, `${name}: « ${l.text.slice(0, 30)}… » has a title`);
      assert.equal(decode(l.title), l.text, `${name}: the tooltip is the full text of the title, nothing more`);
    }
  }
});

test("the accessible name does not change: no aria-label, no aria-describedby, no aria-labelledby on the link or its heading; the visible text is the title", async () => {
  for (const [name, markup] of [["cards", list("cards")], ["list", list("list")], ["search", await search()]]) {
    for (const m of markup.matchAll(/<h([23]) data-skin-part="heading"[^>]*>([\s\S]*?)<\/h\1>/g)) {
      assert.doesNotMatch(m[0], /aria-(label|describedby|labelledby)=/, `${name}: no ARIA added on the title`);
    }
    for (const l of headingLinks(markup)) assert.ok(l.text.length > 0, `${name}: the link keeps its text`);
  }
});

test("a public site without line-clamp: the HTML is the one of before, except the title attribute of the heading links (before/after comparison)", async () => {
  const strip = (markup) => markup.replace(/(<h[23] data-skin-part="heading"[^>]*>[\s\S]*?<a [^>]*?) title="[^"]*"([^>]*>)/g, "$1$2");
  assert.equal(strip(list("cards")), FIXTURE.cards, "cards: only title= is added");
  assert.equal(strip(await search()), FIXTURE.search, "search: only title= is added");
  assert.equal(list("list"), FIXTURE.list, "rows already had it: identical");
  // and the attribute is the only difference: putting the title back is the whole delta
  assert.ok(list("cards").length > FIXTURE.cards.length);
});

test("the tooltip is added to every heading link of a card, whatever the length (the same rule everywhere: always)", () => {
  const links = headingLinks(list("cards"));
  assert.deepEqual(links.map((l) => decode(l.title)), ENTRIES.map((e) => e.title));
});

// ── real Chromium: a test skin applies line-clamp: 3 ──
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: real render not tried";

test("real browser: a skin with line-clamp: 3 cuts a long title at 3 lines, the link stays clickable, the tooltip and the accessible name hold the whole title (390 and 1280 px)", { skip: skipBrowser, timeout: 180000 }, async () => {
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const core = await coreCss();
  const skin = sanitizeSkinCss('[data-skin-part="card"] [data-skin-part="link"]{line-clamp:3} [data-skin-part="list-item"] [data-skin-part="link"]{line-clamp:3}', { skinId: "t157" });
  assert.equal(skin.ok, true, JSON.stringify(skin.issues));
  const without = "";
  const sr = await search();
  const body = (list("cards")) + sr.slice(sr.indexOf("<ol"), sr.indexOf("</ol>") + 5);
  const page = (css) => `<!doctype html><html lang="fr" data-skin="t157"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${core}</style><style>${css}</style></head><body><main style="padding:16px">${body}</main></body></html>`;
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const width of [390, 1280]) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const p = await ctx.newPage();
      const measure = () => p.evaluate(() => [...document.querySelectorAll('[data-skin-part="heading"] > a[data-skin-part="link"], [data-skin-part="heading"] > a')].map((a) => {
        const cs = getComputedStyle(a), lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
        const r = a.getBoundingClientRect();
        return { text: a.textContent, title: a.getAttribute("title"), lines: Math.round(r.height / lh), clipped: a.scrollHeight > a.clientHeight + 1, display: cs.display, href: a.getAttribute("href"), w: Math.round(r.width) };
      }));
      // a skin without line-clamp: nothing is cut
      await p.setContent(page(without));
      const plain = await measure();
      assert.ok(plain.some((m) => m.lines > 3), `${width}: without a skin, the long title takes more than 3 lines (${plain.map((m) => m.lines)})`);
      assert.ok(plain.every((m) => !m.clipped), `${width}: nothing hidden without the skin`);
      // the test skin
      await p.setContent(page(skin.css));
      const cut = await measure();
      const long = cut.filter((m) => m.text.length > 100);
      assert.ok(long.length >= 2, `${width}: the long titles are there`);
      for (const m of long) {
        assert.equal(m.lines, 3, `${width}: cut at 3 lines (${m.lines})`);
        assert.ok(m.clipped, `${width}: the end is hidden by the drawing`);
        assert.equal(m.title, m.text, `${width}: the tooltip holds the whole title`);
      }
      for (const m of cut.filter((x) => x.text.length < 20)) assert.ok(m.lines <= 3 && !m.clipped, `${width}: a short title is not touched`);
      // clickable: the centre of the visible part of the first long link answers to a hit-test
      const hit = await p.evaluate(() => { const a = document.querySelector('[data-skin-part="heading"] > a'); const r = a.getBoundingClientRect(); const el = document.elementFromPoint(r.left + 8, r.top + 8); return !!el && (el === a || a.contains(el)); });
      assert.equal(hit, true, `${width}: the link is reachable at its visible part`);
      // accessible name: the whole text, tooltip included or not
      const name = await p.locator('[data-skin-part="heading"] > a').first().evaluate((a) => a.textContent.trim());
      assert.equal(name, LONG, `${width}: the text of the link (its accessible name) is the whole title`);
      // the accessibility tree: the link is named by its whole text (the tooltip is not read a second time as a name)
      const snap = (await p.locator('[data-skin-part="heading"]').first().ariaSnapshot()).replace(/\\"/g, '"');
      assert.ok(snap.includes(LONG.slice(0, 40)) && snap.includes(LONG.slice(-20)), `${width}: the accessibility tree names the link with the whole title: ${snap.slice(0, 300)}`);
      assert.equal((snap.match(/link /g) ?? []).length, 1, `${width}: one link, no second name`);
      await ctx.close();
    }
  } finally { await browser.close(); }
});
