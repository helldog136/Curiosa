// Visual hierarchy audit, item E: the sidebar of the administration.
//  m1. ONE visible field: « Go to… » stays the wide control of the row, the settings and content search is an icon button (44 px) at the end of the same row that opens into the
//      field in place (focus in it); Escape, or a click away while it is empty, folds it back and gives the focus to the icon. Same results, same keys, same names.
//  m2. The four rows of the pinned account block (My account, View site, Report a bug, Sign out) share ONE quiet look; sign-out was the only boxed control.
// NOTHING IS LOST: the inventory of the block (labels, destinations, the form of the sign-out) is compared with the one taken from the code before the change.
// The real-browser part draws the real core CSS (Tailwind) and the real components (transpiled, no bundler) in Chromium at 1280 and 390 px; it is skipped, with its reason, when there is no Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const en = JSON.parse(read("src/locales/en.json"));
const fr = JSON.parse(read("src/locales/fr.json"));
const nodeRequire = createRequire(path.join(ROOT, "package.json"));

// ── A tiny module loader: the REAL component files, transpiled, for Node (server render) and for the browser page (client render). No bundler, no dependency. ──
const SRC_EXT = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];
const resolveSrc = (from, spec) => {
  const base = spec.startsWith("@/") ? path.join(ROOT, "src", spec.slice(2)) : path.resolve(path.dirname(from), spec);
  for (const e of SRC_EXT) { const f = base + e; if (fs.existsSync(f) && fs.statSync(f).isFile()) return f; }
  throw new Error(`cannot resolve ${spec} from ${from}`);
};
/** @returns Map<absolute file, { code, deps: Map<spec, absolute file | "ext:<name>"> }> reachable from the entries. */
function graph(entries) {
  const out = new Map();
  const visit = (file) => {
    if (out.has(file)) return;
    const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const deps = new Map();
    out.set(file, { code, deps });
    for (const m of code.matchAll(/require\("([^"]+)"\)/g)) {
      const spec = m[1];
      if (spec.startsWith(".") || spec.startsWith("@/")) { const f = resolveSrc(file, spec); deps.set(spec, f); visit(f); } else deps.set(spec, `ext:${spec}`);
    }
  };
  for (const e of entries) visit(path.join(ROOT, e));
  return out;
}
const ENTRIES = ["src/components/admin/MobileMenu.tsx", "src/components/admin/SettingsSearch.tsx", "src/components/admin/CommandPalette.tsx", "src/components/admin/AccountFooter.tsx", "src/components/admin/NavLink.tsx", "src/core/adminSidebar.ts"]
  .filter((f) => fs.existsSync(path.join(ROOT, f)));
const G = graph(ENTRIES);

// Server render: load the graph in Node. `next/navigation` is stubbed (the sidebar only needs the current path and a router).
const NEXT_NAV = { usePathname: () => "/admin/users", useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push() {} }) };
const loaded = new Map();
function load(file) {
  if (loaded.has(file)) return loaded.get(file).exports;
  const { code, deps } = G.get(file);
  const mod = { exports: {} };
  loaded.set(file, mod);
  const req = (spec) => { const d = deps.get(spec); if (d.startsWith("ext:")) return spec === "next/navigation" ? NEXT_NAV : nodeRequire(spec); return load(d); };
  new Function("module", "exports", "require", code)(mod, mod.exports, req);
  return mod.exports;
}
const comp = (f) => load(path.join(ROOT, f));
const React = nodeRequire("react");
const { renderToStaticMarkup } = nodeRequire("react-dom/server");
const h = React.createElement;

// ── The sidebar as the layout builds it: invented labels and entries, the real strings of the language file ──
const { ACCOUNT_LINKS } = comp("src/core/adminSidebar.ts");
const T = (k) => en[k];
const PALETTE_LABELS = { open: T("palette.open"), shortcut: T("palette.shortcut"), search: T("palette.search"), example: T("palette.example"), results: T("palette.results"), groups: { pages: T("palette.group.pages"), modules: T("palette.group.modules") }, none: T("palette.none"), clear: T("palette.clear"), count: T("palette.count"), close: T("modal.close"), leave: T("moduleTabs.leaveConfirm") };
const SEARCH_LABELS = { placeholder: T("settingsSearch.placeholder"), label: T("settingsSearch.label"), none: T("settingsSearch.none"), clear: T("settingsSearch.clear"), count: T("settingsSearch.count").replace("{n}", "{n}"), moduleAll: T("settingsSearch.moduleAll"), moduleLabel: T("settingsSearch.moduleLabel"), advanced: T("settingsSearch.advanced"), modified: T("settingsSearch.modified"), all: T("settingsSearch.all"), filters: T("settingsSearch.filters"), seeAll: T("settingsSearch.seeAll"), setting: T("settingsSearch.setting"), section: T("settingsSearch.section"), empty: T("settingsSearch.empty"), loading: T("settingsSearch.loading"), failed: T("settingsSearch.failed"), more: T("search.more").replace("{n}", "{n}") };
const PALETTE_ITEMS = [
  { id: "core:dashboard", label: "Dashboard", href: "/admin", group: "pages" },
  { id: "core:users", label: "Team", href: "/admin/users", group: "pages" },
  { id: "module:i-1", label: "Alerts", context: "Live", href: "/admin/live/alerts", group: "modules" },
];
const BUG_URL = "https://example.test/report?from=admin";

/** The links of the account block, drawn like the layout does (compact NavLink rows). */
function accountLinks() {
  const { NavLink } = comp("src/components/admin/NavLink.tsx");
  return ACCOUNT_LINKS.map((l) => h(NavLink, { key: l.id, href: l.href, also: [...l.also], icon: l.icon, compact: true, ...(l.external ? { external: true, newTabLabel: T("nav.newTab") } : {}) }, T(l.label)));
}
function footerElement(signOutAction = async () => {}) {
  const { AccountFooter } = comp("src/components/admin/AccountFooter.tsx");
  return h(AccountFooter, { label: T("nav.account"), initial: "C", name: "Camille", role: T("role.admin"), links: accountLinks(), bug: { href: BUG_URL, label: T("bugReport.link"), title: T("bugReport.help"), newTab: T("nav.newTab") }, signOut: { action: signOutAction, label: T("nav.logout"), pendingLabel: T("progress.signingOut") } });
}
function sidebarElement(signOutAction) {
  const { MobileMenu } = comp("src/components/admin/MobileMenu.tsx");
  const { CommandPalette } = comp("src/components/admin/CommandPalette.tsx");
  const { SettingsSearch } = comp("src/components/admin/SettingsSearch.tsx");
  const { NavLink } = comp("src/components/admin/NavLink.tsx");
  return h(MobileMenu, {
    menuLabel: T("nav.menu"),
    brand: h("a", { href: "/admin", className: "flex min-w-0 flex-col px-3 leading-tight" }, h("span", { className: "truncate text-lg font-bold" }, "Etoile Nord"), h("span", { className: "text-xs text-muted" }, T("nav.adminTagline"))),
    action: h(CommandPalette, { items: PALETTE_ITEMS, labels: PALETTE_LABELS }),
    search: h(SettingsSearch, { variant: "menu", labels: SEARCH_LABELS, endpoint: "/api/admin/settings-search", contentEndpoint: "/api/admin/content-search", advancedMode: false }),
    footer: footerElement(signOutAction),
  }, h("nav", { "aria-label": T("nav.adminLabel"), className: "pt-2" }, ["Dashboard", "Pages", "Team", "Roles", "Backups"].map((n, i) => h(NavLink, { key: n, href: `/admin/${n.toLowerCase()}`, exact: i === 0 }, n))));
}
const unesc = (s) => s.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
const strip = (s) => unesc(s.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

/** Every link, button and form of a piece of markup: [kind, label, destination]. */
function inventory(markup) {
  const out = [];
  for (const m of markup.matchAll(/<a [^>]*?href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) out.push(`link | ${strip(m[2])} | ${unesc(m[1])}`);
  for (const m of markup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const type = /type="(\w+)"/.exec(m[1])?.[1] ?? "submit";
    // The status line a PendingButton keeps next to its button (empty at rest) is not a control.
    out.push(`button | ${strip(m[2].replace(/aria-hidden="true"[^>]*>(.*?)<\/span>/g, (x) => (/invisible/.test(x) ? "" : x)))} | ${type}`);
  }
  out.push(`forms | ${(markup.match(/<form\b/g) ?? []).length} |`);
  return out;
}
const footerMarkup = () => renderToStaticMarkup(footerElement());

// ── (a) Inventory ──
const BEFORE = JSON.parse(read("tests/fixtures/sidebar-footer-before.json"));

test("inventory (a): every link and button of the account block is still there: same label, same destination, the sign-out still a submit button in its own form", () => {
  const after = inventory(footerMarkup());
  assert.deepEqual(after, BEFORE, "no entry lost, none added, same order: only the look of the four rows changed");
  assert.ok(after.some((l) => l === "link | My account | /admin/account"));
  assert.ok(after.some((l) => l === `link | View site (opens in a new tab) | /`));
  assert.ok(after.some((l) => l.startsWith("link | Report a bug") && l.endsWith(BUG_URL)));
  assert.ok(after.includes("button | Sign out | submit"));
});

test("inventory (a): the sign-out keeps its server action and its waiting label; the destinations and the account label are the same words in both languages", () => {
  const layout = read("src/app/admin/(panel)/layout.tsx");
  assert.match(layout, /action: async \(\) => \{\s*"use server";\s*await signOut\(\{ redirectTo: LOGIN_HREF \}\);\s*\}/, "the same inline server action: signOut then the login page");
  assert.match(layout, /pendingLabel: t\("progress\.signingOut"\)/);
  assert.match(layout, /label: t\("nav\.logout"\)/);
  const foot = read("src/components/admin/AccountFooter.tsx");
  assert.match(foot, /<form action=\{signOut\.action\}>\s*<PendingButton variant="row" pendingLabel=\{signOut\.pendingLabel\}>\{signOut\.label\}<\/PendingButton>\s*<\/form>/);
  assert.match(foot, /grid grid-cols-2/, "the 2 × 2 grid stays");
  assert.equal((foot.match(/<BugReportLink/g) ?? []).length, 1);
  for (const k of ["nav.logout", "progress.signingOut", "nav.myAccount", "nav.viewSite", "bugReport.link", "nav.account", "settingsSearch.label"]) assert.ok(en[k] && fr[k], `${k} exists in both languages`);
});

// ── (b) One visible field ──
test("rendered sidebar (b): one visible field at rest: « Go to… » is a button, the search is an icon button with its name; nothing else takes an input", () => {
  const html = renderToStaticMarkup(sidebarElement());
  const inputs = [...html.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]).filter((i) => !/type="hidden"/.test(i));
  assert.deepEqual(inputs, [], "no field is drawn until the search is asked for");
  assert.match(html, /<button[^>]*data-testid="palette-open"/, "« Go to… » is a button, not a field");
  const icon = html.match(/<button[^>]*data-testid="settings-search-open"[^>]*>/)?.[0] ?? "";
  assert.ok(icon, "the search icon exists");
  assert.match(icon, /aria-label="Search settings and content"/, "it keeps the name of the old field");
  assert.match(icon, /title="Search settings and content"/);
  assert.match(icon, /type="button"/);
  assert.match(icon, /size-11/, "44 px square");
  // Same row, « Go to… » first (the Tab order follows the picture).
  const row = html.match(/data-testid="admin-sidebar-action">([\s\S]*?)<div id="admin-nav"/)?.[1] ?? "";
  assert.ok(row.indexOf('data-testid="palette-open"') >= 0 && row.indexOf('data-testid="palette-open"') < row.indexOf('data-testid="settings-search-open"'), "palette, then the icon, in the same row");
  assert.doesNotMatch(html.slice(html.indexOf('id="admin-nav"')), /settings-search/, "the search no longer sits in the menu sheet, above the links");
  assert.doesNotMatch(html, /🔍/, "the field (and its emoji) is not drawn while folded");
});

test("source (b): the field keeps every behaviour of the old box: endpoints, results, keys, announcements; the page variant is untouched", () => {
  const s = read("src/components/admin/SettingsSearch.tsx");
  for (const keep of ['role={page ? undefined : "combobox"}', 'aria-activedescendant', 'aria-controls={page ? undefined : listId}', 'role="listbox"', 'role="status"', "ArrowDown", "ArrowUp", 'e.key === "Enter"', "searchHref(query.trim())", "contentEndpoint", "await fetch(endpoint", "labels.seeAll", 'e.key === "/"']) assert.ok(s.includes(keep), keep);
  assert.match(s, /const \[unfolded, setUnfolded\] = useState\(page\)/, "the page variant is always unfolded");
  assert.match(s, /if \(page\) return;[\s\S]*Escape/, "the page variant never handles Escape");
});

// ── real Chromium ──
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: real render not tried";

/** The page: the core CSS, the real components client-rendered with React's production build, and a router that records where it was sent. */
async function browserPage() {
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const css = await coreCss();
  const nm = (p) => read(path.join("node_modules", p));
  const defs = {
    "ext:react": nm("react/cjs/react.production.js"), "ext:react/jsx-runtime": nm("react/cjs/react-jsx-runtime.production.js"), "ext:react-dom": nm("react-dom/cjs/react-dom.production.js"),
    "ext:react-dom/client": nm("react-dom/cjs/react-dom-client.production.js"), "ext:scheduler": nm("scheduler/cjs/scheduler.production.js"),
    "ext:next/navigation": "exports.useRouter = () => ({ push: (h) => window.pushed.push(h) }); exports.usePathname = () => '/admin/users'; exports.useSearchParams = () => new URLSearchParams();",
  };
  const links = {};
  for (const [file, { code, deps }] of G) { defs[file] = code; links[file] = Object.fromEntries(deps); }
  const table = Object.entries(defs).map(([k, src]) => `${JSON.stringify(k)}: function (module, exports, require, process) {\n${src}\n}`).join(",\n");
  const abs = (f) => JSON.stringify(path.join(ROOT, f));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body class="bg-bg text-fg">
<div class="flex min-h-screen flex-col"><div class="flex flex-1 flex-col md:flex-row"><div id="root" class="contents"></div><main class="min-w-0 flex-1 p-6 md:p-10"><button id="elsewhere" class="rounded border p-2">Elsewhere</button><p>Page content</p></main></div></div>
<script>
  const defs = {${table}};
  const links = ${JSON.stringify(links)};
  const cache = {};
  const process = { env: { NODE_ENV: "production" } };
  function load(id) {
    if (cache[id]) return cache[id].exports;
    const module = { exports: {} };
    cache[id] = module;
    const req = (spec) => load(id.startsWith("ext:") ? "ext:" + spec : links[id][spec]);
    defs[id](module, module.exports, req, process);
    return module.exports;
  }
  const React = load("ext:react");
  const { createRoot } = load("ext:react-dom/client");
  const comp = (f) => load(f);
  window.pushed = [];
  window.signedOut = 0;
  window.mountSidebar = (cfg) => {
    const h = React.createElement;
    const { MobileMenu } = comp(${abs("src/components/admin/MobileMenu.tsx")});
    const { CommandPalette } = comp(${abs("src/components/admin/CommandPalette.tsx")});
    const { SettingsSearch } = comp(${abs("src/components/admin/SettingsSearch.tsx")});
    const { NavLink } = comp(${abs("src/components/admin/NavLink.tsx")});
    const { AccountFooter } = comp(${abs("src/components/admin/AccountFooter.tsx")});
    const { ACCOUNT_LINKS } = comp(${abs("src/core/adminSidebar.ts")});
    const T = cfg.t;
    const links = ACCOUNT_LINKS.map((l) => h(NavLink, { key: l.id, href: l.href, also: [...l.also], icon: l.icon, compact: true, ...(l.external ? { external: true, newTabLabel: T["nav.newTab"] } : {}) }, T[l.label]));
    createRoot(document.getElementById("root")).render(h(MobileMenu, {
      menuLabel: T["nav.menu"],
      brand: h("a", { href: "/admin", className: "flex min-w-0 flex-col px-3 leading-tight" }, h("span", { className: "truncate text-lg font-bold" }, "Etoile Nord"), h("span", { className: "text-xs text-muted" }, T["nav.adminTagline"])),
      action: h(CommandPalette, { items: cfg.items, labels: cfg.paletteLabels }),
      search: h(SettingsSearch, { variant: "menu", labels: cfg.searchLabels, endpoint: "/api/admin/settings-search", contentEndpoint: "/api/admin/content-search", advancedMode: false }),
      footer: h(AccountFooter, { label: T["nav.account"], initial: "C", name: "Camille", role: T["role.admin"], links, bug: { href: cfg.bug, label: T["bugReport.link"], title: T["bugReport.help"], newTab: T["nav.newTab"] }, signOut: { action: async () => { window.signedOut++; await new Promise((r) => setTimeout(r, 400)); }, label: T["nav.logout"], pendingLabel: T["progress.signingOut"] } }),
    }, h("nav", { "aria-label": T["nav.adminLabel"], className: "pt-2" }, ["Dashboard", "Pages", "Team", "Roles", "Backups"].map((n, i) => h(NavLink, { key: n, href: "/admin/" + n.toLowerCase(), exact: i === 0 }, n)))));
  };
  window.ready = true;
</script></body></html>`;
}
const SETTINGS_ENTRIES = [
  { id: "s1", kind: "setting", title: "Alert sound", sectionTitle: "Alerts", moduleId: "core", moduleName: "Alerts", breadcrumb: "Live › Alerts", place: "live.alerts", href: "/admin/live/alerts#alerts", advanced: false, modified: false },
  { id: "s2", kind: "setting", title: "Alert volume", sectionTitle: "Alerts", moduleId: "core", moduleName: "Alerts", breadcrumb: "Live › Alerts", place: "live.alerts", href: "/admin/live/alerts#volume", advanced: false, modified: false },
  { id: "s3", kind: "section", title: "Alert templates", sectionTitle: "Alert templates", moduleId: "core", moduleName: "Alerts", breadcrumb: "Live › Alerts", place: "live.alerts", href: "/admin/live/alerts#templates", advanced: false, modified: false },
];
const CONTENT_ENTRIES = [{ id: "c1", kind: "entry", title: "Alert rules for the new season", sectionTitle: "Pages", moduleId: "pages", moduleName: "Pages", breadcrumb: "Content › Pages", place: "content.pages", href: "/admin/instances/i-pages/entries/e1", advanced: false, modified: false }];

async function open(browser, width, height = 800) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const body = await browserPage();
  await page.route("http://sidebar.test/**", (route) => {
    const url = route.request().url();
    if (url.includes("/api/admin/settings-search")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ entries: SETTINGS_ENTRIES }) });
    if (url.includes("/api/admin/content-search")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ entries: CONTENT_ENTRIES }) });
    return route.fulfill({ contentType: "text/html", body });
  });
  await page.goto("http://sidebar.test/admin/users");
  await page.waitForFunction(() => window.ready === true);
  await page.evaluate(([t, items, paletteLabels, searchLabels, bug]) => window.mountSidebar({ t, items, paletteLabels, searchLabels, bug }), [en, PALETTE_ITEMS, PALETTE_LABELS, SEARCH_LABELS, BUG_URL]);
  await page.waitForSelector('[data-testid="palette-open"]');
  return { page, errors, close: () => ctx.close() };
}
const box = (page, sel) => page.locator(sel).first().evaluate((e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; });
const active = (page) => page.evaluate(() => document.activeElement?.getAttribute("data-testid") || document.activeElement?.tagName.toLowerCase());
const visibleFields = (page) => page.evaluate(() => [...document.querySelectorAll("input")].filter((i) => i.type !== "hidden" && i.checkVisibility()).length);

test("real browser (c): Tab reaches the icon, Enter unfolds the field with the focus in it, Escape folds it and gives the focus back; targets of 44 px; one field; no sideways scroll (1280 and 390 px)", { skip: skipBrowser, timeout: 180000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const width of [1280, 390]) {
      const { page, errors, close } = await open(browser, width);
      const label = `${width}px`;
      const noScroll = async (what) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${label}: no sideways scroll ${what}`);
      assert.equal(await visibleFields(page), 0, `${label}: no field at rest (one control per row: the button and the icon)`);
      const row0 = await box(page, '[data-testid="admin-sidebar-action"]');
      const palette0 = await box(page, '[data-testid="palette-open"]');
      const icon0 = await box(page, '[data-testid="settings-search-open"]');
      assert.ok(icon0.w >= 44 && icon0.h >= 44, `${label}: the icon is a 44 px target (${icon0.w} x ${icon0.h})`);
      assert.ok(palette0.h >= 44, `${label}: « Go to… » stays 44 px tall`);
      assert.ok(Math.abs(palette0.y - icon0.y) < 1 && palette0.r < icon0.x, `${label}: same row, « Go to… » first`);
      await noScroll("at rest");

      // Keyboard: Tab from « Go to… » reaches the icon; Enter unfolds the field, the focus is in it.
      await page.locator('[data-testid="palette-open"]').focus();
      await page.keyboard.press("Tab");
      assert.equal(await active(page), "settings-search-open", `${label}: Tab goes from « Go to… » to the search icon`);
      await page.keyboard.press("Enter");
      await page.waitForSelector("[data-testid=settings-search]");
      assert.equal(await active(page), "settings-search", `${label}: the field has the focus`);
      assert.equal(await visibleFields(page), 1, `${label}: ONE visible field once unfolded`);
      const input = await box(page, "[data-testid=settings-search]");
      assert.ok(input.h >= 44, `${label}: the field is a 44 px target (${input.h})`);
      const row1 = await box(page, '[data-testid="admin-sidebar-action"]');
      assert.ok(Math.abs(row1.h - row0.h) < 1, `${label}: the row does not grow (${row0.h} → ${row1.h})`);
      const palette1 = await box(page, '[data-testid="palette-open"]');
      assert.ok(palette1.w >= 44 && palette1.h >= 44, `${label}: « Go to… » shrinks to a 44 px icon, still a target (${palette1.w} x ${palette1.h})`);
      assert.equal(await page.getByRole("button", { name: "Go to…" }).count(), 1, `${label}: and keeps its name for screen readers`);
      assert.ok(input.r <= row1.r + 1 && input.x >= row1.x - 1, `${label}: the field stays inside the row`);
      await noScroll("with the field");

      // The behaviour of the search is the old one: results while typing, arrows, Enter, the content answer, the link to the full page.
      await page.keyboard.type("alert");
      await page.waitForSelector("[data-testid=settings-result]");
      assert.ok((await page.locator("[data-testid=settings-result]").count()) >= 3, `${label}: settings results while typing`);
      await page.waitForFunction(() => document.querySelectorAll("[data-testid=settings-result]").length >= 4);
      assert.equal(await page.getByRole("listbox").count(), 1);
      const list = await box(page, "[role=listbox]");
      assert.ok(list.x >= 0 && list.r <= width, `${label}: the results stay inside the screen (${Math.round(list.x)}..${Math.round(list.r)})`);
      const drop = await page.locator("[role=listbox]").evaluate((l) => { const b = l.parentElement.getBoundingClientRect(); return { x: b.x, r: b.right, w: b.width }; });
      const rowBox = await box(page, '[data-testid="admin-sidebar-action"] > div');
      assert.ok(Math.abs(drop.w - rowBox.w) <= 1 && drop.x >= 0 && drop.r <= width, `${label}: the results are as wide as the row (${rowBox.w}), not as the box (${drop.w})`);
      assert.equal(await page.evaluate(() => { const l = document.querySelector("[role=listbox]").getBoundingClientRect(); const e = document.elementFromPoint(l.x + l.width / 2, l.y + 10); return !!e?.closest("[role=listbox]"); }), true, `${label}: the results are on top of the menu`);
      const firstHref = await page.locator("[data-testid=settings-result]").first().getAttribute("href");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      assert.deepEqual(await page.evaluate(() => window.pushed), [firstHref], `${label}: arrow + Enter opens the result`);
      // The clear button is a 44 px target too.
      const clear = await box(page, `button[aria-label="${en["settingsSearch.clear"]}"]`);
      assert.ok(clear.w >= 44 && clear.h >= 44, `${label}: « Clear » is a 44 px target (${clear.w} x ${clear.h})`);

      // Escape: the list first (the field stays), then the field. The focus goes back to the icon.
      await page.keyboard.press("Escape");
      assert.equal(await page.getByRole("listbox").count(), 0, `${label}: the first Escape closes the list`);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("[data-testid=settings-search]").count(), 0, `${label}: the next Escape folds the field`);
      assert.equal(await active(page), "settings-search-open", `${label}: the focus is back on the icon`);
      assert.equal(await visibleFields(page), 0);
      assert.equal((await box(page, '[data-testid="palette-open"]')).w, palette0.w, `${label}: « Go to… » is wide again`);

      // Empty field: ONE Escape folds it.
      await page.keyboard.press("Enter");
      await page.waitForSelector("[data-testid=settings-search]");
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("[data-testid=settings-search]").count(), 0, `${label}: an empty field folds at once`);
      assert.equal(await active(page), "settings-search-open", `${label}: focus on the icon`);

      // Click on the icon (mouse): same; a click elsewhere folds an EMPTY field and keeps the focus where the click went; a field with text stays.
      await page.locator("[data-testid=settings-search-open]").click();
      await page.waitForSelector("[data-testid=settings-search]");
      assert.equal(await active(page), "settings-search", `${label}: a click also gives the focus to the field`);
      await page.locator("#elsewhere").click();
      await page.waitForFunction(() => !document.querySelector("[data-testid=settings-search]"));
      assert.equal(await page.evaluate(() => document.activeElement?.id), "elsewhere", `${label}: the focus stays where the click went`);
      await page.locator("[data-testid=settings-search-open]").click();
      await page.keyboard.type("volume");
      await page.locator("#elsewhere").focus(); // (the results, drawn over the page on a phone, would catch a click)
      await page.waitForTimeout(400);
      assert.equal(await page.locator("[data-testid=settings-search]").inputValue(), "volume", `${label}: what was typed is not thrown away by a click elsewhere`);
      await page.locator("[data-testid=settings-search]").fill("");
      await page.locator("#elsewhere").click();
      await page.waitForFunction(() => !document.querySelector("[data-testid=settings-search]"));

      // The « / » key unfolds it from anywhere, focus in the field.
      await page.locator("#elsewhere").focus();
      await page.keyboard.press("/");
      await page.waitForSelector("[data-testid=settings-search]");
      assert.equal(await active(page), "settings-search", `${label}: « / » unfolds the field and focuses it`);
      await page.keyboard.press("Escape");

      // « Go to… » is not touched: Ctrl+K still opens the palette, the button still does.
      await page.keyboard.press("Control+k");
      await page.waitForSelector("[data-testid=palette-input]");
      await page.keyboard.press("Escape");
      await page.locator('[data-testid="palette-open"]').click();
      await page.waitForSelector("[data-testid=palette-input]");
      await page.keyboard.press("Escape");
      assert.deepEqual(errors, [], `${label}: no script error`);
      await close();
    }
  } finally { await browser.close(); }
});

test("real browser (c): on a phone the search also works inside the open menu sheet: the results are above it, Escape folds the field first and the sheet only afterwards", { skip: skipBrowser, timeout: 120000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const { page, errors, close } = await open(browser, 390, 780);
    await page.getByRole("button", { name: "Menu" }).click();
    await page.waitForFunction(() => document.getElementById("admin-nav").checkVisibility());
    await page.locator("[data-testid=settings-search-open]").click();
    await page.waitForSelector("[data-testid=settings-search]");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-testid")), "settings-search");
    await page.keyboard.type("alert");
    await page.waitForSelector("[data-testid=settings-result]");
    const onTop = await page.evaluate(() => { const l = document.querySelector("[role=listbox]").getBoundingClientRect(); const e = document.elementFromPoint(l.x + l.width / 2, l.y + 10); return !!e?.closest("[role=listbox]"); });
    assert.equal(onTop, true, "the results are drawn above the sheet");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("[data-testid=settings-search]").count(), 0, "the field is folded");
    assert.equal(await page.evaluate(() => document.getElementById("admin-nav").checkVisibility()), true, "the sheet is still open: Escape went to the field first");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-testid")), "settings-search-open");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.getElementById("admin-nav").checkVisibility()), false, "the next Escape closes the sheet, as before");
    assert.deepEqual(errors, []);
    await close();
  } finally { await browser.close(); }
});

test("real browser (d): the four rows of the account block share one look: same height, no border, same text, same place for the label; sign-out is still a real submit button that runs its action", { skip: skipBrowser, timeout: 120000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const width of [1280, 390]) {
      const { page, errors, close } = await open(browser, width, 900);
      if (width < 768) { await page.getByRole("button", { name: "Menu" }).click(); await page.waitForFunction(() => document.getElementById("admin-nav").checkVisibility()); }
      const rows = await page.evaluate(() => {
        const group = document.querySelector('[role="group"][aria-label="Account"]');
        const cells = [...group.querySelectorAll(".grid > a, .grid > form")];
        return cells.map((cell) => {
          const el = cell.tagName === "FORM" ? cell.querySelector("button") : cell;
          const cs = getComputedStyle(el);
          const range = document.createRange(); range.selectNodeContents(el.querySelector("span.min-w-0, span") ?? el);
          const text = [...el.querySelectorAll("span")].find((s) => s.textContent.trim() && s.children.length === 0 && !s.classList.contains("sr-only") && s.checkVisibility()) ?? el;
          const r = document.createRange(); r.selectNodeContents(text);
          const b = el.getBoundingClientRect(), t = r.getBoundingClientRect(), c = cell.getBoundingClientRect();
          return {
            labelH: Math.round(t.height), minH: cs.minHeight, padY: `${cs.paddingTop} ${cs.paddingBottom}`,
            tag: el.tagName, text: el.textContent.trim().replace(/\s+/g, " "), h: Math.round(b.height), w: Math.round(b.width), cellLeft: Math.round(c.left), textLeft: Math.round(t.left - b.left),
            border: ["Top", "Right", "Bottom", "Left"].map((s) => cs[`border${s}Width`]).join(" "), bg: cs.backgroundColor, shadow: cs.boxShadow, size: cs.fontSize, weight: cs.fontWeight, color: cs.color, radius: cs.borderRadius,
          };
        });
      });
      const label = `${width}px`;
      assert.equal(rows.length, 4, `${label}: four rows: ${rows.map((r) => r.text).join(" / ")}`);
      assert.deepEqual(rows.map((r) => r.tag), ["A", "A", "A", "BUTTON"], `${label}: three links and the sign-out button`);
      for (const r of rows) {
        assert.ok(r.h >= 44, `${label} ${r.text}: 44 px tall (${r.h})`);
        assert.equal(r.border, "0px 0px 0px 0px", `${label} ${r.text}: no border at rest`);
        assert.equal(r.shadow, "none", `${label} ${r.text}: no shadow`);
        assert.match(r.bg, /rgba\(0, 0, 0, 0\)|transparent/, `${label} ${r.text}: no fill`);
      }
      for (const k of ["size", "weight", "color", "radius", "minH", "padY"]) assert.equal(new Set(rows.map((r) => r[k])).size, 1, `${label}: same ${k}: ${rows.map((r) => `${r.text}=${r[k]}`).join(", ")}`);
      assert.ok(Math.max(...rows.map((r) => r.textLeft)) - Math.min(...rows.map((r) => r.textLeft)) <= 1, `${label}: the labels start at the same offset in their row: ${rows.map((r) => `${r.text}=${r.textLeft}`).join(", ")}`);
      // The sign-out row is as tall as its label asks, never taller (hidden « Signing out… » labels used to reserve a second line).
      assert.ok(rows[3].h <= Math.max(44, rows[3].labelH + 17), `${label}: sign-out is ${rows[3].h} px for a label ${rows[3].labelH} px tall`);
      assert.equal(rows[3].w, rows[2].w, `${label}: sign-out fills its cell like the link beside it`);

      // Focus: a ring (outline), never a box.
      await page.getByRole("button", { name: "Sign out" }).focus();
      await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
      const ring = await page.getByRole("button", { name: "Sign out" }).evaluate((e) => { const cs = getComputedStyle(e); return { outline: cs.outlineStyle, w: cs.outlineWidth, border: cs.borderTopWidth }; });
      assert.deepEqual([ring.outline, ring.border], ["solid", "0px"], `${label}: the keyboard focus draws a ring`);
      assert.ok(parseFloat(ring.w) >= 2, `${label}: a 2 px ring`);

      // It is still a submit button of a form: the click runs the action once; the button is busy meanwhile.
      await page.getByRole("button", { name: "Sign out" }).click();
      assert.equal(await page.evaluate(() => window.signedOut), 1, `${label}: the action ran once`);
      assert.equal(await page.getByRole("button", { name: /Sign out|Signing out/ }).first().getAttribute("data-pending"), "true", `${label}: the button shows that it is working`);
      await page.waitForFunction(() => document.querySelector("form button")?.getAttribute("data-pending") === "false");
      assert.deepEqual(errors, [], `${label}: no script error`);
      await close();
    }
  } finally { await browser.close(); }
});
