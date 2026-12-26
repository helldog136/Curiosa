// Installed modules list + attention cards on a phone (visual hierarchy audit, items I3 and I4).
// I4: a module card shows at most TWO actions ("Settings", and "Content" when the module has some, R16) + the "⋯" menu for the rare ones (pin to the menu); on a narrow card
//     the actions go under the text, so the module name is never cut. NOTHING IS LOST: the inventory of the actions of each card (menu included) is compared with the one taken before the change.
// The real-browser part draws the real core CSS (Tailwind, container queries) in Chromium at 390 and 1280 px; it is skipped, with its reason, when there is no Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
await useTestDb();
const React = (await import("react")).default;
const { renderToPipeableStream } = await import("react-dom/server");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const { ExtensionCard } = await import("@/components/admin/ExtensionCard");

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const html = (el) => new Promise((resolve, reject) => {
  let out = "";
  const sink = new Writable({ write(c, _e, cb) { out += c.toString(); cb(); } });
  const stream = renderToPipeableStream(el, { onAllReady() { stream.pipe(sink); sink.on("finish", () => resolve(out)); }, onError: reject, onShellError: reject });
});
const t = makeTranslator("en");

// ── Invented modules: every combination of actions a card can carry ──
const inst = (id, key, extra = {}) => ({ id, key, name: key, state: "on", badge: 0, content: false, setup: { kind: "none" }, pinned: false, unpinTo: null, obsUrl: null, ...extra });
const mod = (id, name, instances, extra = {}) => ({ id, name, family: "content", type: "content", platform: null, version: "1.0.0", loaded: true, icon: "📰", description: "A short description of the module that is long enough to need two lines on a phone.", instances, count: instances.length, kept: 0, update: false, missing: false, auto: false, attention: "on", setup: { kind: "none" }, search: name, ...extra });
const FIXTURES = [
  mod("blog", "Blog", [inst("i-blog", "blog", { content: true, unpinTo: "integrations", pinned: true })], { update: true }),
  mod("links", "Link list", [inst("i-links", "links", { content: true, unpinTo: "integrations" })]),
  mod("pages", "Pages with a rather long name for a card", [inst("i-pages", "pages", { content: true })]),
  mod("faq", "Questions", [inst("i-faq", "faq", { unpinTo: "integrations", pinned: true })]),
  mod("plain", "Plain module", [inst("i-plain", "plain")]),
  mod("polls", "Polls", [inst("i-polls", "polls", { unpinTo: "integrations", obsUrl: "http://127.0.0.1:34740/overlays/polls" })], { family: "overlay-tools" }),
  mod("shows", "Shows", [inst("i-s1", "shows-a", { content: true, unpinTo: "integrations" }), inst("i-s2", "shows-b", { content: true })], { count: 2 }),
  mod("fresh", "Fresh module", [], { count: 0 }),
];

/** Every action of every card, menu included: [card, row, kind, label, target]. */
function inventory(markup) {
  const out = [];
  for (const card of markup.split('<li data-catalogue-item').slice(1)) {
    const id = /data-testid="extension-([\w-]+)"/.exec(card)?.[1];
    for (const m of card.matchAll(/<a [^>]*?href="([^"]+)"[^>]*?>(.*?)<\/a>/g)) {
      const label = /aria-label="([^"]+)"/.exec(m[0])?.[1] ?? m[2].replace(/<[^>]+>/g, "");
      out.push(`${id} | link | ${label.replace(/&#x27;/g, "'")} | ${m[1].replace(/&amp;/g, "&")}`);
    }
    for (const m of card.matchAll(/<button[^>]*data-testid="(pin|unpin)"[^>]*>(.*?)<\/button>/g)) out.push(`${id} | pin-form | ${m[2].replace(/<!-- -->/g, "")} | ${m[1]}`);
    for (const m of card.matchAll(/<button[^>]*type="submit"[^>]*>(.*?)<\/button>/g)) out.push(`${id} | submit | ${m[1].replace(/<[^>]+>/g, "")} |`);
  }
  return out;
}
const renderAll = (fixtures = FIXTURES) => html(React.createElement("ul", null, fixtures.map((m) => React.createElement(ExtensionCard, { key: m.id, t, m, advanced: false }))));

// The list taken from the code BEFORE this change (`git stash` + this same function), sorted. Same destinations, same labels: only the layout changes (Settings and Content stay visible).
const BEFORE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../fixtures/installed-cards-actions-before.json"), "utf8"));

test("inventory: every action of every module card (menu included) is still there, same label, same destination", async () => {
  const after = inventory(await renderAll()).sort();
  assert.ok(after.length >= 14, `the fixtures carry enough actions (${after.length})`);
  assert.deepEqual(after, [...BEFORE].sort(), "no action lost, none added: only its place changed");
});

test("inventory: \"Settings\" and \"Content\" stay visible buttons (R16: two actions), pin / unpin stay in the ⋯ menu", async () => {
  const markup = await renderAll();
  for (const card of markup.split('<li data-catalogue-item').slice(1)) {
    const id = /data-testid="extension-([\w-]+)"/.exec(card)?.[1];
    const m = FIXTURES.find((f) => f.id === id);
    const inMenu = [...card.matchAll(/<details[^>]*data-testid="row-menu"[^>]*>([\s\S]*?)<\/details>/g)].map((x) => x[1]).join("");
    const outside = card.replace(/<details[^>]*data-testid="row-menu"[^>]*>[\s\S]*?<\/details>/g, "");
    if (m.instances.length === 1 && m.instances[0].content) {
      assert.match(outside, /aria-label="Content — /, `${id}: Content is a visible button`);
      assert.ok(!/>Content</.test(inMenu), `${id}: Content is not in the menu`);
    }
    if (m.instances.length === 1 && m.instances[0].unpinTo) assert.match(inMenu, /data-testid="(pin|unpin)"/, `${id}: pin / unpin stay in the menu`);
  }
});

test("source: the card is a container (the actions go under the text when the card is narrow)", () => {
  const card = read("src/components/admin/ExtensionCard.tsx");
  assert.match(card, /className=\{`@container /);
  assert.match(card, /flex flex-col gap-3 @md:flex-row/);
});

// ── real Chromium ──
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: real render not tried";

async function withBrowser(fn) {
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const css = await coreCss();
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try { await fn(browser, (inner) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body><main style="padding:16px">${inner}</main></body></html>`); }
  finally { await browser.close(); }
}

test("real browser: the name of a module is never cut, at most 2 visible actions per card, actions under the text when narrow, no sideways scroll (390 and 1280 px)", { skip: skipBrowser, timeout: 180000 }, async () => {
  const cards = await renderAll();
  await withBrowser(async (browser, page) => {
    // 390: one column. 1280: the real list has two columns of ~440 px next to the side menu; a wide single column (900 px) shows the inline layout.
    for (const [width, gridClass, expectStacked] of [[390, "grid grid-cols-[minmax(0,1fr)] gap-3", true], [1280, "grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3", true], [1280, "mx-auto grid max-w-[900px] grid-cols-[minmax(0,1fr)] gap-3", false]]) {
      const p = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
      await p.setContent(page(`<div style="max-width:${width === 1280 && gridClass.includes("repeat") ? 960 : 1200}px"><ul class="${gridClass}">${cards.replace(/^<ul>|<\/ul>$/g, "")}</ul></div>`));
      const r = await p.evaluate(() => {
        const out = [];
        for (const li of document.querySelectorAll("li[data-catalogue-item]")) {
          const id = li.getAttribute("data-testid");
          const name = li.querySelector("span.font-semibold");
          const actions = li.querySelector('[data-testid="extension-actions"]');
          const textBlock = name.closest("div.min-w-0");
          const visible = [...actions.querySelectorAll("a, button, summary")].filter((e) => e.checkVisibility());
          const box = (e) => e.getBoundingClientRect();
          const a = box(actions), tb = box(textBlock);
          const desc = li.querySelector("p.text-muted");
          const chip = li.querySelector("[data-testid^=module-behind-], [data-testid^=module-missing-], [data-testid^=module-auto-], [data-testid^=module-kept-], [data-testid=platform-chip]");
          out.push({
            chipUnder: chip ? box(chip).top >= box(name).bottom - 1 : null,
            id, nameCut: name.scrollWidth > name.clientWidth + 1 || getComputedStyle(name).textOverflow === "ellipsis", nameHeight: Math.round(box(name).height),
            visible: visible.length, menuButtons: visible.filter((e) => e.tagName === "SUMMARY").length, minH: Math.min(...visible.map((e) => Math.round(box(e).height))), minW: Math.min(...visible.map((e) => Math.round(box(e).width))),
            under: a.top >= tb.bottom - 1, beside: a.left >= tb.right - 1 || a.left >= box(textBlock).left + box(textBlock).width - 1,
            cardOverflow: li.scrollWidth > li.clientWidth + 1, descShown: desc ? box(desc).height > 10 : false,
            obsCopyH: Math.round(box(li.querySelector("button[class*=border]") ?? li).height),
          });
        }
        return { out, hscroll: document.documentElement.scrollWidth > window.innerWidth };
      });
      assert.equal(r.hscroll, false, `${width}: no sideways scroll`);
      assert.equal(r.out.length, FIXTURES.length);
      for (const c of r.out) {
        if (c.id === "extension-shows") continue; // several instances: the actions of the module are checked below, row by row
        assert.equal(c.nameCut, false, `${width} ${c.id}: the name is not cut`);
        assert.ok(c.visible - c.menuButtons <= 2, `${width} ${c.id}: ${c.visible - c.menuButtons} visible actions besides the ⋯ menu (R16: at most 2)`);
        assert.ok(c.minH >= 24 && c.minW >= 24, `${width} ${c.id}: targets of at least 24 px (${c.minW} x ${c.minH})`);
        assert.equal(c.cardOverflow, false, `${width} ${c.id}: nothing overflows the card`);
        if (expectStacked && c.chipUnder !== null) assert.equal(c.chipUnder, true, `${width} ${c.id}: the pills are under the name when the card is narrow`);
        assert.ok(c.descShown, `${width} ${c.id}: the description stays visible`);
        if (expectStacked) assert.equal(c.under, true, `${width} ${c.id}: the actions are under the text`);
        else assert.equal(c.beside, true, `${width} ${c.id}: with room, the actions are beside the text`);
      }
      await p.context().close();
    }
  });
});

test("real browser: several instances: each row (besides its name, which is a link) has Settings + the ⋯ menu only; the menu opens inside the screen, with 44 px entries, and answers to the keyboard (Enter, Tab)", { skip: skipBrowser, timeout: 120000 }, async () => {
  const cards = await renderAll();
  await withBrowser(async (browser, page) => {
    for (const width of [390, 1280]) {
      const p = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
      await p.setContent(page(`<ul class="grid grid-cols-[minmax(0,1fr)] gap-3">${cards.replace(/^<ul>|<\/ul>$/g, "")}</ul>`));
      await p.evaluate(() => document.querySelector('[data-testid="extension-many-shows"]').setAttribute("open", ""));
      const rows = await p.evaluate(() => [...document.querySelectorAll('[data-testid^="extension-instance-"]')].map((row) => ({ id: row.getAttribute("data-testid"), visible: [...row.querySelectorAll("a, summary")].filter((e) => e.checkVisibility() && (e.hasAttribute("aria-label") || e.tagName === "BUTTON")).map((e) => e.getAttribute("aria-label")) })));
      assert.equal(rows.length, 2);
      for (const row of rows) assert.ok(row.visible.filter((l) => l && !/^More actions/.test(l)).length === 2 && row.visible.length <= 3, `${width} ${row.id}: Settings + Content (+ the ⋯ menu when there is something to pin): ${row.visible.join(" / ")}`);
      // keyboard: the menu button of the first card is reached with Tab after Settings, Enter opens, the first entry is next in the tab order
      const first = p.locator('[data-testid="extension-blog"]');
      await first.getByTestId("settings-blog").focus();
      await p.keyboard.press("Tab");
      assert.equal(await p.evaluate(() => document.activeElement?.textContent?.trim()), "Content", `${width}: Tab goes from Settings to Content`);
      await p.keyboard.press("Tab");
      assert.equal(await p.evaluate(() => document.activeElement?.tagName), "SUMMARY", `${width}: then to the ⋯ button`);
      await p.keyboard.press("Enter");
      assert.equal(await first.locator("details[data-testid=row-menu]").evaluate((d) => d.open), true, `${width}: Enter opens the menu`);
      await p.keyboard.press("Tab");
      const focused = await p.evaluate(() => ({ text: document.activeElement?.textContent?.trim(), href: document.activeElement?.getAttribute("href") }));
      assert.match(focused.text, /Remove from the menu/, `${width}: the first entry of the menu is the pin action`);
      const pop = await first.locator("details[data-testid=row-menu] > div").evaluate((d) => { const b = d.getBoundingClientRect(); return { left: b.left, right: b.right, w: window.innerWidth, items: [...d.querySelectorAll("a, button")].map((e) => Math.round(e.getBoundingClientRect().height)) }; });
      assert.ok(pop.left >= 0 && pop.right <= pop.w, `${width}: the menu opens inside the screen (${Math.round(pop.left)}..${Math.round(pop.right)} of ${pop.w})`);
      assert.ok(pop.items.length === 1 && pop.items.every((h) => h >= 44), `${width}: entries of 44 px: ${pop.items}`);
      await p.context().close();
    }
  });
});
