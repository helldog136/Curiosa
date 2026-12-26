// Dashboard visual hierarchy (audit I2): in the "To do" zone ONE line carries the primary button (the first one), every other line keeps its action as a quiet link;
// the title has no emoji; the header holds ONE group with one entry for "n points to check". Nothing is removed: every task keeps its address and its accessible name,
// and nobody gets a task they cannot open (R35). Real Chromium at 1280 and 390 px, light and dark (skipped with the reason written when there is no Chromium).
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Writable } from "node:stream";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const React = (await import("react")).default;
const { renderToPipeableStream } = await import("react-dom/server");
const Blocks = await import("@/components/admin/dashboard/Blocks");
const { PageHeader } = await import("@/components/admin/Page");
const { loadCoreTodo } = await import("@/core/dashboard/todo");
const Acc = await import("@/core/auth/access");
const R = await import("@/core/auth/roles");
const { setSetting } = await import("@/core/settings");
const { getAdminTranslator } = await import("@/core/i18n/request");
const { adminThemeCss } = await import("@/core/adminTheme");

after(() => db.close());

const html = (el) => new Promise((resolve, reject) => {
  let out = "";
  const sink = new Writable({ write(c, _e, cb) { out += c.toString(); cb(); } });
  const stream = renderToPipeableStream(el, { onAllReady() { stream.pipe(sink); sink.on("finish", () => resolve(out)); }, onError: reject, onShellError: reject });
});

let T;
beforeEach(async () => {
  await db.reset();
  await setSetting("i18n.default", "en"); await setSetting("i18n.enabled", ["en", "fr"]); await setSetting("setup.completed", true);
  // A newer version is offered and an assistant waits for an answer; no backup was ever made: three tasks, the backup one in the middle.
  await setSetting("updates.latest", "99.0.0");
  const now = Date.now();
  await setSetting("maintenance.requests", [{ id: "req-1", action: "core_update", plan: { from: "0.1.0", to: "99.0.0", level: "major" }, tokenId: "t1", tokenName: "Assistant", createdAt: now, expiresAt: now + 86_400_000, status: "pending" }]);
  const mk = (name, role) => prisma.user.create({ data: { email: `${name}@example.org`, name, role, passwordHash: "x", locale: "en" } });
  T = { owner: await mk("camille", "owner"), admin: await mk("lune_douce", "admin"), editor: await mk("etoile_nord", "editor") };
  await R.syncSystemAssignments();
});

const load = async (u) => Acc.loadAdminUser(u.id, (await prisma.user.findUnique({ where: { id: u.id } })).sessionVersion);
const ctx = async (u, locale = "en") => {
  const { t } = await getAdminTranslator(locale);
  return { t, locale, defaultLocale: locale, advanced: false, user: await load(u), nav: [], contentIds: [], newPageHref: "/admin", owners: {} };
};
/** The header and the "To do" zone as the dashboard page draws them (same components, same props). */
const dashboardTop = async (u, locale = "en") => {
  const c = await ctx(u, locale);
  return html(React.createElement(React.Fragment, null,
    React.createElement(PageHeader, { title: c.t("dashboard.hello", { name: "Camille" }), intro: c.t("dashboard.intro") }, React.createElement(Blocks.HeaderActions, { c, withHealth: true })),
    React.createElement(Blocks.TodoBlock, { c, withHealth: true })));
};
const todoHtml = (out) => out.slice(out.indexOf('data-testid="todo"'));

test("markup: the first line has the primary button, every other line the same action as a link; no action is lost", async () => {
  const c = await ctx(T.owner);
  const items = await loadCoreTodo({ user: c.user, t: c.t, locale: "en", defaultLocale: "en", nav: [], skipDrafts: true });
  assert.deepEqual(items.map((i) => i.kind), ["ai", "backup", "update-core"], "the fixture: three tasks");
  const out = todoHtml(await dashboardTop(T.owner));
  const found = [...out.matchAll(/<a href="([^"]+)"[^>]*data-todo-action="(primary|link)"[^>]*aria-label="([^"]+)"/g)].map((m) => ({ href: m[1], kind: m[2], label: m[3] }));
  assert.deepEqual(found.map((f) => f.kind), ["primary", "link", "link"], "one primary, the first; the others links");
  // Inventory: every task of the data source is still reachable, at its address, under its accessible name ("verb (task)").
  assert.deepEqual(found.map((f) => [f.href, f.label]), items.map((i) => [i.href, `${c.t(`dash.todo.go.${i.kind}`)} (${i.label})`]), "same addresses, same names, same order");
  assert.equal((out.match(/\bbg-accent\b/g) ?? []).length, 1, "one primary-looking button in the zone");
  assert.doesNotMatch(out, /border-line bg-surface px-4/, "no ghost button left in the zone");
});

test("markup: the header is ONE group, one entry for the points to check, no emoji in the title or the header", async () => {
  for (const locale of ["en", "fr"]) {
    const out = await dashboardTop(T.owner, locale);
    const header = out.slice(out.indexOf("<header"), out.indexOf("</header>"));
    assert.equal((header.match(/data-testid="dash-header-actions"/g) ?? []).length, 1, "one group");
    assert.equal((header.match(/href="#todo"/g) ?? []).length, 1, "one entry for the points to check");
    assert.equal((header.match(/data-testid="dash-view-site"/g) ?? []).length, 1, "the link to the site is kept");
    // The count comes from the machine (the backup advice, and the "Node end of life" advice that depends on the Node version and the date): it is not fixed, it must be there, and the same in the name and in the text.
    const pill = header.match(/<a href="#todo" data-testid="dash-health"[^>]*aria-label="[^"]*?(\d+) (?:point|points) (?:to check|à vérifier)"[^>]*>([\s\S]*?)<\/a>/);
    assert.ok(pill, `${locale}: the entry for the points to check is kept, with its count in its accessible name`);
    assert.ok(Number(pill[1]) >= 1, `${locale}: at least the backup point`);
    assert.ok(pill[2].replace(/<[^>]+>/g, " ").includes(pill[1]), `${locale}: the visible text carries the same count (${pill[1]})`);
    assert.doesNotMatch(header.replace(/<[^>]+>/g, " "), /\p{Extended_Pictographic}/u, `${locale}: no emoji in the header`);
    assert.match(header, /<h1[^>]*>(Hi|Bonjour) Camille<\/h1>/);
  }
});

test("source: the folded lines (after the first five) are links too, never a second primary button", () => {
  // The zone shows five lines and folds the rest; the fixture has three tasks, so this branch is checked in the source (the first line only is primary).
  const src = fs.readFileSync(new URL("../../src/components/admin/dashboard/Blocks.tsx", import.meta.url), "utf8");
  assert.match(src, /shown\.map\(\(i, n\) => card\(i, n === 0\)\)/, "only the first shown line is primary");
  assert.match(src, /rest\.map\(\(i\) => card\(i, false\)\)/, "every folded line is a link");
});

test("texts: the two language files agree, and the greeting is the same without the emoji", async () => {
  const en = JSON.parse(fs.readFileSync(new URL("../../src/locales/en.json", import.meta.url), "utf8"));
  const fr = JSON.parse(fs.readFileSync(new URL("../../src/locales/fr.json", import.meta.url), "utf8"));
  for (const k of ["dashboard.hello", "dashboard.title", "dash.health.points", "dash.view"]) assert.doesNotMatch(`${en[k]}${fr[k]}`, /\p{Extended_Pictographic}/u, k);
  assert.equal(en["dashboard.hello"], "Hi {name}");
  assert.equal(fr["dashboard.hello"], "Bonjour {name}");
});

test("R35: a task is drawn only for a person who can open it; nobody gets a primary button without a task", async () => {
  // The Administration level has none of the reserved rights (backups, updates, assistants): nothing to do for it here, nothing drawn, no stray primary button.
  for (const u of [T.admin, T.editor]) {
    const out = await dashboardTop(u);
    assert.doesNotMatch(out, /data-testid="todo"/);
    assert.doesNotMatch(out, /data-todo-action/);
  }
  // The owner has the three lines, and the primary goes to the first of them.
  assert.equal((todoHtml(await dashboardTop(T.owner)).match(/data-todo-action="primary"/g) ?? []).length, 1);
});

/* ───────────── real Chromium ───────────── */
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: the real render is not tried";

const parse = (s) => {
  const m = String(s).match(/rgba?\(([^)]+)\)/);
  if (m) { const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r, g, b, a }; }
  const c = String(s).match(/color\(srgb ([^)]+)\)/);
  if (c) { const [r, g, b, a = 1] = c[1].split(/[ /]+/).filter(Boolean).map(Number); return { r: r * 255, g: g * 255, b: b * 255, a }; }
  throw new Error(`colour not understood: ${s}`);
};
const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test("real browser: one primary in the zone (the first line), the others are links; targets and contrast hold; no overflow (1280 and 390 px, light and dark)", { skip: skipBrowser, timeout: 180000 }, async () => {
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const css = await coreCss();
  const markup = await dashboardTop(T.owner);
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const scheme of ["light", "dark"]) for (const width of [1280, 390]) {
      const ctxB = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme });
      const p = await ctxB.newPage();
      const doc = `<!doctype html><html lang="en" data-admin-theme="${scheme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style><style>${adminThemeCss()}</style></head><body class="min-h-screen bg-bg text-fg antialiased"><main style="padding:16px"><div class="bg-accent" id="probe-accent"></div><div class="bg-surface"><div class="bg-warn-soft" id="probe-warn" style="height:4px"></div></div>${markup}</main></body></html>`;
      await p.setContent(doc);
      const r = await p.evaluate(() => {
        const todo = document.querySelector('[data-testid="todo"]');
        const accent = getComputedStyle(document.getElementById("probe-accent")).backgroundColor;
        const cards = [...todo.querySelectorAll("[data-attention]")];
        const acts = [...todo.querySelectorAll("[data-attention-action] a")].map((a) => {
          const cs = getComputedStyle(a), b = a.getBoundingClientRect();
          // The colour behind the text: the card's own background (the link has none).
          const card = a.closest("[data-attention]"); const bg = cs.backgroundColor === "rgba(0, 0, 0, 0)" ? getComputedStyle(card).backgroundColor : cs.backgroundColor;
          return { text: a.textContent.trim(), kind: a.dataset.todoAction, bg: cs.backgroundColor, behind: bg, fg: cs.color, deco: cs.textDecorationLine, w: b.width, h: b.height, left: b.left, right: b.right, top: b.top, bottom: b.bottom, cardLeft: card.getBoundingClientRect().left, cardRight: card.getBoundingClientRect().right };
        });
        const group = document.querySelector('[data-testid="dash-header-actions"]');
        const g = group.getBoundingClientRect();
        const head = document.querySelector("header");
        return {
          accent, cards: cards.length, acts, scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth,
          primaries: [...todo.querySelectorAll("a,button")].filter((e) => getComputedStyle(e).backgroundColor === accent).length,
          group: { left: g.left, right: g.right, w: g.width }, headerEntries: head.querySelectorAll("a,button").length,
          h1: document.querySelector("h1").textContent,
          pill: (() => { const e = document.querySelector('[data-testid="dash-health"]'); const cs = getComputedStyle(e); const b = e.getBoundingClientRect(); return { fg: cs.color, h: b.height, w: b.width, text: e.textContent }; })(),
          view: (() => { const e = document.querySelector('[data-testid="dash-view-site"]'); const b = e.getBoundingClientRect(); return { h: b.height, w: b.width }; })(),
          surface: getComputedStyle(group.querySelector('[data-testid="dash-view-site"]')).backgroundColor,
          warnSoft: getComputedStyle(document.getElementById("probe-warn")).backgroundColor,
        };
      });
      const tag = `${width}px ${scheme}`;
      assert.equal(r.cards, 3, `${tag}: three task cards`);
      assert.equal(r.primaries, 1, `${tag}: exactly one primary button in the zone`);
      assert.deepEqual(r.acts.map((a) => a.kind), ["primary", "link", "link"], `${tag}: the first line is the primary, the others links`);
      for (const a of r.acts) {
        assert.ok(a.h >= 44 - 0.5 && a.w >= 44, `${tag}: "${a.text}" is at least 44 px tall (${a.h}) and wide (${a.w})`);
        assert.ok(a.left >= a.cardLeft && a.right <= a.cardRight, `${tag}: "${a.text}" stays inside its card`);
        const cr = ratio(parse(a.fg), parse(a.behind));
        assert.ok(cr >= 4.5, `${tag}: "${a.text}" contrast ${cr.toFixed(2)} >= 4.5`);
        if (a.kind === "link") assert.match(a.deco, /underline/, `${tag}: a link is underlined (shape, not colour alone)`);
        else assert.equal(a.bg, r.accent);
      }
      assert.ok(r.scrollW <= r.clientW, `${tag}: no horizontal scroll (${r.scrollW} > ${r.clientW})`);
      assert.ok(r.group.right <= r.clientW && r.group.left >= 0, `${tag}: the header group fits the screen`);
      assert.equal(r.headerEntries, 2, `${tag}: the header holds two links (the points to check, the site), nothing else`);
      assert.ok(r.pill.h >= 44 - 0.5 && r.view.h >= 44 - 0.5, `${tag}: header targets are 44 px tall`);
      // The pill is the warm tint (translucent) laid over the surface: composite the two, then measure the text on that.
      const s = parse(r.surface), w = parse(r.warnSoft), mixed = { r: w.r * w.a + s.r * (1 - w.a), g: w.g * w.a + s.g * (1 - w.a), b: w.b * w.a + s.b * (1 - w.a) };
      const pr = ratio(parse(r.pill.fg), mixed);
      assert.ok(pr >= 4.5, `${tag}: the pill text keeps ${pr.toFixed(2)} >= 4.5 on its tint`);
      assert.doesNotMatch(r.h1, /\p{Extended_Pictographic}/u, `${tag}: no emoji in the title`);
      await ctxB.close();
    }
  } finally { await browser.close(); }
});
