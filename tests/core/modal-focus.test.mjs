// Modal windows (T-071): focus kept inside then given back, destructive confirmations focus "Cancel", the page behind is inert and still.
// The behaviour lives in plain DOM code (src/components/admin/modalFocus.ts, confirmDialog.ts): it runs in a real Chromium, driven with the real keyboard.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

const read = (f) => fs.readFileSync(f, "utf8");
const js = (f) => ts.transpileModule(read(f), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText.replace(/from "\.\/modalFocus"/g, 'from "./modalFocus.js"');

let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: real browser not tried";

const scrollRule = /html:has\(dialog:modal\) \{ overflow: hidden; \}/.exec(read("src/app/globals.css"))?.[0] ?? "";
const PAGE = `<!doctype html><html lang="en"><head><style>${scrollRule}</style></head><body>
  <header id="head"><a href="#x" id="nav">Home</a></header>
  <div id="live" aria-live="polite"></div>
  <div id="hidden-already" inert><button>Asleep</button></div>
  <main id="main" style="height:3000px">
    <button id="opener">Open</button>
    <div id="veil"><div id="panel" role="dialog" aria-modal="true" aria-labelledby="t" tabindex="-1" hidden>
      <h2 id="t">Remove the module</h2>
      <button id="close">Close</button>
      <details><summary id="more">More</summary><button id="in-closed-details">Hidden</button></details>
      <label><input type="radio" name="mode" id="keep" checked> Keep</label>
      <label><input type="radio" name="mode" id="erase"> Erase</label>
      <button id="skip" tabindex="-1">Not a stop</button>
      <button id="cancel">Cancel</button>
      <button id="red">Remove</button>
    </div></div>
  </main>
  <script type="module">
    import * as M from "./modalFocus.js";
    import { askConfirm } from "./confirmDialog.js";
    window.M = M; window.askConfirm = askConfirm; window.ready = true;
  </script></body></html>`;

async function withPage(fn) {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
    const files = { "/": ["text/html", PAGE], "/modalFocus.js": ["text/javascript", js("src/components/admin/modalFocus.ts")], "/confirmDialog.js": ["text/javascript", js("src/components/admin/confirmDialog.ts")] };
    await page.route("http://dialogs.test/**", (route) => {
      const f = files[new URL(route.request().url()).pathname];
      return f ? route.fulfill({ contentType: f[0], body: f[1] }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://dialogs.test/");
    await page.waitForFunction(() => window.ready === true);
    await fn(page);
  } finally { await browser.close(); }
}
const active = (page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
/** Opens the panel the way ModalWindow does (after a click on the opener); `mark` puts data-initial-focus on an element first. */
const open = (page, mark) => page.evaluate((mark) => {
  document.getElementById("opener").focus();
  const panel = document.getElementById("panel");
  if (mark) document.getElementById(mark).setAttribute("data-initial-focus", "");
  panel.hidden = false;
  window.escapes = 0;
  window.undo = window.M.openModal(panel, { onEscape: () => { window.escapes++; } });
}, mark);

test("initial focus: the panel itself by default, never the first button", { skip: skipBrowser, timeout: 60000 }, () => withPage(async (page) => {
  await open(page);
  assert.equal(await active(page), "panel");
}));

test("destructive confirmation: the element marked data-initial-focus (Cancel) takes the focus, not the red button", { skip: skipBrowser, timeout: 60000 }, () => withPage(async (page) => {
  await open(page, "cancel");
  assert.equal(await active(page), "cancel");
  await page.keyboard.press("Enter");
  assert.equal(await active(page), "cancel", "Enter on Cancel does not move to the red button");
}));

test("Tab and Shift+Tab loop inside the window, skipping closed details, tabindex -1 and unchecked radios of a group", { skip: skipBrowser, timeout: 60000 }, () => withPage(async (page) => {
  await open(page);
  const order = [];
  for (let i = 0; i < 6; i++) { await page.keyboard.press("Tab"); order.push(await active(page)); }
  assert.deepEqual(order, ["close", "more", "keep", "cancel", "red", "close"], "forward, then round to the first");
  const back = [];
  for (let i = 0; i < 2; i++) { await page.keyboard.press("Shift+Tab"); back.push(await active(page)); }
  assert.deepEqual(back, ["red", "cancel"], "Shift+Tab from the first goes to the last");
  await page.evaluate(() => document.getElementById("panel").focus());
  await page.keyboard.press("Shift+Tab");
  assert.equal(await active(page), "red", "Shift+Tab from the panel itself goes to the last element");
}));

test("Esc reaches only the top window; a confirmation box open above keeps Esc for itself", { skip: skipBrowser, timeout: 60000 }, () => withPage(async (page) => {
  await open(page);
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => window.escapes), 1);
  await page.evaluate(() => {
    const inner = document.createElement("div"); inner.id = "inner"; inner.tabIndex = -1; inner.innerHTML = "<button id='inner-btn'>Ok</button>";
    document.getElementById("panel").append(inner);
    window.innerEsc = 0; window.undoInner = window.M.openModal(inner, { onEscape: () => { window.innerEsc++; } });
  });
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.evaluate(() => [window.escapes, window.innerEsc]), [1, 1], "the window above answers, the one below stays");
  await page.evaluate(() => window.undoInner());
  assert.equal(await active(page), "panel", "closing the window above gives the focus back inside the one below");
  assert.equal(await page.evaluate(() => document.getElementById("close").closest("[inert]")), null, "the window below is live again");
  await page.evaluate(() => { const d = document.createElement("dialog"); d.id = "box"; document.body.append(d); d.show(); });
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => window.escapes), 1, "a box open above answers Esc by itself");
}));

test("the rest of the page is inert while the window is open (live regions excepted), and exactly as before once closed", { skip: skipBrowser, timeout: 60000 }, () => withPage(async (page) => {
  await open(page);
  const state = () => page.evaluate(() => ["head", "live", "hidden-already", "opener", "veil", "panel"].map((id) => [id, document.getElementById(id).hasAttribute("inert")]));
  assert.deepEqual(Object.fromEntries(await state()), { head: true, live: false, "hidden-already": true, opener: true, veil: false, panel: false });
  await page.evaluate(() => document.getElementById("nav").focus());
  assert.notEqual(await active(page), "nav", "a link of the page behind cannot take the focus");
  await page.evaluate(() => window.undo());
  assert.deepEqual(Object.fromEntries(await state()), { head: false, live: false, "hidden-already": true, opener: false, veil: false, panel: false });
}));

test("on closing, the focus returns to the opener; the page scrolls again", { skip: skipBrowser, timeout: 60000 }, () => withPage(async (page) => {
  await page.evaluate(() => { document.body.style.overflow = "auto"; });
  await open(page, "cancel");
  assert.equal(await page.evaluate(() => document.body.style.overflow), "hidden");
  await page.evaluate(() => { document.getElementById("panel").hidden = true; window.undo(); });
  assert.equal(await active(page), "opener");
  assert.equal(await page.evaluate(() => document.body.style.overflow), "auto");
}));

/**
 * Opens the panel like a module window opened at `address` (`?edit=1`): `from` is the id of the element focused first (null: nothing, as after a full page load),
 * `link` adds a link of the page to that address; `gone` removes the opener before the window closes (a save that drew the page again). Returns the focused id.
 */
const closeAfter = (page, { from, link = false, gone = false }) => page.evaluate(({ from, link, gone }) => {
  history.replaceState(null, "", "/?edit=1");
  const main = document.getElementById("main");
  main.insertAdjacentHTML("afterbegin", `<section id="card"><p>Colour</p><button id="choose">Choose</button></section>${link ? '<p><a id="again" href="?edit=1">Edit</a></p>' : ""}`);
  if (from) document.getElementById(from).focus(); else document.activeElement?.blur();
  const panel = document.getElementById("panel");
  panel.hidden = false;
  const undo = window.M.openModal(panel, { onEscape() {} });
  if (gone) document.getElementById(from).remove();
  panel.hidden = true;
  undo();
  const a = document.activeElement;
  return a === document.body ? "BODY" : `${a.id || a.tagName}${a.getAttribute("tabindex") === "-1" && a.id !== "panel" ? "[tabindex=-1]" : ""}`;
}, { from, link, gone });

test("focus given back when the opener is gone or unknown: a link to the same address, else its closest container, else the main region, never the page body", { skip: skipBrowser, timeout: 60000 }, async () => {
  await withPage(async (page) => assert.equal(await closeAfter(page, { from: "choose" }), "choose", "the opener, still there"));
  await withPage(async (page) => assert.equal(await closeAfter(page, { from: "choose", gone: true, link: true }), "again", "drawn again by a save: the link to the same address (« Choose » became « Edit »)"));
  await withPage(async (page) => assert.equal(await closeAfter(page, { from: "choose", gone: true }), "card[tabindex=-1]", "no link left: the closest container of the opener"));
  await withPage(async (page) => assert.equal(await closeAfter(page, { from: null, link: true }), "again", "opened by a full page load: the link the person followed"));
  await withPage(async (page) => assert.equal(await closeAfter(page, { from: null }), "main[tabindex=-1]", "nothing known: the main region, not the body"));
});

// Review of #427: the container that takes the focus back used to keep `tabindex="-1"` for good (a focus ring could show on it later, a click focused it).
test("the fallback container holds tabindex=-1 only while it has the focus; a tabindex it already had is left alone", { skip: skipBrowser, timeout: 60000 }, async () => {
  await withPage(async (page) => {
    assert.equal(await closeAfter(page, { from: "choose", gone: true }), "card[tabindex=-1]", "focused: the attribute is there");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.getElementById("card").hasAttribute("tabindex")), false, "focus moved on with Tab: the attribute is gone");
    assert.notEqual(await active(page), "BODY", "Tab went on from the container, not from the top");
    await page.click("#card p");
    assert.notEqual(await active(page), "card", "a click on the container does not focus it any more");
  });
  await withPage(async (page) => {
    assert.equal(await closeAfter(page, { from: null }), "main[tabindex=-1]");
    await page.evaluate(() => document.getElementById("nav").focus());
    assert.equal(await page.evaluate(() => document.getElementById("main").hasAttribute("tabindex")), false, "main region: same, once the focus leaves");
  });
  await withPage(async (page) => {
    await page.evaluate(() => document.getElementById("main").setAttribute("tabindex", "-1"));
    assert.equal(await closeAfter(page, { from: null }), "main[tabindex=-1]");
    await page.evaluate(() => document.getElementById("nav").focus());
    assert.equal(await page.evaluate(() => document.getElementById("main").getAttribute("tabindex")), "-1", "its own tabindex stays");
  });
});

test("two windows closed out of order (the one below first): the page stays still until the last one closes, then scrolls again", { skip: skipBrowser, timeout: 60000 }, () => withPage(async (page) => {
  await page.evaluate(() => { document.body.style.overflow = "auto"; });
  await open(page);
  await page.evaluate(() => {
    const inner = document.createElement("div"); inner.id = "inner"; inner.tabIndex = -1; inner.innerHTML = "<button id='inner-btn'>Ok</button>";
    document.getElementById("panel").append(inner);
    window.undoInner = window.M.openModal(inner, { onEscape: () => {} });
  });
  const overflow = () => page.evaluate(() => document.body.style.overflow);
  await page.evaluate(() => { window.undo(); window.undo(); });
  assert.equal(await overflow(), "hidden", "the window below closed (even twice) while the one above is open: still locked");
  await page.evaluate(() => window.undoInner());
  assert.equal(await overflow(), "auto", "the last window closed: the page has its own overflow back");
  const scrolled = await page.evaluate(() => { window.scrollTo(0, 500); return window.scrollY; });
  assert.ok(scrolled > 0, `the page really scrolls again (${scrolled})`);
  // A new window afterwards starts from the page as it is now.
  await page.evaluate(() => { document.body.style.overflow = "clip"; const u = window.M.lockScroll(); u(); });
  assert.equal(await overflow(), "clip");
}));

test("confirmation box: named by its question, Cancel focused for what erases, Tab loops, Esc says no, focus given back, page still", { skip: skipBrowser, timeout: 60000 }, () => withPage(async (page) => {
  assert.ok(scrollRule, "globals.css stops the scroll behind a native modal box");
  await page.evaluate(() => { document.getElementById("opener").focus(); window.answer = window.askConfirm("Delete the font Camille Sans?", { danger: true, confirmLabel: "Delete" }); });
  const box = await page.evaluate(() => { const d = document.querySelector("dialog[open]"); return { role: d.getAttribute("role"), name: document.getElementById(d.getAttribute("aria-labelledby"))?.textContent, focused: document.activeElement.textContent }; });
  assert.deepEqual(box, { role: "alertdialog", name: "Delete the font Camille Sans?", focused: "Cancel" });
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), "hidden");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Delete");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Cancel", "Tab from the last button goes round, it never leaves the box");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Delete");
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => window.answer), false);
  assert.equal(await active(page), "opener");
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), "visible");
  await page.evaluate(() => { window.answer = window.askConfirm("Apply to every page?", {}); });
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Continue", "a question that erases nothing focuses the button that goes on");
}));

/* ───────────── wiring: every window of the core uses the shared behaviour ───────────── */

test("wiring: ModalWindow and the image cropper open through openModal; native boxes loop Tab; destructive windows focus Cancel", () => {
  const modal = read("src/components/admin/ModalWindow.tsx");
  assert.match(modal, /openModal\(el, \{ onEscape: \(\) => close\(\) \}\)/);
  assert.match(modal, /role="dialog" aria-modal="true" aria-label=\{title \? undefined : label\} aria-labelledby=\{title \? titleId : undefined\}/, "always named");
  assert.match(read("src/components/admin/ImageCropper.tsx"), /openModal\(el, \{ onEscape/);
  for (const f of ["FormDialog", "MenuDialog", "RowDialog", "GrantsEditor", "TemporaryPasswordButton", "PreviewGallery"].map((n) => `src/components/admin/${n}.tsx`).concat("src/app/admin/(panel)/appearance/PreviewDialog.tsx")) {
    const src = read(f);
    const dialogs = src.match(/<dialog ref=/g).length;
    assert.equal((src.match(/loopTab\(e\.nativeEvent, e\.currentTarget\)/g) ?? []).length, dialogs, `${f}: Tab loops inside every box`);
    assert.match(src, /<dialog ref=\{\w+\} (onKeyDown=\{[^}]*\} )?aria-label(ledby)?=/, `${f}: the box is named`);
  }
  // A confirmation asked by a red action (row action, form, animated button) focuses the button that gives up, without changing the look of the box.
  assert.equal((read("src/components/admin/AdminBlocks.tsx").match(/askConfirm\(confirmText, \{ focusCancel: !!danger \}\)/g) ?? []).length, 2);
  assert.match(read("src/components/admin/ActionForm.tsx"), /askConfirm\(confirmMessage, \{ focusCancel: !!danger \}\)/);
  assert.match(read("src/components/admin/AnimatedActionButton.tsx"), /askConfirm\(confirmMessage, \{ focusCancel: look === "danger" \}\)/);
  for (const [f, cancel, red] of [["RemoveWindow", "remove-cancel", "remove-confirm"], ["FullPowersWindow", "fullpowers-cancel", "fullpowers-confirm"]]) {
    const src = read(`src/components/admin/${f}.tsx`);
    assert.match(src, new RegExp(`data-testid="${cancel}" data-initial-focus`), `${f}: Cancel takes the focus`);
    assert.doesNotMatch(src.slice(src.indexOf(`testid="${red}"`) - 200, src.indexOf(`testid="${red}"`) + 50), /data-initial-focus/, `${f}: never the red button`);
  }
});
