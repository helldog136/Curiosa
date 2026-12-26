// Sample scene of the overlays (audit I16): ONE dominant block (the "New follower" alert: top left, the only block with an accent fill, title 1.25 em, at least 1.6 times the
// area of the next block), the counter second, the list and the featured card third, the banner one quiet line at the bottom. Nothing is removed: the five blocks, their texts
// and the parts the skins hook onto are the ones of before (inventory below). Measured in real Chromium at 640 x 360 with the common style and with a skin sheet
// (skipped with the reason written when there is no Chromium).
import test from "node:test";
import assert from "node:assert/strict";

const { renderSample } = await import("@/core/overlays/sample");
const { compileSkin } = await import("@/core/overlays/skinSheet");
const { sanitizeOverlayCss } = await import("@/core/overlays/skinCss");
const { makeTranslator } = await import("@/core/i18n/dictionary");

/** The markup of the scene without its classes: tag, `data-*` attributes, own text. Written from the scene as it was BEFORE this change (English and French). */
const INVENTORY = {
  en: [["div", "data-s=alert data-ov-part=panel", ""], ["div", "", ""], ["span", "data-ov-part=avatar", ""], ["div", "", ""], ["p", "data-ov-part=title", "New follower"], ["p", "data-ov-part=subtitle", "Thanks for joining"], ["div", "data-ov-part=track", ""], ["div", "data-ov-part=bar-fill", ""], ["span", "data-ov-part=badge", "Level 3"],
    ["div", "data-ov-part=card", ""], ["p", "data-ov-part=label", "Viewers"], ["p", "data-s=value data-ov-part=value", "1 284"],
    ["div", "data-ov-part=panel", ""], ["p", "data-ov-part=title", "Top supporters"], ["ul", "data-ov-part=list", ""], ["li", "", ""], ["span", "data-ov-part=name", "Lune Douce"], ["span", "data-ov-part=value", "42"], ["li", "", ""], ["span", "data-ov-part=name", "Etoile Nord"], ["span", "data-ov-part=value", "31"], ["li", "", ""], ["span", "data-ov-part=name", "Camille"], ["span", "data-ov-part=value", "17"], ["li", "data-s=row4 hidden", ""], ["span", "data-ov-part=name", "New supporter"], ["span", "data-ov-part=value", "9"],
    ["div", "data-s=feat data-ov-part=card", ""], ["div", "", ""], ["span", "data-ov-part=avatar", ""], ["div", "", ""], ["p", "data-s=fname data-ov-part=name", "Partner Camille"], ["p", "data-ov-part=label", "Featured channel"], ["span", "data-ov-part=badge", "Live"],
    ["div", "data-s=banner data-ov-part=bubble", ""], ["p", "data-ov-part=title", "Announcement"], ["p", "data-s=btext data-ov-part=body", "What a great stream today."]],
  fr: [["div", "data-s=alert data-ov-part=panel", ""], ["div", "", ""], ["span", "data-ov-part=avatar", ""], ["div", "", ""], ["p", "data-ov-part=title", "Nouvel abonné"], ["p", "data-ov-part=subtitle", "Merci d&#39;être là"], ["div", "data-ov-part=track", ""], ["div", "data-ov-part=bar-fill", ""], ["span", "data-ov-part=badge", "Niveau 3"],
    ["div", "data-ov-part=card", ""], ["p", "data-ov-part=label", "Public"], ["p", "data-s=value data-ov-part=value", "1 284"],
    ["div", "data-ov-part=panel", ""], ["p", "data-ov-part=title", "Meilleur soutien"], ["ul", "data-ov-part=list", ""], ["li", "", ""], ["span", "data-ov-part=name", "Lune Douce"], ["span", "data-ov-part=value", "42"], ["li", "", ""], ["span", "data-ov-part=name", "Étoile Nord"], ["span", "data-ov-part=value", "31"], ["li", "", ""], ["span", "data-ov-part=name", "Camille"], ["span", "data-ov-part=value", "17"], ["li", "data-s=row4 hidden", ""], ["span", "data-ov-part=name", "Nouveau soutien"], ["span", "data-ov-part=value", "9"],
    ["div", "data-s=feat data-ov-part=card", ""], ["div", "", ""], ["span", "data-ov-part=avatar", ""], ["div", "", ""], ["p", "data-s=fname data-ov-part=name", "Partenaire Camille"], ["p", "data-ov-part=label", "Chaîne à l&#39;honneur"], ["span", "data-ov-part=badge", "En direct"],
    ["div", "data-s=banner data-ov-part=bubble", ""], ["p", "data-ov-part=title", "Annonce"], ["p", "data-s=btext data-ov-part=body", "Quel beau direct aujourd&#39;hui."]],
};
const inventoryOf = (html) => {
  const body = html.slice(html.indexOf("<body>") + 6, html.indexOf('<script type="application/json"'));
  return [...body.matchAll(/<(div|p|span|ul|li)((?:\s+[a-z-]+(?:="[^"]*")?)*)>([^<]*)/g)].map((m) => {
    const attrs = [...m[2].matchAll(/\s+(data-[a-z-]+)(?:="([^"]*)")?|\s+(hidden)/g)].map((a) => a[3] ?? `${a[1]}=${a[2] ?? ""}`);
    return [m[1], attrs.join(" "), m[3]];
  });
};

/** A skin the way the gallery ships them: tokens (with an accent) and flat rules on the parts. */
const SKIN = (() => {
  const tokens = { "--ov-fg": "#ffffff", "--ov-surface": "rgba(10,10,20,0.85)", "--ov-border": "#8899aa", "--ov-accent": "#3b82e8", "--ov-accent-fg": "#ffffff", "--ov-radius": "8px", "--ov-border-width": "1px", "--ov-muted": "#c8d0da" };
  const css = sanitizeOverlayCss(`[data-ov-part="panel"],[data-ov-part="card"],[data-ov-part="bubble"]{box-shadow:0 2px 10px rgba(0,0,0,.4)}[data-ov-part="badge"]{letter-spacing:.04em}`, "fx");
  assert.equal(css.ok, true, JSON.stringify(css.issues));
  return compileSkin({ id: "fx", version: "1.0.0", tokens, css: css.css });
})();

test("inventory: the five blocks keep their texts and the parts the skins hook onto, in English and French", () => {
  for (const lang of ["en", "fr"]) {
    const html = renderSample(null, makeTranslator(lang), lang, "n");
    assert.deepEqual(inventoryOf(html), INVENTORY[lang], `${lang}: same elements, attributes and texts as before`);
    assert.equal(html, renderSample(null, makeTranslator(lang), lang, "n"), "pure");
  }
  const skinned = renderSample(SKIN, makeTranslator("en"), "en", "n");
  assert.deepEqual(inventoryOf(skinned), INVENTORY.en, "a skin changes the sheet, not the markup");
  assert.match(skinned, /data-ov-skin="fx"/);
});

test("sheet: nothing is dimmed with opacity, the accent rule of the scene comes after the skin sheet", () => {
  const html = renderSample(SKIN, makeTranslator("en"), "en", "n");
  const sheet = html.slice(html.indexOf("<style"), html.indexOf("</style>"));
  for (const m of sheet.matchAll(/(?<![-\w])opacity:\s*([\d.]+)/g)) assert.ok(Number(m[1]) >= 0.6, `opacity ${m[1]} is not below .6`);
  assert.ok(sheet.indexOf(".s.f .bd") > sheet.indexOf('html[data-ov-skin="fx"]'), "the accent rule of the scene is written after the skin's sheet");
});

/* ───────────── real Chromium ───────────── */
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: the real render is not tried";

const CASES = [
  { name: "common style", payload: null, lang: "en", accent: "rgb(232, 162, 59)" },
  { name: "common style, French", payload: null, lang: "fr", accent: "rgb(232, 162, 59)" },
  { name: "a skin with an accent", payload: SKIN, lang: "en", accent: "rgb(59, 130, 232)" },
  { name: "a skin with an accent, French", payload: SKIN, lang: "fr", accent: "rgb(59, 130, 232)" },
];

/** Everything the checks need, measured in the page: the five blocks in document order (alert, counter, list, featured card, banner). */
const measure = (accent, showRow4) => {
  const blocks = [...document.querySelectorAll("body > .s")];
  if (showRow4) document.querySelector('[data-s="row4"]').hidden = false;
  const rect = (e) => { const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, w: b.width, h: b.height, area: b.width * b.height }; };
  const fontPx = (e) => parseFloat(getComputedStyle(e).fontSize);
  const accentFill = (block) => [block, ...block.querySelectorAll("*")].some((e) => { const bg = getComputedStyle(e).backgroundColor; return bg === accent; });
  const titleOf = (block, part) => block.querySelector(`[data-ov-part="${part}"]`);
  const [alert, counter, list, feat, banner] = blocks;
  const ps = [...banner.querySelectorAll("p")];
  return {
    count: blocks.length, parts: blocks.map((b) => b.getAttribute("data-ov-part")),
    rects: blocks.map(rect), fills: blocks.map(accentFill),
    alertTitle: fontPx(titleOf(alert, "title")), listTitle: fontPx(titleOf(list, "title")), featName: fontPx(titleOf(feat, "name")), counterValue: fontPx(titleOf(counter, "value")), bannerFont: fontPx(banner),
    lowOpacity: [...document.querySelectorAll("body *")].filter((e) => parseFloat(getComputedStyle(e).opacity) < 0.6).map((e) => e.outerHTML.slice(0, 80)),
    bannerOneLine: ps.length === 2 && Math.abs(ps[0].getBoundingClientRect().top - ps[1].getBoundingClientRect().top) < 4 && ps.every((p) => p.getBoundingClientRect().height < fontPx(banner) * 1.6),
    bannerClipped: banner.scrollWidth > banner.clientWidth + 1 || ps.some((p) => p.scrollWidth > p.clientWidth + 1),
    badge: (() => { const b = feat.querySelector('[data-ov-part="badge"]'); const r = b.getBoundingClientRect(); return { font: fontPx(b), h: r.height, w: r.width }; })(),
    featLines: feat.querySelectorAll('[data-ov-part="name"],[data-ov-part="label"]').length,
    featOneLineEach: [...feat.querySelectorAll('[data-ov-part="name"],[data-ov-part="label"]')].every((p) => p.getBoundingClientRect().height < fontPx(p) * 1.8 && p.scrollWidth <= p.clientWidth + 1),
    overflowing: blocks.filter((b) => b.scrollHeight > b.clientHeight + 1).length,
    text: document.body.innerText,
  };
};

test("real browser (640 x 360): one dominant block, the counter second, list and card third, the banner quiet; all five blocks and their texts present", { skip: skipBrowser, timeout: 120000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const c of CASES) for (const row4 of [false, true]) {
      const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, reducedMotion: "reduce" });
      const page = await ctx.newPage();
      await page.setContent(renderSample(c.payload, makeTranslator(c.lang), c.lang, "n"));
      const r = await page.evaluate(`(${measure.toString()})(${JSON.stringify(c.accent)}, ${row4})`);
      const tag = `${c.name}${row4 ? " (fourth row shown)" : ""}`;
      await ctx.close();
      assert.equal(r.count, 5, `${tag}: five blocks`);
      assert.deepEqual(r.parts, ["panel", "card", "panel", "card", "bubble"], `${tag}: alert, counter, list, featured card, banner`);
      const [alert, counter, list, feat, banner] = r.rects;
      // 1. one dominant block: the alert, at least 1.6 times the area of the next block
      const next = Math.max(counter.area, list.area, feat.area, banner.area);
      assert.ok(alert.area / next >= 1.6, `${tag}: alert area ${Math.round(alert.area)} / next ${Math.round(next)} = ${(alert.area / next).toFixed(2)} >= 1.6`);
      assert.ok(alert.area > counter.area && alert.area > list.area && alert.area > feat.area && alert.area > banner.area, `${tag}: the alert is the largest block`);
      // 2. one accent fill: the alert only
      assert.deepEqual(r.fills, [true, false, false, false, false], `${tag}: only the alert carries an accent fill`);
      // 3. titles: 1.25 em for the alert, 1 em for the third level; counter value 2 em; banner 0.9 em
      assert.ok(r.alertTitle / r.listTitle >= 1.25 && r.alertTitle / r.featName >= 1.25, `${tag}: title ratio ${(r.alertTitle / r.listTitle).toFixed(2)} / ${(r.alertTitle / r.featName).toFixed(2)} >= 1.25`);
      assert.equal(r.listTitle, 13); assert.equal(r.featName, 13); assert.equal(r.counterValue, 26);
      assert.ok(Math.abs(r.bannerFont - 11.7) < 0.1, `${tag}: banner text is 0.9 em (${r.bannerFont})`);
      assert.ok(r.counterValue > r.listTitle && r.counterValue > r.featName, `${tag}: the counter value is larger than the third level`);
      // 4. positions: alert top left, counter top right, banner at the bottom below everything
      assert.ok(alert.left <= Math.min(counter.left, list.left, feat.left) + 1 && alert.top <= Math.min(counter.top, list.top, feat.top) + 1, `${tag}: the alert starts the reading order (top left)`);
      assert.ok(counter.right >= 600 && counter.top <= 20, `${tag}: the counter is in the top right corner`);
      assert.ok(banner.top >= Math.max(alert.bottom, counter.bottom, list.bottom, feat.bottom), `${tag}: the banner is below every other block`);
      assert.ok(banner.bottom <= 360 - 10, `${tag}: the banner keeps a safe margin`);
      // 5. the banner: one line, quiet, at most half the height of the smallest block
      assert.equal(r.bannerOneLine, true, `${tag}: the banner is one line`);
      assert.equal(r.bannerClipped, false, `${tag}: the banner text is not cut`);
      assert.ok(banner.h <= Math.min(alert.h, counter.h, list.h, feat.h) / 2, `${tag}: banner height ${banner.h.toFixed(1)} <= half of the smallest block (${Math.min(alert.h, counter.h, list.h, feat.h).toFixed(1)})`);
      // 6. third level: one subtitle line, a small "Live" pill; nothing dimmed below .6
      assert.equal(r.featLines, 2, `${tag}: the featured card is a name and one line`);
      assert.equal(r.featOneLineEach, true, `${tag}: the name and the subtitle each stay on one line, whole`);
      assert.ok(r.badge.font <= 13 * 0.8 && r.badge.h <= 20, `${tag}: the "Live" pill stays small (${r.badge.font}px, ${r.badge.h.toFixed(1)} px high)`);
      assert.deepEqual(r.lowOpacity, [], `${tag}: no element dimmed below .6`);
      // 7. nothing leaves the scene, nothing overlaps, nothing is cut
      const all = r.rects;
      for (const [i, b] of all.entries()) {
        assert.ok(b.left >= 0 && b.top >= 0 && b.right <= 640 && b.bottom <= 360, `${tag}: block ${i} is inside the scene`);
        for (const [j, o] of all.entries()) if (j > i) assert.ok(b.right <= o.left + 0.5 || o.right <= b.left + 0.5 || b.bottom <= o.top + 0.5 || o.bottom <= b.top + 0.5, `${tag}: blocks ${i} and ${j} do not overlap`);
      }
      assert.equal(r.overflowing, 0, `${tag}: no block cuts its content`);
      // 8. every text of the inventory is on screen (the hidden fourth row only when shown)
      for (const [, , txt] of INVENTORY[c.lang]) { if (!txt || /^\d+$/.test(txt) || txt === "1 284") continue; const plain = txt.replace(/&#39;/g, "'"); if (plain === "New supporter" || plain === "Nouveau soutien") { if (row4) assert.ok(r.text.includes(plain), `${tag}: ${plain}`); continue; } assert.ok(r.text.includes(plain), `${tag}: "${plain}" is shown`); }
      assert.ok(r.text.includes("1 284"), `${tag}: the counter value`);
    }
  } finally { await browser.close(); }
});
