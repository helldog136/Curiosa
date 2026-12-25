// Attention cards on a phone (visual hierarchy audit, item I3): under 480 px the action of an attention card goes under its text, whatever the length of its label
// (it used to depend on the label: a short one could stay beside the text between 400 and 480 px and leave it a few words per line). Beside the text with room.
// Real Chromium with the real core CSS; skipped, with its reason, when there is no Chromium.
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
const { AttentionCard } = await import("@/components/admin/AttentionCard");

const ROOT = path.resolve(import.meta.dirname, "../..");
const html = (el) => new Promise((resolve, reject) => {
  let out = "";
  const sink = new Writable({ write(c, _e, cb) { out += c.toString(); cb(); } });
  const stream = renderToPipeableStream(el, { onAllReady() { stream.pipe(sink); sink.on("finish", () => resolve(out)); }, onError: reject, onShellError: reject });
});

test("source: the action of an attention card takes a full line under 480 px", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/components/admin/AttentionCard.tsx"), "utf8");
  assert.match(src, /data-attention-action=""/);
  assert.match(src, /max-\[480px\]:basis-full/, "Tailwind 4: max-[480px] is width < 480px");
});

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

test("real browser: the action of an attention card goes under its text under 480 px, whatever its label; beside it with room", { skip: skipBrowser, timeout: 120000 }, async () => {
  const labels = ["Open", "See the module updates"];
  const markup = await html(React.createElement("div", { className: "space-y-3" }, labels.map((label) => React.createElement(AttentionCard, {
    key: label, title: "1 module to update", reason: label === "Open" ? undefined : "A reason on one line", tone: "info",
    action: React.createElement("a", { href: "/admin/extensions/updates", className: "inline-flex min-h-11 items-center rounded-xl border px-3" }, label),
  }))));
  await withBrowser(async (browser, page) => {
    for (const [width, under] of [[360, true], [390, true], [430, true], [479, true], [1280, false]]) {
      const p = await (await browser.newContext({ viewport: { width, height: 800 } })).newPage();
      await p.setContent(page(markup));
      const r = await p.evaluate(() => [...document.querySelectorAll("[data-attention]")].map((s) => {
        const text = s.querySelector("h3").parentElement.getBoundingClientRect(), action = s.querySelector("[data-attention-action]").getBoundingClientRect(), link = s.querySelector("[data-attention-action] a").getBoundingClientRect();
        return { under: action.top >= text.bottom - 1, textW: Math.round(text.width), linkH: Math.round(link.height), linkW: Math.round(link.width), hscroll: document.documentElement.scrollWidth > window.innerWidth };
      }));
      for (const [i, c] of r.entries()) {
        assert.equal(c.under, under, `${width} (${labels[i]}): action ${under ? "under" : "beside"} the text`);
        assert.ok(c.textW >= (under ? 200 : 224), `${width} (${labels[i]}): the text keeps room (${c.textW} px)`);
        assert.ok(c.linkH >= 44 && c.linkW >= 44, `${width}: the isolated button is a 44 px target (${c.linkW} x ${c.linkH})`);
        assert.equal(c.hscroll, false);
      }
      await p.context().close();
    }
  });
});
