// Runtime proof of the motion rules (spec "lot A, retour d'action", section 7, points 2 and 3).
//   7.2 real Chromium + the real globals.css + the real markup of ModalWindow (react-dom/server): under `reducedMotion: reduce` the page holds no animation at all; without
//       it the success pulse has ONE iteration and lasts 400 ms at most, and the exit of a window is an opacity-only fade of at most 400 ms.
//       Skipped, with the reason, when no Chromium or playwright is found (same convention as skins-kit-visual.test.mjs; MOTION_BROWSER_TESTS=1 makes it mandatory).
//   7.3 latency: PendingButton needs React in the browser, which the core does not bundle for tests, so this is the MODEL + the real markup: with `pending` the very first
//       render is already `disabled` and `aria-busy` (0 ms, well under 100 ms), the "in progress" label comes only after SHOW_BUSY_AFTER_MS, and the label returns at the end.
//       The +1 s `page.route` scenario is NOT run in a browser.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const h = React.createElement;

const pw = await import("../../scripts/visual/lib/playwright.mjs");
let available = true;
try { pw.loadPlaywright(); pw.chromiumPath(); } catch { available = false; }
if (!available && process.env.MOTION_BROWSER_TESTS === "1") throw new Error("MOTION_BROWSER_TESTS=1 but Chromium or playwright is missing");
const skip = available ? false : "Chromium or playwright not found: browser level not tried";

const { ModalWindow } = await import("@/components/admin/ModalWindow");
const { PendingButton } = await import("@/components/admin/PendingButton");
const { SHOW_BUSY_AFTER_MS } = await import("@/components/admin/animatedAction");

const css = fs.readFileSync("src/app/globals.css", "utf8").replace(/@import[^;]+;/, "");
const modalHtml = renderToStaticMarkup(h(ModalWindow, { closeLabel: "Close", onClose: () => {}, label: "Example" }, h("p", null, "etoile_nord")));
const PAGE = `<!doctype html><meta charset="utf-8"><style>:root{--color-accent:#0a5}${css}</style><body><button id="b" class="motion-pulse" style="width:120px;height:44px">Save</button>${modalHtml}`;

async function withPage(reducedMotion, fn) {
  const browser = await pw.loadPlaywright().chromium.launch({ executablePath: pw.chromiumPath(), args: pw.CHROMIUM_ARGS });
  try {
    const ctx = await browser.newContext({ reducedMotion });
    const page = await ctx.newPage();
    await page.setContent(PAGE);
    await fn(page);
  } finally { await browser.close(); }
}
const describeAnimations = (page) => page.evaluate(() => document.getAnimations().map((a) => ({
  name: a.animationName, iterations: a.effect.getComputedTiming().iterations, duration: a.effect.getComputedTiming().duration,
  props: [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)).filter((k) => !["offset", "easing", "composite", "computedOffset"].includes(k)))],
})));

test("7.2 reduced motion: no animation is left in the page, even while a pulse and an exit are asked for", { skip, timeout: 120000 }, async () => {
  await withPage("reduce", async (page) => {
    await page.evaluate(() => { document.getElementById("b").setAttribute("data-pulse", ""); document.querySelector(".focus-veil").setAttribute("data-closing", ""); });
    await page.waitForTimeout(50);
    assert.deepEqual(await describeAnimations(page), []);
  });
});

test("7.2 normal motion: the pulse is one iteration of at most 400 ms, the window exit fades opacity only within 400 ms, nothing loops", { skip, timeout: 120000 }, async () => {
  await withPage("no-preference", async (page) => {
    await page.evaluate(() => { document.getElementById("b").setAttribute("data-pulse", ""); document.querySelector(".focus-veil").setAttribute("data-closing", ""); });
    const list = await describeAnimations(page);
    const pulse = list.filter((a) => /^motion-(pulse|ring)$/.test(a.name));
    assert.ok(pulse.length >= 1, `pulse animations: ${JSON.stringify(list)}`);
    for (const a of list) { assert.equal(a.iterations, 1, `${a.name} iterations`); assert.ok(a.duration <= 400, `${a.name} lasts ${a.duration} ms`); }
    const exit = list.find((a) => a.name === "modal-veil-out");
    assert.ok(exit, "the exit fade runs");
    assert.deepEqual(exit.props, ["opacity"]);
    assert.ok(exit.duration < 150, `exit ${exit.duration} ms is shorter than the entry`);
  });
});

test("7.3 latency (model + real markup): disabled and aria-busy from the first render of a pending action, the label comes after SHOW_BUSY_AFTER_MS, nothing blocks after", () => {
  const idle = renderToStaticMarkup(h(PendingButton, { pending: false, pendingLabel: "Working", type: "button" }, "Save"));
  assert.doesNotMatch(idle, / disabled=|aria-busy/);
  const pending = renderToStaticMarkup(h(PendingButton, { pending: true, pendingLabel: "Working", type: "button" }, "Save"));
  assert.match(pending, /disabled=""/, "disabled at once (no double submit)");
  assert.match(pending, /aria-busy="true"/);
  assert.match(pending, /data-pending="true"/);
  assert.ok(SHOW_BUSY_AFTER_MS > 0 && SHOW_BUSY_AFTER_MS <= 400, `the in-progress label appears after ${SHOW_BUSY_AFTER_MS} ms (no indicator for an answer under 400 ms)`);
  assert.match(pending, /data-phase="idle"/, "before the delay the label has not changed yet");
  const src = fs.readFileSync("src/components/admin/PendingButton.tsx", "utf8");
  assert.match(src, /disabled=\{disabled \|\| pending\}/, "the disabled state follows `pending` with no delay");
  assert.match(src, /aria-busy=\{pending \? true : undefined\}/, "aria-busy follows `pending` with no delay");
  assert.match(src, /useDelayedTrue\(pending, SHOW_BUSY_AFTER_MS\)/, "only the label is delayed");
  const back = renderToStaticMarkup(h(PendingButton, { pending: false, pendingLabel: "Working", type: "button" }, "Save"));
  assert.doesNotMatch(back, / disabled=|aria-busy/, "the button is usable again when the action ends");
});
