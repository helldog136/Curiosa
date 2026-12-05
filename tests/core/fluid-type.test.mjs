// T-052: fluid page titles (2 -> 3.25 rem), reading measure (68 ch), balanced headings, scroll-padding, footer targets of 44 px.
// Static checks on the source, then a real Chromium render of the bench pages under the basic skin and the fixture skins (no overflow at 390 px).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeTempDir } from "../helpers/tmp.mjs";
import { copySkin, FIXTURES } from "../helpers/skins.mjs";

const read = (p) => fs.readFileSync(path.join(import.meta.dirname, "../..", p), "utf8");
const css = read("src/app/globals.css");

test("globals.css: the page-title utility is a clamp() from 2rem to 3.25rem, headings balance, prose is capped at 68ch", () => {
  assert.match(css, /@utility text-page-title \{[^}]*clamp\(max\(2rem, var\(--text-3xl\)\), [^,]+, max\(3\.25rem, var\(--text-3xl\)\)\)/);
  assert.match(css, /\[data-skin-region="main"\] :where\(\[data-skin-part="heading"\]\) \{ text-wrap: balance; \}/);
  assert.match(css, /\[data-skin-region="main"\] :where\(\[data-skin-part="prose"\]\) :where\(p, li, blockquote, dd\) \{ max-width: 68ch; \}/);
  assert.match(css, /scroll-padding-top: 4rem/);
});

test("the four public page titles use the fluid utility; no public page title keeps the fixed text-3xl", () => {
  for (const f of ["src/components/site/SearchView.tsx", "src/app/(site)/[...path]/page.tsx", "src/app/(site)/privacy/page.tsx"]) {
    const h1s = [...read(f).matchAll(/<h1 [^>]*className="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(h1s.length > 0, f);
    for (const c of h1s) assert.match(c, /text-page-title/, `${f}: ${c}`);
  }
});

// ── real Chromium ──
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: real render not tried";

test("real browser: fluid titles, measure, footer targets >= 44 px and no horizontal overflow at 390 px, under basic and the fixture skins", { skip: skipBrowser, timeout: 240000 }, async () => {
  const { staticCheck } = await import("../../testsupport/skins/static.mjs");
  const { prepareSite, startDemoServer } = await import("../../testsupport/skins/bench/site.mjs");
  const tmp = makeTempDir("curiosa-fluid-");
  const skins = [["basic", null]];
  for (const name of fs.readdirSync(FIXTURES).filter((n) => n !== "hostile-sheet" && n !== "customizable")) {
    const dir = path.join(tmp, name);
    copySkin(name, dir);
    skins.push([name, await staticCheck(dir, { coreVersion: "0.4.0" })]);
  }
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const [name, check] of skins) {
      const site = await prepareSite(check);
      const server = await startDemoServer(site);
      try {
        const modes = name === "basic" ? ["light", "dark"] : ["light"];
        for (const colorScheme of modes) for (const width of [390, 1280]) {
          const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme, reducedMotion: "reduce", locale: "fr-FR" });
          for (const pagePath of ["/privacy", "/blog/article-1", "/"]) {
            const page = await ctx.newPage();
            await page.goto(`${server.url}${pagePath}`, { waitUntil: "load" });
            const m = await page.evaluate(() => {
              const h1 = document.querySelector('main h1[data-skin-part="heading"]');
              const p = document.querySelector('[data-skin-part="prose"] p');
              const links = [...document.querySelectorAll('footer [data-skin-part="footer-link"]')].map((a) => { const r = a.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
              return { h1: h1 ? parseFloat(getComputedStyle(h1).fontSize) : null, wrap: h1 ? getComputedStyle(h1).textWrap : null, pw: p ? p.getBoundingClientRect().width / parseFloat(getComputedStyle(p).fontSize) : null,
                over: document.documentElement.scrollWidth - document.documentElement.clientWidth, links };
            });
            const where = `${name} ${colorScheme} ${width}px ${pagePath}`;
            assert.ok(m.over <= 0, `${where}: horizontal overflow of ${m.over}px`);
            for (const [w, h] of m.links) assert.ok(w >= 44 && h >= 44, `${where}: footer target ${w}x${h}`);
            if (name === "basic" && m.h1 && pagePath === "/privacy") {
              assert.ok(m.h1 >= 32 && m.h1 <= 52, `${where}: title ${m.h1}px`);
              if (width === 390) assert.equal(m.h1, 32, where);
              if (width === 1280) assert.equal(m.h1, 52, where);
              assert.match(m.wrap, /balance/);
              assert.ok(m.pw <= 80, `${where}: measure ${m.pw}`);
            }
          }
          await ctx.close();
        }
      } finally { await server.close(); }
    }
  } finally { await browser.close(); }
});
