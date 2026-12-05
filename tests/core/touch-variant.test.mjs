// T-042: opt-in `touch` variant (44 x 44 px minimum) for the pill links (`links` block), the Copy button (`copy` block, CopyText), the row buttons of the `table` block
// and the buttons of an `adminForm`. NOTHING existing changes: without `touch`, every markup is byte-identical to the golden files recorded before the variant existed
// (UPDATE_GOLDEN=1 rewrites them: only ever on a core WITHOUT the variant). Then a real Chromium render measures the targets.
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
const { CopyText } = await import("@/components/site/CopyText");
const kit = await import("@/components/site/adminKit");
const { ui } = await import("@/components/admin/ui");

const GOLDEN = path.join(import.meta.dirname, "../fixtures/touch-golden");
const linksBlock = (touch) => ({ type: "links", ...(touch ? { touch: true } : {}), items: [{ label: "Small", href: "?size=s" }, { label: "Large", href: "?size=l" }, { label: "Show the address", href: "?show=1", presentation: "dialog" }] });
const copyBlock = (touch) => ({ type: "copy", label: "Address", text: "https://example.test/overlay?k=etoile_nord", ...(touch ? { touch: true } : {}) });
const tableBlock = (touch) => ({
  type: "table", ...(touch ? { touch: true } : {}), columns: ["Name", "State"], rowIds: ["a", "b"], rows: [["etoile_nord", "On"], ["lune_douce", "Off"]],
  rowActions: [{ label: "Edit", href: "?edit={id}" }, { label: "Remove", action: "remove", danger: true, confirm: "Remove?" }],
});
const formBlock = (touch) => ({
  type: "adminForm", action: "save", submitLabel: "Save", cancelHref: "?", ...(touch ? { touch: true } : {}), extraActions: [{ label: "Test", action: "probe" }],
  fields: [{ name: "n", label: "Name", kind: "text", value: "Camille" }],
});
const render = (block) => html(React.createElement(Blocks, { blocks: [block], locale: "en", adminInstanceId: "inst-1", kit }));
const enriched = (touch) => ({ ...tableBlock(touch), searchable: true });
const CASES = { links: linksBlock, copy: copyBlock, table: tableBlock, "table-enriched": enriched, form: formBlock };

// The ids React generates differ between runs only if the tree differs; the markup is otherwise stable.
for (const [name, make] of Object.entries(CASES)) {
  test(`non-regression: the ${name} block without touch renders exactly as before`, async () => {
    const out = await render(make(false));
    const file = path.join(GOLDEN, `${name}.html`);
    if (process.env.UPDATE_GOLDEN === "1") { fs.writeFileSync(file, out); return; }
    assert.equal(out, fs.readFileSync(file, "utf8"));
    assert.doesNotMatch(out, /min-w-(11|target)/, "no touch class leaks into the plain rendering");
  });
}

test("non-regression: `touch: false` is the same as no key", async () => {
  for (const [name, make] of Object.entries(CASES)) {
    const plain = make(false);
    assert.equal(await render({ ...plain, touch: false }), await render(plain), name);
  }
});

test("touch: every touch block carries the 44 x 44 px classes", async () => {
  const links = await render(linksBlock(true));
  assert.equal((links.match(/min-h-target min-w-target|min-w-target justify-center/g) ?? []).length, 3, "the three pills");
  assert.match(await render(copyBlock(true)), /<button[^>]*min-h-target min-w-target/);
  const table = await render(tableBlock(true));
  assert.ok((table.match(/min-h-11 min-w-11/g) ?? []).length >= 4, "two row buttons per row");
  assert.ok(((await render(enriched(true))).match(/min-h-11 min-w-11/g) ?? []).length >= 2, "enriched table: the visible row button of each row");
  const form = await render(formBlock(true));
  for (const label of ["Save", "Test"]) assert.match(form, new RegExp(`<button[^>]*min-h-11 min-w-11[^>]*>(?:(?!</button>).)*${label}`), label);
  assert.match(form, /<a[^>]*min-h-11 min-w-11[^>]*aria-label/, "the cancel link");
});

test("CopyText: the touch prop is opt-in and the plain button keeps its exact class", async () => {
  const plain = await html(React.createElement(CopyText, { text: "x", copyLabel: "Copy", copiedLabel: "Copied" }));
  assert.match(plain, /class="rounded-chip border-token border-accent\/50 px-3 py-1 text-xs text-accent transition-colors hover:bg-accent\/10"/);
  assert.match(await html(React.createElement(CopyText, { text: "x", copyLabel: "Copy", copiedLabel: "Copied", touch: true })), /hover:bg-accent\/10 inline-flex min-h-target min-w-target/);
  assert.equal(ui.btn.includes("min-w-11"), false, "ui.btn itself is untouched");
});

// ── real Chromium ──
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: real render not tried";

test("real browser: without touch the targets are small as before; with touch they are 44 x 44 px or more, at 390 and 1280 px", { skip: skipBrowser, timeout: 120000 }, async () => {
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const css = await coreCss();
  const page = (inner) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body><main style="padding:16px">${inner}</main></body></html>`;
  const plain = (await Promise.all(Object.values(CASES).map((m) => render(m(false))))).join("");
  const touch = (await Promise.all(Object.values(CASES).map((m) => render(m(true))))).join("");
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const width of [390, 1280]) {
      const p = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
      const measure = async (markup) => { await p.setContent(page(markup)); return p.evaluate(() => [...document.querySelectorAll("main a, main button")].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return { t: (e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 20), w: r.width, h: r.height }; })); };
      const before = await measure(plain), after = await measure(touch);
      assert.ok(before.length >= 8 && after.length === before.length, `${width}: same controls (${before.length}/${after.length})`);
      if (width === 1280) assert.ok(before.some((m) => m.h < 44), "1280 plain: some controls are below 44 px (documents what the variant fixes)");
      for (const m of after) assert.ok(m.w >= 43.9 && m.h >= 43.9, `${width} touch: ${m.t} is ${m.w}x${m.h}`);
      if (process.env.TOUCH_SHOTS) { fs.writeFileSync(`${process.env.TOUCH_SHOTS}/measures-${width}.json`, JSON.stringify({ plain: before, touch: after }, null, 1)); await p.setContent(page(plain)); await p.screenshot({ path: `${process.env.TOUCH_SHOTS}/plain-${width}.png`, fullPage: true }); await p.setContent(page(touch)); await p.screenshot({ path: `${process.env.TOUCH_SHOTS}/touch-${width}.png`, fullPage: true }); }
    }
  } finally { await browser.close(); }
});
