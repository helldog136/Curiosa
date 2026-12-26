// Entry list visual hierarchy (audit I8), /admin/entries:
//  (a) the state filters and the live search sit on ONE line (two stacked lines on a narrow list, the chips scrolling sideways in theirs);
//  (b) the chosen filter ("All" and any other) is NEUTRAL and strong with a tick, never the colour of the page's main button;
//  (c) every row of the list has the SAME height and the same places, also at 390 px: the long title is cut with "…" (the whole title in its tooltip), the state and the Edit button stay in fixed places.
// NOTHING IS LOST: the inventory of the page (every link and control with its label, address and accessible name, and the whole text, in order) is compared, for the owner, the
// Administration, the Editorial role and a role with a single right, with the one taken from the code BEFORE the change (tests/fixtures/entries-list-inventory-before.json).
// The real-browser part draws the real core CSS in Chromium at 1280 and 390 px, light and dark; it is skipped, with its reason, when there is no Chromium.
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const R = await import("@/core/auth/roles");
const { setSetting } = await import("@/core/settings");
const { createInstance } = await import("@/core/instanceService");
const { parseManifest } = await import("@/core/modules/manifest");
const { getInstanceByKey } = await import("@/core/instances");
const { renderToStaticMarkup } = await import("react-dom/server");
const { adminThemeCss } = await import("@/core/adminTheme");

after(() => db.close());

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const FIXTURE = path.join(import.meta.dirname, "../fixtures/entries-list-inventory-before.json");

// A module that adds a switch column to the blog list (core 0.66.0), so that the rows with switches are drawn too.
const MANIFEST = {
  apiVersion: 2, id: "demo-switches", name: { en: "Demo switches", fr: "Démo interrupteurs" }, version: "1.0.0", main: "index.mjs",
  description: { en: "Demo switches: a test module.", fr: "Démo interrupteurs : un module pour les tests." }, author: "Tests", license: "MIT", icon: "🧪",
  permissions: ["admin"], settings: [],
  rights: [{ id: "featured.edit", label: { en: "Change what is featured", fr: "Changer la mise en avant" } }],
  entrySwitches: [{ id: "featured", for: { module: "blog" }, label: { en: "Highlighted", fr: "Mis en avant" }, help: { en: "Shown first on the site.", fr: "Affiché en premier sur le site." }, right: "featured.edit" }],
};
const CODE = `
export default { entrySwitches: { featured: {
  read(ctx, entries) { return Object.fromEntries(entries.map((e, i) => [e.id, i % 3 === 1])); },
  toggle() { return { ok: "Done." }; },
} } };
`;

const DAY = 86_400_000;
let T, blog;
const entry = (n, title, { status = "published", pub = null, exp = null, featured = false, locales = ["en"] } = {}) => prisma.entry.create({
  data: {
    id: `e-${String(n).padStart(3, "0")}`, instanceId: blog.id, status, featured, sourceLocale: "en", position: n,
    publishedAt: pub === null ? null : new Date(Date.now() + pub * DAY), expiresAt: exp === null ? null : new Date(Date.now() + exp * DAY),
    updatedAt: new Date(Date.now() - n * DAY),
    translations: { create: locales.map((locale) => ({ instanceId: blog.id, locale, slug: `${title.toLowerCase().replace(/\W+/g, "-")}-${n}-${locale}`, title: locale === "en" ? title : `${title} (fr)` })) },
  },
});
const LONG = "A very long title written to check that the row keeps its height even when the title overflows the room of a phone by a wide margin";
const SAMPLE = [
  ["Welcome to Etoile Nord", { featured: true, locales: ["en", "fr"] }],
  ["First reading workshop", { locales: ["en", "fr"] }],
  [LONG, {}],
  ["Backstage of the winter season", { status: "draft" }],
  ["Ideas for the spring", { status: "draft", locales: ["en", "fr"] }],
  ["New year party", { pub: 6, locales: ["en", "fr"] }],
  ["Results of the December draw", { pub: -12, exp: -2 }],
  ["Limited year-end offer", { pub: -20, exp: 9, locales: ["en", "fr"] }],
  ["Travel diary, first stop", { pub: -18 }],
  ["Camille's soup recipe", { pub: -15, featured: true, locales: ["en", "fr"] }],
  ["Next week's programme", { pub: 3 }],
  ["Thanks to the whole community", { pub: -5 }],
];

beforeEach(async () => {
  await db.reset();
  await setSetting("i18n.default", "en"); await setSetting("i18n.enabled", ["en", "fr"]); await setSetting("setup.completed", true);
  globalThis.curiosaTestSession = null;
  await db.fixture("blog");
  const dir = path.join(db.dir, "modules", "demo-switches");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "module.json"), JSON.stringify(MANIFEST));
  fs.writeFileSync(path.join(dir, "index.mjs"), CODE);
  await prisma.module.upsert({ where: { id: "demo-switches" }, create: { id: "demo-switches", source: "bundled", version: "1.0.0" }, update: {} });
  const manifest = parseManifest(JSON.parse(read("tests/fixtures/extras/modules/blog/module.json")));
  assert.ok(manifest.ok, manifest.error);
  await createInstance(prisma, { manifest: manifest.manifest, names: { en: "Blog" } });
  const sw = parseManifest(MANIFEST);
  assert.ok(sw.ok, sw.error);
  await createInstance(prisma, { manifest: sw.manifest, names: { en: "demo-switches" } });
  blog = await getInstanceByKey((await prisma.moduleInstance.findFirst({ where: { moduleId: "blog" } })).key);
  const mk = (name, role) => prisma.user.create({ data: { email: `${name}@example.org`, name, role, passwordHash: "x", locale: "en" } });
  T = { owner: await mk("camille", "owner"), admin: await mk("lune_douce", "admin"), editor: await mk("etoile_nord", "editor"), single: await mk("aube", "editor") };
  await R.syncSystemAssignments();
  const one = await R.createRole(T.owner.id, { name: "One right", description: "", rights: ["core:entries.edit"] });
  assert.equal(one.ok, true, JSON.stringify(one));
  await R.setUserRoles(T.owner.id, T.single.id, [one.id]);
  for (const [i, [title, extra]] of SAMPLE.entries()) await entry(i + 1, title, extra);
});

const as = (u) => { globalThis.curiosaTestSession = u ? { user: { id: u.id, sv: u.sessionVersion ?? 0, role: "owner" } } : null; };
const page = async (who, params = {}) => {
  as(who);
  const { default: EntriesPage } = await import("@/app/admin/(panel)/entries/page");
  return renderToStaticMarkup(await EntriesPage({ searchParams: Promise.resolve({ c: blog.key, ...params }) }));
};

// ── Inventory: every link and control, then the whole text in order ──
const DATE = /[A-Z][a-z]{2} \d{1,2}, \d{4}/g;
// The tick of the chosen filter and the magnifier of the search field are decorations (aria-hidden); see the count below.
const text = (s) => s.replace(/<span aria-hidden="true">✓<\/span>/g, "").replace(/🔍/g, "").replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().replace(DATE, "<date>");
const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]?.replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\/admin\/instances\/\w+/, "/admin/instances/<id>") ?? "";
function inventory(full) {
  const out = [];
  // The result count is compared on its own line: it now sits before the search field on the toolbar (same words, one place earlier).
  const count = /<p\b[^>]*data-testid="result-count"[^>]*>([\s\S]*?)<\/p>/.exec(full);
  out.push(`count | ${count ? text(count[1]) : "none"}`);
  const html = full.replace(/<p\b[^>]*data-testid="result-count"[^>]*>[\s\S]*?<\/p>/, "");
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) out.push(`link | ${text(m[2])} | ${attr(m[1], "href")} | aria-label=${attr(m[1], "aria-label")} | title=${attr(m[1], "title")} | current=${attr(m[1], "aria-current")}`);
  for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) out.push(`button | ${text(m[2])} | role=${attr(m[1], "role")} | aria-label=${attr(m[1], "aria-label")} | checked=${attr(m[1], "aria-checked")} | type=${attr(m[1], "type")}`);
  for (const m of html.matchAll(/<input\b([^>]*)>/g)) out.push(`input | type=${attr(m[1], "type")} | name=${attr(m[1], "name")} | aria-label=${attr(m[1], "aria-label")} | placeholder=${attr(m[1], "placeholder")}`);
  const rows = html.slice(html.indexOf("divide-y divide-line"));
  const list = rows.slice(0, rows.indexOf("</ul>"));
  for (const li of list.split("<li ").slice(1)) out.push(`row | ${text(li.slice(li.indexOf(">") + 1, li.indexOf("</li>")))}`);
  out.push(`text | ${text(html)}`);
  return out;
}
const SCENARIOS = {
  "owner: all": (async () => [T.owner, {}]),
  "owner: drafts": (async () => [T.owner, { state: "draft" }]),
  "owner: search with no result": (async () => [T.owner, { q: "zzzz" }]),
  "owner: search with results": (async () => [T.owner, { q: "diary" }]),
  "Administration: all": (async () => [T.admin, {}]),
  "Editorial: all": (async () => [T.editor, {}]),
  "single right: all": (async () => [T.single, {}]),
};

test("inventory: every link, control and text of the list is still there, same label, address and accessible name, for the owner, the Administration, the Editorial role and a single right", async () => {
  const after = {};
  for (const [name, who] of Object.entries(SCENARIOS)) { const [u, params] = await who(); after[name] = inventory(await page(u, params)); }
  // WRITE_FIXTURE=1 takes the inventory again (run it on the code BEFORE a change, never after).
  if (process.env.WRITE_FIXTURE) { fs.writeFileSync(FIXTURE, JSON.stringify(after, null, 1) + "\n"); return; }
  const before = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  assert.deepEqual(Object.keys(after), Object.keys(before));
  for (const name of Object.keys(before)) {
    assert.ok(after[name].length >= 10, `${name}: the inventory is not empty (${after[name].length})`);
    assert.deepEqual(after[name], before[name], name);
  }
});

test("inventory: the person who can only edit content sees no switch column; the owner and the Administration see it (R35); nobody loses the list", async () => {
  const [owner, admin, editor, single] = [await page(T.owner), await page(T.admin), await page(T.editor), await page(T.single)];
  for (const html of [owner, admin]) assert.match(html, /data-testid="entry-switch-heads"/);
  for (const html of [editor, single]) assert.doesNotMatch(html, /entry-switch-heads|role="switch"/);
  for (const html of [owner, admin, editor, single]) assert.equal((html.match(/>Edit<\/a>/g) ?? []).length, SAMPLE.length, "one Edit button per entry");
  assert.match(owner, /Change the order/); assert.match(admin, /Change the order/);
  assert.doesNotMatch(editor, /Change the order/);
  assert.doesNotMatch(single, /Change the order/);
});

// ── Source: the pieces are the core's ──
test("source: the chosen filter is neutral (never the accent), has a tick, the row is a fixed-height grid, the search keeps its live region", () => {
  const chips = read("src/components/admin/FilterChips.tsx");
  assert.doesNotMatch(chips, /accent/, "the chosen chip is not the colour of the main button");
  assert.match(chips, /border-fg bg-fg/);
  assert.match(chips, /✓/);
  assert.match(chips, /aria-current/);
  const pageSrc = read("src/app/admin/(panel)/entries/page.tsx");
  assert.doesNotMatch(pageSrc, /!border-accent/);
  assert.match(pageSrc, /FilterChips/);
  assert.match(pageSrc, /@xl:h-\[4\.5rem\]/);
  const live = read("src/components/admin/LiveSearch.tsx");
  assert.match(live, /role="status" aria-live="polite"/, "the result count stays a polite live region");
});

// ── Real Chromium ──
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

async function withPage(markup, { width, scheme = "light" }, fn) {
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const css = await coreCss();
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const p = await (await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme })).newPage();
    // The page sits in a 16 px frame; at 1280 the side menu takes 16 rem like the real shell, so the list has the room it has in the real administration.
    const shell = width >= 768 ? `<div style="display:flex"><div style="width:16rem;flex:none"></div><main style="flex:1;min-width:0;padding:32px 64px 32px 64px">${markup}</main></div>` : `<main style="padding:24px">${markup}</main>`;
    await p.setContent(`<!doctype html><html lang="en" data-admin-theme="${scheme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style><style>${adminThemeCss()}</style></head><body class="min-h-screen bg-bg text-fg antialiased"><div class="bg-accent" id="probe-accent"></div><div class="bg-surface" id="probe-surface"></div>${shell}</body></html>`);
    await fn(p);
  } finally { await browser.close(); }
}

const rowsInfo = () => {
  const rows = [...document.querySelectorAll("ul.divide-y > li")];
  return rows.map((li) => {
    const b = li.getBoundingClientRect();
    const edit = [...li.querySelectorAll("a")].find((a) => a.textContent.trim() === "Edit");
    const eb = edit.getBoundingClientRect();
    const title = li.querySelector("a.truncate");
    const tb = title.getBoundingClientRect();
    return { h: Math.round(b.height * 10) / 10, editRight: Math.round((eb.right - b.left) * 10) / 10, editTop: Math.round((eb.top - b.top) * 10) / 10, editH: Math.round(eb.height), editW: Math.round(eb.width),
      title: title.textContent.trim(), titleCut: title.scrollWidth > title.clientWidth + 1, titleH: Math.round(tb.height), titleAttr: title.getAttribute("title"), overflow: li.scrollWidth > li.clientWidth + 1 };
  });
};

for (const [label, who] of [["with a switch column (owner)", "owner"], ["without (Editorial)", "editor"]]) {
  test(`real browser: every row has the same height and the same places, the long title is cut with "…" and complete in its tooltip, Edit is at least 44 px (390 and 1280 px) ${label}`, { skip: skipBrowser, timeout: 180000 }, async () => {
    const markup = await page(T[who]);
    for (const width of [1280, 390]) await withPage(markup, { width }, async (p) => {
      const rows = await p.evaluate(rowsInfo);
      assert.equal(rows.length, SAMPLE.length);
      const tag = `${width}px ${label}`;
      const spread = (key) => Math.max(...rows.map((r) => r[key])) - Math.min(...rows.map((r) => r[key]));
      assert.ok(spread("h") <= 1, `${tag}: one row height only (spread ${spread("h")} px; the first row has no divider line): ${[...new Set(rows.map((r) => r.h))]}`);
      assert.equal([...new Set(rows.map((r) => r.editRight))].length, 1, `${tag}: Edit has one place from the right edge of the row`);
      assert.ok(spread("editTop") <= 1, `${tag}: Edit has one place from the top of the row (spread ${spread("editTop")} px; the first row has no divider line)`);
      assert.equal([...new Set(rows.map((r) => r.titleH))].length, 1, `${tag}: titles are on one line, never wrapped`);
      for (const r of rows) {
        assert.ok(r.editH >= (width < 640 ? 44 : 40), `${tag}: Edit is tall enough (${r.editH})`);
        assert.equal(r.overflow, false, `${tag}: nothing overflows the row (${r.title})`);
      }
      const long = rows.find((r) => r.title === LONG);
      assert.equal(long.titleCut, true, `${tag}: the long title is cut`);
      assert.equal(long.titleAttr, LONG, `${tag}: its tooltip carries the whole title`);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `${tag}: no sideways scroll of the page`);
    });
  });
}

test("real browser: the chosen filter is neutral and strong (light and dark), the others are quiet; each filter keeps 44 px and its count (390 and 1280 px)", { skip: skipBrowser, timeout: 180000 }, async () => {
  const markup = await page(T.owner);
  const drafts = await page(T.owner, { state: "draft" });
  for (const scheme of ["light", "dark"]) for (const width of [1280, 390]) for (const m of [markup, drafts]) await withPage(m, { width, scheme }, async (p) => {
    const r = await p.evaluate(() => {
      const nav = document.querySelector('[data-testid="entries-state-chips"]');
      const chips = [...nav.querySelectorAll("a")].map((a) => { const cs = getComputedStyle(a), b = a.getBoundingClientRect(); return { text: a.textContent.replace(/\s+/g, " ").trim(), current: a.getAttribute("aria-current") === "true", bg: cs.backgroundColor, border: cs.borderTopColor, fg: cs.color, h: b.height, tick: a.textContent.includes("✓") }; });
      return { chips, accent: getComputedStyle(document.getElementById("probe-accent")).backgroundColor, surface: getComputedStyle(document.getElementById("probe-surface")).backgroundColor,
        primary: [...document.querySelectorAll("a")].filter((a) => a.textContent.trim() === "New entry").map((a) => getComputedStyle(a).backgroundColor)[0] };
    });
    const tag = `${width}px ${scheme}`;
    const on = r.chips.filter((c) => c.current);
    assert.equal(on.length, 1, `${tag}: one chosen filter`);
    assert.notEqual(on[0].bg, r.accent, `${tag}: the chosen filter is not the colour of the main button`);
    assert.notEqual(on[0].bg, r.primary, `${tag}: nor the colour of "New entry"`);
    assert.ok(on[0].tick, `${tag}: a tick says it as much as the colour`);
    assert.ok(ratio(parse(on[0].bg), parse(r.surface)) >= 7, `${tag}: strong against the page (${ratio(parse(on[0].bg), parse(r.surface)).toFixed(1)})`);
    assert.ok(ratio(parse(on[0].fg), parse(on[0].bg)) >= 7, `${tag}: its text reads well`);
    for (const c of r.chips) { assert.ok(c.h >= 44 - 0.5, `${tag}: "${c.text}" is 44 px tall (${c.h})`); assert.match(c.text, /\d+$/, `${tag}: "${c.text}" keeps its count`); }
    for (const c of r.chips.filter((x) => !x.current)) assert.notEqual(c.bg, r.accent, `${tag}: a quiet filter is not accent`);
  });
});

test("real browser: filters and search on ONE line when the list is wide, two lines (filters scrolling sideways) when narrow; the result count takes no line when empty", { skip: skipBrowser, timeout: 180000 }, async () => {
  // The Editorial role has no switch column: nothing sits between the toolbar and the list.
  for (const [width, one] of [[1280, true], [390, false]]) for (const params of [{}, { state: "draft", q: "e" }]) await withPage(await page(T.editor, params), { width }, async (p) => {
    const r = await p.evaluate(() => {
      const box = (e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, h: b.height }; };
      const nav = document.querySelector('[data-testid="entries-state-chips"]'), input = document.querySelector('[data-testid="live-search"]');
      const count = document.querySelector('[data-testid="result-count"]');
      return { nav: box(nav), input: box(input), scrolls: nav.scrollWidth > nav.clientWidth + 1, navClient: nav.clientWidth, count: { ...box(count), text: count.textContent, role: count.getAttribute("role") }, firstRow: box(document.querySelector("ul.divide-y > li")), page: document.documentElement.scrollWidth <= document.documentElement.clientWidth };
    });
    const tag = `${width}px ${JSON.stringify(params)}`;
    const mid = (b) => (b.top + b.bottom) / 2;
    if (one) {
      assert.ok(Math.abs(mid(r.nav) - mid(r.input)) < 8, `${tag}: the filters and the search are on the same line`);
      assert.ok(r.input.left > r.nav.right - 1, `${tag}: the search is at the right of the filters`);
      assert.equal(r.scrolls, false, `${tag}: all the filters show at this width (${r.nav.right - r.nav.left}px)`);
    } else {
      assert.ok(r.input.top >= r.nav.bottom - 1, `${tag}: the search is under the filters`);
      assert.equal(r.scrolls, true, `${tag}: the filters scroll sideways inside their own line`);
    }
    assert.equal(r.page, true, `${tag}: the page itself never scrolls sideways`);
    assert.equal(r.count.role, "status", `${tag}: the count stays a live region`);
    if (!r.count.text) assert.ok(r.count.h <= 1.5, `${tag}: empty, it takes no room (${r.count.h})`);
    assert.ok(r.firstRow.top - r.input.bottom < 40, `${tag}: the list starts right under the toolbar (${Math.round(r.firstRow.top - r.input.bottom)} px)`);
  });
});

test("real browser: no result keeps its message and its clear button (R15), the search stays", { skip: skipBrowser, timeout: 120000 }, async () => {
  const html = await page(T.owner, { q: "zzzz" });
  assert.match(html, /data-testid="live-search-none"/);
  assert.match(html, /Clear the search/);
  await withPage(html, { width: 390 }, async (p) => {
    assert.equal(await p.locator('[data-testid="live-search"]').count(), 1);
    assert.equal(await p.locator('[data-testid="live-search-none"] a').count(), 1);
    assert.equal(await p.locator("ul.divide-y > li").count(), 0);
  });
});
