// T-072: 44 x 44 px hit areas drawn by an invisible `::after` (`tap-area`, `tap-cell` in globals.css), so nothing moves on screen.
// The row "⋯" menu keeps its 40 x 40 px look and is reachable over 44 x 44 px at every width, with or without the table's `touch` key;
// a link in a table cell is reachable over the width of its cell and at least 44 px of height, even in a truncated column.
// The real-browser part measures the reachable area with `document.elementFromPoint` (a pseudo-element has no box of its own to read).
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
const html = (el) => new Promise((resolve, reject) => {
  let out = "";
  const sink = new Writable({ write(c, _e, cb) { out += c.toString(); cb(); } });
  const stream = renderToPipeableStream(el, { onAllReady() { stream.pipe(sink); sink.on("finish", () => resolve(out)); }, onError: reject, onShellError: reject });
});
const { Blocks } = await import("@/components/site/Blocks");
const kit = await import("@/components/site/adminKit");

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

const block = (touch) => ({
  type: "table", ...(touch ? { touch: true } : {}), searchable: true, truncate: [1],
  columns: ["Name", "Description", "Stock"], rowIds: ["a", "b"],
  rows: [
    [{ text: "etoile_nord", href: "?open=a" }, "Short", { text: "3", href: "?stock=a" }],
    [{ text: "lune_douce", href: "?open=b" }, { text: "A long description that the column cuts with an ellipsis on a desktop screen", href: "?describe=b" }, { text: "Sold out", badge: "warn", href: "?stock=b" }],
  ],
  rowActions: [{ label: "Edit", href: "?edit={id}" }, { label: "Remove", action: "remove", danger: true, confirm: "Remove?" }],
});
const render = (b) => html(React.createElement(Blocks, { blocks: [b], locale: "en", adminInstanceId: "inst-1", kit }));

test("static: the two utilities draw a centred ::after of at least 44 px, and the table uses them", () => {
  const css = read("src/app/globals.css");
  for (const name of ["tap-area", "tap-cell"]) {
    const rule = css.match(new RegExp(`@utility ${name} \\{[\\s\\S]*?\\n\\}`))?.[0] ?? "";
    assert.match(rule, /&::after \{ content: ""; position: absolute;/, `${name}: an absolute ::after`);
  }
  assert.match(css, /@utility tap-area \{[^}]*\n  &::after \{[^}]*height: max\(100%, var\(--sk-target, 2\.75rem\), 2\.75rem\)/, "tap-area: never below 44 px");
  assert.match(css, /@utility tap-cell \{\n  &::after \{[^}]*top: var\(--tap-top, min\(0px, calc\(\(100% - max\(var\(--sk-target, 2\.75rem\), 2\.75rem\)\) \/ 2\)\)\); bottom: var\(--tap-bottom, /, "tap-cell: spills to 44 px unless a side is closed");
  assert.match(read("src/components/admin/RowMenu.tsx"), /<summary[^>]*className="tap-area flex h-10 w-10 /, "the row menu keeps its 40 px look and gets the hit area");
  assert.match(read("src/app/admin/(panel)/users/roles/RolesPanel.tsx"), /className="tap-area whitespace-nowrap [^"]*" data-testid="role-people"/, "the people link of a role (Roles page)");
  const view = read("src/components/admin/TableView.tsx");
  assert.match(view, /<a href=\{safeHref\(cell\.href\)\} className="tap-cell /, "a cell link carries tap-cell");
  assert.match(view, /linked\(c\) \? ` relative\$\{linked\(r\.cells\[i - 1\]\) \? " \[--tap-top:0px\]" : ""\}\$\{linked\(r\.cells\[i \+ 1\]\) \? " \[--tap-bottom:0px\]" : ""\}`/, "its cell is the positioned box; a side shared with another link is closed");
});

test("markup: a linked cell is relative, a badge or plain cell is not; the menu has its hit area without `touch`", async () => {
  const out = await render(block(false));
  assert.equal((out.match(/class="tap-cell /g) ?? []).length, 4, "four link cells (the badge cell draws no link)");
  const cells = [...out.matchAll(/<td role="cell"[^>]*class="([^"]*)"/g)].map((m) => m[1]);
  assert.equal(cells.filter((c) => / relative( |$)/.test(c)).length, 4, "only the four link cells are positioned");
  assert.deepEqual(cells.filter((c) => /--tap-(top|bottom)/.test(c)).map((c) => c.match(/\[--tap-\w+:0px\]/g)), [["[--tap-bottom:0px]"], ["[--tap-top:0px]"]], "only the two neighbour links of row b close their shared side");
  assert.match(out, /<summary[^>]*class="tap-area flex h-10 w-10 /);
});

// ── real Chromium ──
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: real render not tried";

test("real browser: the ⋯ menu looks 40 px and answers over 44 px; cell links answer over 44 px of height; neighbours keep theirs (390 and 1280 px)", { skip: skipBrowser, timeout: 120000 }, async () => {
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const css = await coreCss();
  const page = (inner) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body><main style="padding:16px">${inner}</main></body></html>`;
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const touch of [false, true]) {
      const markup = await render(block(touch));
      for (const width of [390, 1280]) {
        const p = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
        await p.setContent(page(markup));
        const r = await p.evaluate(() => {
          const owns = (el, x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t)); };
          const box = (el) => el.getBoundingClientRect();
          const menus = [...document.querySelectorAll("main summary")].map((s) => {
            const b = box(s), cx = b.left + b.width / 2, cy = b.top + b.height / 2;
            return { w: b.width, h: b.height, reach: [[-21.5, 0], [21.5, 0], [0, -21.5], [0, 21.5], [-21.5, -21.5], [21.5, 21.5]].every(([dx, dy]) => owns(s, cx + dx, cy + dy)), beyond: owns(s, cx + 23, cy) };
          });
          const links = [...document.querySelectorAll("main td a.tap-cell")].map((a) => {
            const td = a.closest("td"), c = box(td), l = box(a), x = l.left + Math.min(l.width, 8) / 2, cy = c.top + c.height / 2;
            const span = (dir) => { let n = 0; while (n < 40 && owns(a, x, cy + dir * (n + 0.5))) n += 0.5; return n; };
            const closed = /--tap-(top|bottom)/.test(td.className);
            return { t: a.textContent.slice(0, 12), h: l.height, td: c.height, reach: span(-1) + span(1), closed, own: owns(a, x, c.top + 1.5) && owns(a, x, c.bottom - 1.5), wide: owns(a, c.right - 2, cy) };
          });
          const buttons = [...document.querySelectorAll("main td a")].filter((e) => e.textContent.trim() === "Edit").map((e) => {
            const b = box(e); return { t: e.textContent.trim(), ok: owns(e, b.left + b.width / 2, b.top + b.height / 2) && owns(e, b.right - 1, b.top + b.height / 2) };
          });
          return { menus, links, buttons };
        });
        const tag = `${width}${touch ? " touch" : ""}`;
        assert.equal(r.menus.length, 2, `${tag}: one menu per row`);
        for (const m of r.menus) {
          assert.ok(Math.abs(m.w - 40) < 0.5 && Math.abs(m.h - 40) < 0.5, `${tag}: the ⋯ button still looks 40 x 40 (${m.w} x ${m.h})`);
          assert.ok(m.reach, `${tag}: the ⋯ button answers 21.5 px from its centre (44 x 44 area)`);
          assert.equal(m.beyond, false, `${tag}: and not much further (no hidden overlap)`);
        }
        assert.equal(r.links.length, 4, `${tag}: four cell links`);
        for (const l of r.links) {
          assert.ok(l.h < 30, `${tag}: ${l.t} keeps its text height (${l.h})`);
          assert.ok(l.own, `${tag}: ${l.t} answers over the whole height of its own cell (no neighbour takes it; 1.5 px margin for pixel snapping)`);
          if (!l.closed) assert.ok(l.reach >= 43.5, `${tag}: ${l.t} answers over 44 px of height (${l.reach})`);
          else assert.ok(l.reach >= Math.min(l.td, 44) - 1, `${tag}: ${l.t}, next to another link, keeps its whole cell (${l.reach} for ${l.td})`);
          assert.ok(l.wide, `${tag}: ${l.t} answers across its cell`);
        }
        assert.ok(r.buttons.length === 2 && r.buttons.every((b) => b.ok), `${tag}: the Edit button next to the menu keeps its own area, edge included`);
        await p.context().close();
      }
    }
  } finally { await browser.close(); }
});
