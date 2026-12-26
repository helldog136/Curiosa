// Tab bars that hold more tabs than the width allows (visual hierarchy audit, items I5 and I6, tabs part):
//  - Administration › Settings (component `Tabs`: 8 tabs, 9 in advanced mode, wrapped on 2 rows at 1280 px and on 3 rows at 390 px);
//  - the page of a module (component `PageTabs`: 7 tabs here, cut at the edge at 390 px with nothing to say that the row scrolls).
// Both now share ONE row, `TabScroller`: a single line that scrolls sideways inside itself, a fade + an arrow on the edge where tabs are still hidden (gone when
// everything fits, and at the end of the run), the current tab always brought into view, no label cut by "…". NOTHING IS LOST: the inventory of the tabs of both
// pages (labels, order, current tab, links to the panels, accessible names) is compared with the one taken on the real site BEFORE the change.
// The browser part runs the REAL components (compiled by SWC, with React) next to the real core CSS in Chromium at 390 and 1280 px, light and dark; it is skipped,
// with its reason, when there is no Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const BEFORE = JSON.parse(read("tests/fixtures/tab-scroll-inventory-before.json"));
// The width of the fade zones, as the component declares it (the tests below check the current tab against it).
let FADE = 60; // (the value when the component does not exist yet: the checks below then fail on what the page does, not on the import)
try { ({ TAB_FADE_PX: FADE } = await import("@/components/admin/TabScroller")); } catch { /* before the change: no component */ }

// ── pure rule: which scroll position shows the current tab whole, outside the fade zones ──
test("revealScrollLeft: nothing to do when the tab is inside; scrolls the minimum when it is under a fade; never goes below 0", async () => {
  const { revealScrollLeft, TAB_FADE_PX } = await import("@/components/admin/TabScroller");
  const row = (scrollLeft) => ({ left: 100, right: 442, scrollLeft });
  assert.equal(revealScrollLeft(row(0), { left: 110, right: 200 }), null, "first tab, row at the start: no left zone");
  assert.equal(revealScrollLeft(row(0), { left: 300, right: 442 - TAB_FADE_PX }), null, "ends exactly where the right zone starts");
  assert.equal(revealScrollLeft(row(0), { left: 300, right: 442 - TAB_FADE_PX + 10 }), 10, "under the right fade: scroll by the overlap");
  assert.equal(revealScrollLeft(row(0), { left: 500, right: 640 }), 640 - (442 - TAB_FADE_PX), "outside on the right: its end comes to the start of the fade");
  assert.equal(revealScrollLeft(row(300), { left: 100 + TAB_FADE_PX - 6, right: 250 }), 300 - 6, "under the left fade: scroll back by the overlap");
  assert.equal(revealScrollLeft(row(300), { left: 50, right: 150 }), 300 - 50 - TAB_FADE_PX, "outside on the left: its start comes to the end of the left fade");
  assert.equal(revealScrollLeft(row(20), { left: 90, right: 160 }), 0, "never below 0");
});

// ── one implementation ──
test("source: Settings and the module page draw their row with the same TabScroller; nothing wraps or hides the row any more", () => {
  const tabs = read("src/components/admin/Tabs.tsx"), page = read("src/components/admin/PageTabs.tsx"), scroller = read("src/components/admin/TabScroller.tsx");
  for (const [name, src] of [["Tabs", tabs], ["PageTabs", page]]) {
    assert.match(src, /import \{ TabScroller \} from "\.\/TabScroller"/, `${name} uses the shared row`);
    assert.match(src, /<TabScroller activeKey=\{active\}/, `${name} tells it the current tab`);
    assert.ok(!/flex-wrap/.test(src), `${name}: the tabs no longer wrap on several rows`);
    assert.ok(!/overflow-x-auto/.test(src), `${name}: the scrolling lives in TabScroller only`);
  }
  assert.match(scroller, /overflow-x-auto/);
  assert.match(scroller, /aria-hidden/, "the arrows are pointer-only");
  assert.match(scroller, /tabIndex=\{-1\}/, "and out of the tab order");
  assert.ok(!/localStorage|sessionStorage/.test(scroller));
  // Every tab keeps its size, whatever the width (so the row scrolls instead of squeezing or cutting a label).
  assert.match(tabs, /shrink-0 whitespace-nowrap/);
  assert.match(page, /shrink-0 items-center whitespace-nowrap/);
});

// ── real Chromium ──
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: real render not tried";

let bundle = null;
async function withBrowser(fn) {
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const { bundleForBrowser } = await import("../helpers/browser-bundle.mjs");
  const css = await coreCss();
  bundle ??= await bundleForBrowser({ Tabs: "src/components/admin/Tabs.tsx", PageTabs: "src/components/admin/PageTabs.tsx" }, { stubs: { "next/navigation": "tests/helpers/stubs/next-navigation.cjs" } });
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    await fn(async (width, scheme, setup = "") => {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, hasTouch: width < 600, isMobile: width < 600 });
      const page = await ctx.newPage();
      page.on("pageerror", (e) => { throw e; });
      // 390 px: 24 px of margin on each side of the content (342 px); 1280 px: the content next to the side menu is 896 px wide: the real figures of the two pages.
      const host = width < 600 ? 342 : 896;
      const html = `<!doctype html><html lang="en" data-admin-theme="auto"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body class="bg-bg text-fg"><div style="padding:24px"><div id="host" style="width:${host}px"></div></div></body></html>`;
      // A real address (not about:blank), so that `?tab=` and `#tab` can be set like on the site.
      await page.route("http://tabs.test/**", (route) => route.fulfill({ contentType: "text/html", body: html }));
      await page.goto("http://tabs.test/page");
      await page.evaluate(setup);
      await page.addScriptTag({ content: bundle });
      await page.addScriptTag({ content: HARNESS });
      return { page, ctx };
    });
  } finally { await browser.close(); }
}

// The page side: mounts the real component with the labels of the fixture; inventory + measures.
const HARNESS = `
const React = __require("react"), { createRoot } = __require("react-dom/client"), h = React.createElement;
window.mountSettings = (tabs, initial) => {
  const { Tabs } = __require("Tabs");
  const defs = tabs.map((t, i) => ({ id: "t" + i, label: t.text }));
  const first = tabs.findIndex((t) => t.selected === "true");
  createRoot(document.getElementById("host")).render(h(Tabs, { tabs: defs, initial: "t" + (first < 0 ? 0 : first) }, defs.map((d) => h("div", { key: d.id, "data-tab": d.id }, "Panel " + d.label))));
};
window.mountModulePage = (tabs, list, initialId) => {
  const { PageTabs, TabPanel } = __require("PageTabs");
  const defs = tabs.map((t) => ({ id: t.id.replace(/^tab-/, ""), label: t.text.replace(/^Module/, ""), group: t.group }));
  const first = tabs.find((t) => t.selected === "true");
  createRoot(document.getElementById("host")).render(h(PageTabs, { tabs: defs, initial: initialId || (first ? first.id.replace(/^tab-/, "") : defs[0].id), labels: { modified: "modified", error: "error", leave: "leave", list: list || "Sections" }, split: true, groupLabel: "Module" },
    defs.map((d) => h(TabPanel, { key: d.id, id: d.id }, "Panel " + d.label))));
};
window.inventory = () => ({
  tablists: [...document.querySelectorAll("[role=tablist]")].map((l) => l.getAttribute("aria-label")),
  tabs: [...document.querySelectorAll("[role=tab]")].map((t) => ({ text: t.textContent.replace(/\\s+/g, " ").trim(), selected: t.getAttribute("aria-selected"), controls: t.getAttribute("aria-controls"), id: t.id || null, group: t.getAttribute("data-group"), tabindex: t.getAttribute("tabindex") })),
});
window.measure = () => {
  const sc = document.querySelector("[data-tabs-scroller]") || document.querySelector("[role=tablist]"), r = sc.getBoundingClientRect();
  const tabs = [...document.querySelectorAll("[role=tab]")];
  const box = (e) => e.getBoundingClientRect();
  const cur = tabs.find((t) => t.getAttribute("aria-selected") === "true");
  const arrows = [...document.querySelectorAll("[data-tabs-arrow]")];
  const rgb = (c) => { const x = document.createElement("canvas").getContext("2d"); x.fillStyle = "#000"; x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const lum = (c) => { const [R, G, B] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * R + 0.7152 * G + 0.0722 * B; };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const bg = rgb(getComputedStyle(document.body).backgroundColor);
  return {
    overflow: sc.scrollWidth > sc.clientWidth + 1, scrollLeft: Math.round(sc.scrollLeft), maxScroll: sc.scrollWidth - sc.clientWidth,
    fadeLeft: sc.dataset.fadeLeft === "1", fadeRight: sc.dataset.fadeRight === "1", masked: !!sc.style.maskImage || !!sc.style.webkitMaskImage,
    arrows: arrows.map((a) => ({ side: a.dataset.tabsArrow, w: Math.round(box(a).width), h: Math.round(box(a).height), hidden: a.getAttribute("aria-hidden"), tabindex: a.getAttribute("tabindex"), contrast: Math.round(contrast(rgb(getComputedStyle(a).color), bg) * 10) / 10 })),
    rowTops: [...new Set(tabs.map((t) => Math.round(box(t).bottom)))], count: tabs.length,
    minTabH: Math.min(...tabs.map((t) => Math.round(box(t).height))),
    cut: tabs.filter((t) => t.scrollWidth > t.clientWidth + 1 || getComputedStyle(t).textOverflow === "ellipsis" || getComputedStyle(t).whiteSpace !== "nowrap").map((t) => t.textContent),
    pageScroll: document.documentElement.scrollWidth > innerWidth, rowW: Math.round(r.width),
    current: cur ? { text: cur.textContent, left: box(cur).left - r.left, right: r.right - box(cur).right, inRow: box(cur).left >= r.left - 0.5 && box(cur).right <= r.right + 0.5 } : null,
      };
};
`;

const SETTINGS = [["owner", BEFORE.owner.settings], ["administration", BEFORE.administration.settings], ["owner, advanced mode", BEFORE["owner-advanced"].settings]];
const WIDTHS = [[390, "light"], [390, "dark"], [1280, "light"], [1280, "dark"]];

test("inventory: the tabs of Settings and of a module page are exactly those of the site before the change (labels, order, current tab, links to panels, accessible names)", { skip: skipBrowser, timeout: 180000 }, async () => {
  await withBrowser(async (open) => {
    for (const [who, page] of SETTINGS) {
      const { page: p, ctx } = await open(390, "light");
      await p.evaluate((tabs) => window.mountSettings(tabs), page.tabs);
      await p.waitForSelector("[role=tab]");
      const inv = await p.evaluate(() => window.inventory());
      // Settings tabs carry no id or link to a panel: the inventory is text + order + which one is current.
      assert.deepEqual(inv.tabs.map((t) => [t.text, t.selected]), page.tabs.map((t) => [t.text, t.selected]), `Settings, ${who}`);
      assert.deepEqual(inv.tablists.length, page.tablists.length, `Settings, ${who}: one tab list`);
      await ctx.close();
    }
    for (const who of ["owner", "administration"]) {
      const fiche = BEFORE[who].fiche;
      const { page: p, ctx } = await open(1280, "light");
      await p.evaluate(([tabs, list]) => window.mountModulePage(tabs, list), [fiche.tabs, fiche.tablists[0]]);
      await p.waitForSelector("[role=tab]");
      const inv = await p.evaluate(() => window.inventory());
      assert.deepEqual(inv.tabs, fiche.tabs, `module page, ${who}: same labels (module tabs read "Module" first), order, current tab, panels, ids, group, tab stops`);
      assert.deepEqual(inv.tablists, fiche.tablists, `module page, ${who}: same accessible name for the list`);
      await ctx.close();
    }
  });
});

for (const [who, page] of SETTINGS.slice(0, 1).concat(SETTINGS.slice(2))) {
  test(`Settings (${who}, ${page.tabs.length} tabs): one row, scrolls inside itself, fade + arrow only where tabs are hidden, labels whole, 44 px targets, the page never scrolls sideways (390 and 1280 px, light and dark)`, { skip: skipBrowser, timeout: 180000 }, async () => {
    await withBrowser(async (open) => {
      for (const [width, scheme] of WIDTHS) {
        const { page: p, ctx } = await open(width, scheme);
        const at = `${who} ${width} ${scheme}`;
        await p.evaluate((tabs) => window.mountSettings(tabs), page.tabs);
        await p.waitForSelector("[role=tab]");
        await p.waitForTimeout(150);
        const m = await p.evaluate(() => window.measure());
        assert.equal(m.rowTops.length, 1, `${at}: one single row (${m.rowTops})`);
        assert.equal(m.pageScroll, false, `${at}: the page does not scroll sideways`);
        assert.deepEqual(m.cut, [], `${at}: no label cut or wrapped`);
        assert.ok(m.minTabH >= 44, `${at}: tabs are at least 44 px high (${m.minTabH})`);
        assert.equal(m.fadeRight, m.overflow, `${at}: the right fade is there exactly when tabs are hidden (overflow ${m.overflow})`);
        assert.equal(m.fadeLeft, false, `${at}: nothing hidden on the left at the start`);
        assert.equal(m.masked, m.overflow, `${at}: the mask is drawn exactly when there is a fade`);
        assert.deepEqual(m.arrows.map((a) => a.side), m.overflow ? ["right"] : [], `${at}: the arrow is on the side of the hidden tabs, none when everything fits`);
        for (const a of m.arrows) {
          assert.ok(a.w >= 44 && a.h >= 44, `${at}: arrow of at least 44 px (${a.w}x${a.h})`);
          assert.ok(a.hidden === "true" && a.tabindex === "-1", `${at}: the arrow is pointer-only`);
          assert.ok(a.contrast >= 3, `${at}: the arrow has a contrast of at least 3:1 against the page (${a.contrast})`);
        }
        if (width === 390) assert.equal(m.overflow, true, `${at}: 390 px cannot hold the tabs`);
        assert.equal(m.current.inRow, true, `${at}: the first tab is visible`);

        // The fade never hides a readable label: with and without the mask, the pixels of the current (first) tab are the same; the tab cut by the edge is the one that changes.
        const rects = await p.evaluate(() => { const sc = document.querySelector("[data-tabs-scroller]").getBoundingClientRect(), tabs = [...document.querySelectorAll("[role=tab]")].map((t) => t.getBoundingClientRect()); const first = tabs[0]; return { first: { x: first.left, y: first.top, width: first.width, height: first.height }, edge: { x: sc.right - 60, y: sc.top, width: 60, height: sc.height }, cutOne: tabs.some((t) => t.left < sc.right - 28 && t.right > sc.right) }; });
        const shot = async (clip) => p.screenshot({ clip });
        const withMask = { first: await shot(rects.first), edge: await shot(rects.edge) };
        await p.evaluate(() => { const sc = document.querySelector("[data-tabs-scroller]"); sc.style.maskImage = "none"; sc.style.webkitMaskImage = "none"; });
        const without = { first: await shot(rects.first), edge: await shot(rects.edge) };
        assert.ok(withMask.first.equals(without.first), `${at}: the fade does not touch the current tab`);
        if (m.overflow && rects.cutOne) assert.ok(!withMask.edge.equals(without.edge), `${at}: the fade is what softens the tab cut by the edge`);

        // The pointer path: the arrow scrolls; at the end of the run the right fade and arrow are gone and the left ones appear.
        if (m.overflow) {
          for (let i = 0; i < 12 && (await p.evaluate(() => window.measure().fadeRight)); i++) { await p.locator("[data-tabs-arrow=right]").click(); await p.waitForTimeout(450); }
          const end = await p.evaluate(() => window.measure());
          assert.equal(end.fadeRight, false, `${at}: end of the run: no right fade`);
          assert.equal(end.arrows.some((a) => a.side === "right"), false, `${at}: end of the run: no right arrow`);
          assert.equal(end.fadeLeft, true, `${at}: end of the run: the left fade is there`);
          assert.deepEqual(end.arrows.map((a) => a.side), ["left"], `${at}: end of the run: the left arrow`);
          assert.equal(end.pageScroll, false, `${at}: the page did not scroll sideways`);
          // The last tab is whole and can be clicked with the pointer; it becomes the current tab and stays whole.
          const last = p.locator("[role=tab]").last();
          await last.click();
          await p.waitForTimeout(150);
          const after = await p.evaluate(() => window.measure());
          assert.equal(after.current.text, page.tabs.at(-1).text, `${at}: the last tab is now the current one`);
          assert.equal(after.current.inRow, true, `${at}: and it is in view`);
          assert.ok(after.current.right >= (after.fadeRight ? FADE : 0) - 0.5, `${at}: and outside the fade (${after.current.right})`);
          await p.locator("[data-tabs-arrow=left]").click(); await p.waitForTimeout(450);
          assert.ok((await p.evaluate(() => window.measure().scrollLeft)) < end.scrollLeft, `${at}: the left arrow scrolls back`);
        }
        await ctx.close();
      }
    });
  });
}

test("Settings: a link to a tab that is far on the row (#<tab>) opens with that tab in view; the keyboard focus brings a hidden tab out of the fade", { skip: skipBrowser, timeout: 180000 }, async () => {
  const tabs = BEFORE["owner-advanced"].settings.tabs;
  await withBrowser(async (open) => {
    for (const [width, scheme] of [[390, "light"], [390, "dark"], [1280, "light"], [1280, "dark"]]) {
      for (const target of [tabs.length - 2, tabs.length - 1]) {
        const { page: p, ctx } = await open(width, scheme, `location.hash = "#t${target}"`);
        await p.evaluate((t) => window.mountSettings(t), tabs);
        await p.waitForSelector("[role=tab]");
        await p.waitForTimeout(200);
        const m = await p.evaluate(() => window.measure());
        const at = `${width} ${scheme} #t${target}`;
        assert.equal(m.current.text, tabs[target].text, `${at}: the tab of the address is the current one`);
        assert.equal(m.current.inRow, true, `${at}: and it is in view in the row`);
        assert.ok(m.current.right >= (m.fadeRight ? FADE : 0) - 0.5 && m.current.left >= (m.fadeLeft ? FADE : 0) - 0.5, `${at}: and out of the fade zones (${Math.round(m.current.left)} / ${Math.round(m.current.right)})`);
        assert.equal(m.pageScroll, false, `${at}: the page did not scroll sideways`);
        await ctx.close();
      }
      // Keyboard: Tab to a tab that is hidden at the end, the browser focuses it; the row brings it out of the fade.
      const { page: p, ctx } = await open(width, scheme);
      await p.evaluate((t) => window.mountSettings(t), tabs);
      await p.waitForSelector("[role=tab]");
      await p.locator("[role=tab]").nth(tabs.length - 1).focus();
      await p.waitForTimeout(150);
      const f = await p.evaluate(() => { const m = window.measure(); const a = document.activeElement; const sc = document.querySelector("[data-tabs-scroller]").getBoundingClientRect(); const b = a.getBoundingClientRect(); return { text: a.textContent, left: b.left - sc.left, right: sc.right - b.right, fadeRight: m.fadeRight, fadeLeft: m.fadeLeft, focusVisible: getComputedStyle(a).outlineStyle }; });
      assert.equal(f.text, tabs.at(-1).text);
      assert.ok(f.right >= (f.fadeRight ? FADE : 0) - 0.5 && f.left >= (f.fadeLeft ? FADE : 0) - 0.5, `${width} ${scheme}: the focused tab is out of the fade (${Math.round(f.left)} / ${Math.round(f.right)})`);
      await p.keyboard.press("Enter");
      assert.equal(await p.evaluate(() => document.querySelector("[role=tab][aria-selected=true]").textContent), tabs.at(-1).text, `${width} ${scheme}: Enter chooses it`);
      await ctx.close();
    }
  });
  assert.match(read("src/components/admin/Tabs.tsx"), /focus-visible:outline-2/, "the focus ring is visible on every tab");
});

test("module page (7 tabs): one row, fade + arrow only where tabs are hidden, the current tab is always in view, arrow keys still move between tabs (390 and 1280 px, light and dark)", { skip: skipBrowser, timeout: 180000 }, async () => {
  const fiche = BEFORE.owner.fiche;
  await withBrowser(async (open) => {
    for (const [width, scheme] of WIDTHS) {
      const at = `${width} ${scheme}`;
      let { page: p, ctx } = await open(width, scheme);
      await p.evaluate((t) => window.mountModulePage(t, "Sections of Shop"), fiche.tabs);
      await p.waitForSelector("[role=tab]");
      await p.waitForTimeout(150);
      const m = await p.evaluate(() => window.measure());
      assert.ok(m.rowTops.length === 1 || (m.rowTops.length === 2 && Math.abs(m.rowTops[0] - m.rowTops[1]) <= 2), `${at}: one single row (${m.rowTops})`);
      assert.equal(m.pageScroll, false, `${at}: the page does not scroll sideways`);
      assert.deepEqual(m.cut, [], `${at}: no label cut or wrapped`);
      assert.ok(m.minTabH >= 44, `${at}: tabs are at least 44 px high (${m.minTabH})`);
      assert.equal(m.fadeRight, m.overflow, `${at}: the fade is there exactly when tabs are hidden (overflow ${m.overflow})`);
      assert.equal(m.fadeLeft, false);
      assert.equal(m.masked, m.overflow, `${at}: the mask is drawn exactly when there is a fade`);
      assert.deepEqual(m.arrows.map((a) => a.side), m.overflow ? ["right"] : [], `${at}: arrow only when tabs are hidden`);
      for (const a of m.arrows) assert.ok(a.w >= 44 && a.h >= 44 && a.contrast >= 3, `${at}: arrow ${a.w}x${a.h}, contrast ${a.contrast}`);
      if (width === 1280) assert.equal(m.overflow, false, "1280 px: the 7 tabs fit, no fade, no arrow");
      if (width === 390) assert.equal(m.overflow, true, "390 px: the row scrolls");

      // Keyboard (unchanged behaviour): ArrowRight moves the current tab and its focus along the whole row, End goes to the last one; the current tab is always in view.
      await p.locator("[role=tab][aria-selected=true]").focus();
      for (let i = 1; i < fiche.tabs.length; i++) {
        await p.keyboard.press("ArrowRight");
        await p.waitForTimeout(40);
        const s = await p.evaluate(() => { const m = window.measure(); return { cur: m.current, fr: m.fadeRight, fl: m.fadeLeft, focus: document.activeElement?.textContent }; });
        assert.equal(s.cur.text, s.focus, `${at}: ArrowRight ${i}: focus follows the current tab`);
        assert.equal(s.cur.inRow, true, `${at}: ArrowRight ${i}: "${s.cur.text}" is in view`);
        assert.ok(s.cur.right >= (s.fr ? FADE : 0) - 0.5 && s.cur.left >= (s.fl ? FADE : 0) - 0.5, `${at}: ArrowRight ${i}: "${s.cur.text}" is out of the fade zones (${Math.round(s.cur.left)} / ${Math.round(s.cur.right)})`);
      }
      assert.equal((await p.evaluate(() => window.measure().current.text)).replace(/^Module/, ""), fiche.tabs.at(-1).text.replace(/^Module/, ""), `${at}: the last tab is reached`);
      await p.keyboard.press("Home");
      await p.waitForTimeout(80);
      assert.equal((await p.evaluate(() => window.measure().current.text)), fiche.tabs[0].text, `${at}: Home goes back to the first tab`);
      assert.equal((await p.evaluate(() => window.measure().scrollLeft)), 0, `${at}: and the row is back at the start`);
      await ctx.close();

      // Opening with a tab far on the row (?tab=...): in view at load.
      ({ page: p, ctx } = await open(width, scheme, `history.replaceState(null, "", "?tab=history")`));
      await p.evaluate((t) => window.mountModulePage(t, "Sections of Shop"), fiche.tabs);
      await p.waitForSelector("[role=tab]");
      await p.waitForTimeout(200);
      const far = await p.evaluate(() => window.measure());
      assert.equal(far.current.text, "ModuleHistorique", `${at}: ?tab=history opens the last tab`);
      assert.equal(far.current.inRow, true, `${at}: and it is in view`);
      assert.equal(far.pageScroll, false);
      await ctx.close();
    }
  });
});
