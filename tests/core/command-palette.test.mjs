// The « Go to… » palette (T-074): Ctrl+K / ⌘K and a button in the header of the administration open a window with every page this person may open.
// What is checked here: the model (search without case or accents, groups, keys), the list decided on the SERVER by rights (R35: owner, Administration,
// Editorial, a custom role with one right), the server rendering of the combobox (WAI-ARIA APG pattern), and the keyboard in a real Chromium.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { makeTempDir } from "../helpers/tmp.mjs";

const read = (p) => fs.readFileSync(p, "utf8");
const M = await import("@/components/admin/paletteModel");
const P = await import("@/core/adminPalette");
const A = await import("@/core/adminAccess");
const { rightsCatalogue, systemRights } = await import("@/core/auth/rights");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const { entriesHref } = await import("@/core/adminLinks");
const en = JSON.parse(read("src/locales/en.json"));
const fr = JSON.parse(read("src/locales/fr.json"));

// ─── Model ──────────────────────────────────────────────────────────────────

const ITEMS = [
  { id: "core:dashboard", label: "Tableau de bord", href: "/admin", group: "pages" },
  { id: "core:users", label: "Équipe", href: "/admin/users", group: "pages" },
  { id: "core:maintenance.backup", label: "Sauvegarde", context: "Entretien", href: "/admin/backup", group: "pages" },
  { id: "module:i-1", label: "Événements", href: "/admin/instances/i-1", group: "modules" },
  { id: "module:i-2", label: "Alertes", context: "En direct", href: "/admin/live/alerts", group: "modules" },
];
const labels = (items) => items.map((i) => i.label);

test("search: live, without case or accents, every word in the name or its context", () => {
  assert.deepEqual(labels(M.filterPalette(ITEMS, "")), labels(ITEMS), "an empty search keeps everything, in order");
  assert.deepEqual(labels(M.filterPalette(ITEMS, "EQUIPE")), ["Équipe"]);
  assert.deepEqual(labels(M.filterPalette(ITEMS, "evenements")), ["Événements"]);
  assert.deepEqual(labels(M.filterPalette(ITEMS, "entretien")), ["Sauvegarde"], "the context is searched too");
  assert.deepEqual(labels(M.filterPalette(ITEMS, "  direct   ALERT ")), ["Alertes"], "several words, extra spaces");
  assert.deepEqual(M.filterPalette(ITEMS, "zzz"), []);
});

test("groups: « pages » then « modules », a group without results is not drawn; the arrows walk the groups in the order they are drawn", () => {
  assert.deepEqual(M.groupPalette(ITEMS).map((g) => [g.group, g.items.length]), [["pages", 3], ["modules", 2]]);
  assert.deepEqual(M.groupPalette(M.filterPalette(ITEMS, "alertes")).map((g) => g.group), ["modules"]);
  assert.deepEqual(M.groupPalette([]), []);
  const mixed = [ITEMS[3], ITEMS[0], ITEMS[4], ITEMS[1]];
  assert.deepEqual(labels(M.paletteOrder(mixed)), ["Tableau de bord", "Équipe", "Événements", "Alertes"]);
});

test("keys (APG combobox, list popup): Down and Up wrap around, Home and End go to the ends, other keys stay in the field", () => {
  assert.equal(M.nextActive("ArrowDown", 0, 3), 1);
  assert.equal(M.nextActive("ArrowDown", 2, 3), 0, "Down on the last option goes to the first");
  assert.equal(M.nextActive("ArrowUp", 0, 3), 2, "Up on the first option goes to the last");
  assert.equal(M.nextActive("ArrowUp", 2, 3), 1);
  assert.equal(M.nextActive("Home", 2, 3), 0);
  assert.equal(M.nextActive("End", 0, 3), 2);
  assert.equal(M.nextActive("ArrowDown", 0, 0), -1, "nothing to move to");
  for (const k of ["a", "Enter", "Escape", "Tab", "ArrowLeft"]) assert.equal(M.nextActive(k, 0, 3), null, k);
});

test("the shortcut: Ctrl+K or ⌘K, never with Alt or Shift, never a held key", () => {
  const k = (o) => M.isPaletteShortcut({ key: "k", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });
  assert.equal(k({ ctrlKey: true }), true);
  assert.equal(k({ metaKey: true }), true);
  assert.equal(k({ ctrlKey: true, key: "K" }), true, "Caps Lock");
  assert.equal(k({}), false);
  assert.equal(k({ ctrlKey: true, altKey: true }), false);
  assert.equal(k({ ctrlKey: true, shiftKey: true }), false);
  assert.equal(k({ ctrlKey: true, repeat: true }), false);
  assert.equal(k({ ctrlKey: true, key: "j" }), false);
});

// ─── Rights (R35), decided on the server ────────────────────────────────────

const CATALOGUE = rightsCatalogue([{ moduleId: "demo", name: { en: "Demo", fr: "Démo" }, rights: [{ id: "moderate", label: { en: "Moderate", fr: "Modérer" } }] }]);
/** A signed-in person (invented names only). A custom role has level "none" and its own rights. */
function person(name, level, extra = []) {
  return { id: `u-${name}`, email: `${name}@example.test`, name, level, roles: [level], rights: new Set([...systemRights(level, CATALOGUE), ...extra]), locale: null, advanced: true, totp: true, passkeys: 0, twoFactor: true, needsTwoFactor: false, mustChangePassword: false };
}
const OWNER = person("Camille", "owner");
const ADMIN = person("etoile_nord", "admin");
const EDITOR = person("lune_douce", "editor");
const ONE_RIGHT = person("custom_demo", "none", ["demo:open"]);
const OWNERS = A.ownersOf([{ id: "i-1", moduleId: "demo" }, { id: "i-2", moduleId: "other" }]);
const MODULES = [{ id: "i-1", label: "Démo", href: "/admin/instances/i-1" }, { id: "i-2", label: "Autre", href: "/admin/instances/i-2" }, { id: "i-3", label: "Billets", href: entriesHref("blog") }];
const t = makeTranslator("fr");
const candidates = (level) => P.paletteCandidates({ t, level, advanced: true, overlays: true, showConnections: true, modules: MODULES });
const hrefs = (u) => P.paletteFor(u, candidates(u.level), OWNERS).map((i) => i.href);

test("each person sees exactly the pages they may open: owner, Administration, Editorial, a custom role with one right", () => {
  const owner = hrefs(OWNER);
  for (const h of ["/admin", "/admin/settings", "/admin/users", "/admin/users/roles", "/admin/backup", "/admin/updates", "/admin/audit", "/admin/assistants", "/admin/extensions/add", "/admin/instances/i-1", "/admin/account"]) assert.ok(owner.includes(h), `owner: ${h}`);
  const admin = hrefs(ADMIN);
  for (const h of ["/admin", "/admin/settings", "/admin/users", "/admin/extensions", "/admin/maintenance/content", "/admin/instances/i-1"]) assert.ok(admin.includes(h), `admin: ${h}`);
  for (const h of ["/admin/backup", "/admin/updates", "/admin/audit", "/admin/users/roles", "/admin/assistants", "/admin/instances/i-2"]) assert.ok(!admin.includes(h), `admin must not see ${h}`);
  assert.deepEqual(hrefs(EDITOR), ["/admin", "/admin/redirects", "/admin/networks", "/admin/account", "/admin/entries?c=blog"]);
  assert.deepEqual(hrefs(ONE_RIGHT), ["/admin", "/admin/networks", "/admin/account", "/admin/instances/i-1"]);
  assert.deepEqual(P.paletteFor(null, candidates("owner"), OWNERS), [], "nobody signed in: nothing");
});

test("the server filter itself: given every page of the owner, a person with fewer rights still receives only what the access table opens", () => {
  const all = candidates("owner");
  for (const u of [ADMIN, EDITOR, ONE_RIGHT]) {
    const got = P.paletteFor(u, all, OWNERS);
    assert.ok(got.length < all.length, u.name);
    for (const i of got) assert.equal(A.canOpen(u, i.href, OWNERS), true, `${u.name}: ${i.href}`);
    assert.ok(!got.some((i) => i.href === "/admin/backup" || i.href === "/admin/users/roles"), `${u.name}: backup and roles stay out`);
  }
  assert.deepEqual(P.paletteFor(EDITOR, all, OWNERS).map((i) => i.href), ["/admin", "/admin/redirects", "/admin/networks", "/admin/account", "/admin/entries?c=blog"]);
});

test("every destination is a page the access table knows, each address once, every label translated", () => {
  const all = candidates("owner");
  for (const i of all) assert.ok(A.ruleFor(i.href), `unknown address ${i.href}`);
  const got = P.paletteFor(OWNER, [...all, { ...all[0], id: "dup" }], OWNERS);
  assert.equal(new Set(got.map((i) => i.href)).size, got.length, "no address twice");
  for (const i of all) { assert.ok(i.label && !/^[a-z]+(\.[a-zA-Z]+)+$/.test(i.label), `untranslated ${i.id}: ${i.label}`); if (i.context) assert.ok(!/^[a-z]+\./.test(i.context), i.id); }
  assert.deepEqual([...new Set(all.map((i) => i.group))], ["pages", "modules"]);
});

test("the layout hands the browser the filtered list only, and the palette holds no action (navigation only)", () => {
  const layout = read("src/app/admin/(panel)/layout.tsx");
  assert.match(layout, /const palette = paletteFor\(user, paletteCandidates\(\{/);
  assert.match(layout, /<CommandPalette items=\{palette\} labels=\{paletteLabels\} \/>/);
  assert.equal((layout.match(/<CommandPalette /g) ?? []).length, 1);
  for (const f of ["src/components/admin/CommandPalette.tsx", "src/components/admin/PaletteBody.tsx", "src/components/admin/paletteModel.ts"]) {
    const src = read(f);
    assert.doesNotMatch(src, /"use server"|fetch\(|action=|formAction|import .*actions/, `${f}: navigation only`);
  }
});

test("texts: EN and FR at parity, same variables, short, no exclamation mark, no « Veuillez »", () => {
  const keys = Object.keys(en).filter((k) => k.startsWith("palette."));
  assert.deepEqual(keys.sort(), Object.keys(fr).filter((k) => k.startsWith("palette.")).sort());
  assert.ok(keys.length >= 10);
  for (const k of keys) {
    const vars = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    assert.equal(vars(en[k]), vars(fr[k]), k);
    for (const s of [en[k], fr[k]]) { assert.ok(s.length <= 60, `${k}: ${s}`); assert.ok(s.split(/\s+/).length <= 20, k); assert.doesNotMatch(s, /!|Veuillez|please/i, k); }
  }
  assert.equal(fr["palette.open"], "Aller à…");
  assert.equal(fr["palette.none"], "Aucun résultat");
  assert.equal(fr["palette.clear"], "Effacer la recherche");
});

// ─── Rendering ──────────────────────────────────────────────────────────────

const LABELS = {
  open: "Aller à…", shortcut: "Raccourci Ctrl+K ou ⌘K", search: "Rechercher une page", example: "Par exemple : sauvegarde", results: "Pages que vous pouvez ouvrir",
  groups: { pages: "Pages", modules: "Modules" }, none: "Aucun résultat", clear: "Effacer la recherche", count: "{n} sur {total}", close: "Fermer", leave: "Des modifications ne sont pas enregistrées. Quitter quand même ?",
};
const transpile = (f, module) => ts.transpileModule(read(f), { compilerOptions: { module, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;

async function serverHtml(props) {
  const dir = makeTempDir("curiosa-palette-");
  try {
    fs.writeFileSync(path.join(dir, "paletteModel.mjs"), transpile("src/components/admin/paletteModel.ts", ts.ModuleKind.ESNext));
    fs.writeFileSync(path.join(dir, "managerHints.mjs"), transpile("src/components/admin/managerHints.ts", ts.ModuleKind.ESNext));
    fs.writeFileSync(path.join(dir, "PaletteBody.mjs"), transpile("src/components/admin/PaletteBody.tsx", ts.ModuleKind.ESNext).replace('from "./paletteModel"', 'from "./paletteModel.mjs"').replace('from "./managerHints"', 'from "./managerHints.mjs"'));
    fs.symlinkSync(path.resolve("node_modules"), path.join(dir, "node_modules"));
    const { PaletteBody } = await import(path.join(dir, "PaletteBody.mjs"));
    const React = (await import("react")).default;
    const { renderToStaticMarkup } = await import("react-dom/server");
    return renderToStaticMarkup(React.createElement(PaletteBody, { items: ITEMS, labels: LABELS, onPick: () => {}, ...props }));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const attr = (html, re) => html.match(re)?.[1];

test("server rendering: a combobox that names its listbox and its active option; labelled groups of options; the count for screen readers", async () => {
  const html = await serverHtml({});
  const input = html.match(/<input[^>]*role="combobox"[^>]*>/)?.[0] ?? "";
  assert.ok(input, "the field is the combobox");
  assert.match(input, /aria-expanded="true"/);
  assert.match(input, /aria-autocomplete="list"/);
  assert.match(input, /data-initial-focus=""/, "the window puts the focus in the field");
  const list = attr(input, /aria-controls="([^"]+)"/);
  assert.ok(list && html.includes(`id="${list}" role="listbox" aria-label="Pages que vous pouvez ouvrir"`), "aria-controls names the listbox");
  const activeId = attr(input, /aria-activedescendant="([^"]+)"/);
  assert.ok(activeId, "aria-activedescendant names the active option");
  assert.match(html, new RegExp(`id="${activeId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" role="option" aria-selected="true"`), "it is the first option, selected");
  assert.equal((html.match(/role="option"/g) ?? []).length, 5);
  assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1);
  const inputId = attr(input, /id="([^"]+)"/);
  assert.match(html, new RegExp(`<label for="${inputId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>Rechercher une page</label>`));
  for (const [g, name] of [["pages", "Pages"], ["modules", "Modules"]]) {
    const group = html.match(new RegExp(`<div role="group" aria-labelledby="([^"]+)"[^>]*data-testid="palette-group-${g}"`));
    assert.ok(group, g);
    assert.match(html, new RegExp(`id="${group[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" aria-hidden="true"[^>]*>${name}<`));
  }
  assert.match(html, /role="status" aria-live="polite" aria-atomic="true" data-testid="palette-count">5 sur 5</);
  assert.equal((html.match(/min-h-11/g) ?? []).length >= 6, true, "44 px targets: the field and every option");
  assert.doesNotMatch(html, /palette-empty/);
});

test("server rendering, no result: the list is hidden and not expanded, nothing is active, « Clear the search » is offered", async () => {
  const html = await serverHtml({ initialQuery: "zzz" });
  const input = html.match(/<input[^>]*role="combobox"[^>]*>/)[0];
  assert.match(input, /aria-expanded="false"/);
  assert.doesNotMatch(input, /aria-activedescendant/);
  assert.match(html, /role="listbox"[^>]*hidden=""/);
  assert.match(html, /data-testid="palette-empty"><p[^>]*>Aucun résultat<\/p><button type="button"[^>]*>Effacer la recherche<\/button>/);
  assert.match(html, />0 sur 5</);
});

// ─── Real browser ───────────────────────────────────────────────────────────

let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: real browser not tried";

/** React (production builds) and the palette, as CommonJS sources served to a page with a tiny `require`: no bundler, no dependency. */
function browserPage() {
  const nm = (p) => read(path.join("node_modules", p));
  const mods = {
    react: nm("react/cjs/react.production.js"),
    "react/jsx-runtime": nm("react/cjs/react-jsx-runtime.production.js"),
    "react-dom": nm("react-dom/cjs/react-dom.production.js"),
    "react-dom/client": nm("react-dom/cjs/react-dom-client.production.js"),
    scheduler: nm("scheduler/cjs/scheduler.production.js"),
    "./paletteModel": transpile("src/components/admin/paletteModel.ts", ts.ModuleKind.CommonJS),
    "./managerHints": transpile("src/components/admin/managerHints.ts", ts.ModuleKind.CommonJS),
    "./PaletteBody": transpile("src/components/admin/PaletteBody.tsx", ts.ModuleKind.CommonJS),
    // The whole palette (button, shortcut, window, unsaved-changes question): the real files, with a router that records where it was sent.
    "next/navigation": "exports.useRouter = () => ({ push: (h) => window.pushed.push(h) });",
    "./pageTabsModel": transpile("src/components/admin/pageTabsModel.ts", ts.ModuleKind.CommonJS),
    "./leaveGuard": transpile("src/components/admin/leaveGuard.ts", ts.ModuleKind.CommonJS),
    "./modalWidth": transpile("src/components/admin/modalWidth.ts", ts.ModuleKind.CommonJS),
    "./modalFocus": transpile("src/components/admin/modalFocus.ts", ts.ModuleKind.CommonJS),
    "./confirmDialog": transpile("src/components/admin/confirmDialog.ts", ts.ModuleKind.CommonJS),
    "./modalExit": transpile("src/components/admin/modalExit.ts", ts.ModuleKind.CommonJS),
    "./ModalWindow": transpile("src/components/admin/ModalWindow.tsx", ts.ModuleKind.CommonJS),
    "./adminLinks": transpile("src/core/adminLinks.ts", ts.ModuleKind.CommonJS),
    "@/core/adminSidebar": transpile("src/core/adminSidebar.ts", ts.ModuleKind.CommonJS),
    "./MenuIcon": transpile("src/components/admin/MenuIcon.tsx", ts.ModuleKind.CommonJS),
    "./CommandPalette": transpile("src/components/admin/CommandPalette.tsx", ts.ModuleKind.CommonJS),
  };
  const table = Object.entries(mods).map(([k, src]) => `${JSON.stringify(k)}: function (module, exports, require, process) {\n${src}\n}`).join(",\n");
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"></head><body><button id="before">Avant</button><div id="root"></div>
<script>
  const defs = {${table}};
  const cache = {};
  const process = { env: { NODE_ENV: "production" } };
  function require(id) {
    if (cache[id]) return cache[id].exports;
    const module = { exports: {} };
    cache[id] = module;
    defs[id](module, module.exports, require, process);
    return module.exports;
  }
  const React = require("react");
  const { createRoot } = require("react-dom/client");
  const { PaletteBody } = require("./PaletteBody");
  window.picked = [];
  window.pushed = [];
  window.mountPalette = (items, labels) => createRoot(document.getElementById("root")).render(React.createElement(require("./CommandPalette").CommandPalette, { items, labels }));
  window.mount = (items, labels) => createRoot(document.getElementById("root")).render(React.createElement(PaletteBody, { items, labels, onPick: (h) => window.picked.push(h) }));
  window.ready = true;
</script></body></html>`;
}

test("keyboard in Chromium: the focus stays in the field, arrows/Home/End move aria-activedescendant, Enter opens the active page, typing filters, « Clear » comes back", { skip: skipBrowser, timeout: 60000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route("http://palette.test/**", (route) => route.fulfill({ contentType: "text/html", body: browserPage() }));
    await page.goto("http://palette.test/");
    await page.waitForFunction(() => window.ready === true);
    await page.evaluate(([items, labels]) => window.mount(items, labels), [ITEMS, LABELS]);
    const input = page.locator("[role=combobox]");
    await input.focus();
    const state = () => page.evaluate(() => {
      const field = document.querySelector("[role=combobox]");
      const id = field.getAttribute("aria-activedescendant");
      const opt = id ? document.getElementById(id) : null;
      return { focus: document.activeElement === field, active: opt?.textContent ?? null, selected: opt?.getAttribute("aria-selected") ?? null, expanded: field.getAttribute("aria-expanded"), selectedCount: document.querySelectorAll("[role=option][aria-selected=true]").length };
    });
    assert.deepEqual(await state(), { focus: true, active: "Tableau de bord", selected: "true", expanded: "true", selectedCount: 1 });
    await page.keyboard.press("ArrowDown");
    assert.equal((await state()).active, "Équipe");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    assert.equal((await state()).active, "AlertesEn direct", "Up on the first wraps to the last (label, then its context)");
    await page.keyboard.press("Home");
    assert.equal((await state()).active, "Tableau de bord");
    await page.keyboard.press("End");
    const end = await state();
    assert.equal(end.active, "AlertesEn direct");
    assert.equal(end.focus, true, "DOM focus never left the field");
    assert.equal(end.selectedCount, 1);
    await page.keyboard.press("Enter");
    assert.deepEqual(await page.evaluate(() => window.picked), ["/admin/live/alerts"]);

    await page.keyboard.type("SAUVEGARDE");
    assert.equal((await state()).active, "SauvegardeEntretien", "typing filters live; the first match is active");
    assert.match(await page.locator("[data-testid=palette-count]").textContent(), /^1 sur 5$/);
    await page.keyboard.press("Enter");
    assert.deepEqual(await page.evaluate(() => window.picked), ["/admin/live/alerts", "/admin/backup"]);

    await page.keyboard.press("Control+A");
    await page.keyboard.type("évènementz");
    const none = await state();
    assert.deepEqual([none.expanded, none.active], ["false", null], "no result: collapsed, nothing active");
    await page.keyboard.press("Enter");
    assert.equal((await page.evaluate(() => window.picked)).length, 2, "Enter with nothing active opens nothing");
    await page.locator("[data-testid=palette-clear]").click();
    const back = await state();
    assert.deepEqual([back.focus, back.expanded, back.active], [true, "true", "Tableau de bord"], "the search is cleared and the focus is back in the field");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("unsaved changes: going to a page from the palette asks the same question as a link; « Cancel » stays; Ctrl+K never opens above another window", { skip: skipBrowser, timeout: 60000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const asked = [];
    let answer = false;
    page.on("dialog", (d) => { asked.push(d.message()); void (answer ? d.accept() : d.dismiss()); });
    await page.route("http://palette.test/**", (route) => route.fulfill({ contentType: "text/html", body: browserPage() }));
    await page.goto("http://palette.test/admin/settings");
    await page.waitForFunction(() => window.ready === true);
    await page.evaluate(([items, labels]) => {
      const form = document.createElement("form");
      form.id = "edited";
      form.setAttribute("data-dirty", "1");
      form.innerHTML = '<input name="title" value="Nouveau titre">';
      document.body.prepend(form);
      window.mountPalette(items, labels);
    }, [ITEMS, LABELS]);
    const field = page.locator("[data-testid=palette-input]");
    const go = async (text) => { await page.keyboard.press("Control+k"); await field.waitFor(); await page.keyboard.type(text); await page.keyboard.press("Enter"); };

    await page.locator("#edited input").focus();
    await go("equipe");
    assert.deepEqual(asked, [LABELS.leave], "the question of a link click, same words");
    assert.deepEqual(await page.evaluate(() => window.pushed), [], "« Cancel »: nothing is opened");
    assert.equal(await field.count(), 1, "the palette stays open");
    assert.equal(await page.locator("#edited input").inputValue(), "Nouveau titre", "the change is still there");
    answer = true;
    await page.keyboard.press("Enter");
    assert.deepEqual(await page.evaluate(() => window.pushed), ["/admin/users"], "« OK »: the page is opened");
    assert.equal(await field.count(), 0, "and the palette closes");

    await page.evaluate(() => document.getElementById("edited").removeAttribute("data-dirty"));
    asked.length = 0;
    await go("sauvegarde");
    assert.deepEqual(asked, [], "nothing unsaved: no question");
    assert.deepEqual(await page.evaluate(() => window.pushed), ["/admin/users", "/admin/backup"]);

    await page.evaluate(() => { const w = document.createElement("div"); w.id = "other"; w.setAttribute("role", "dialog"); w.setAttribute("aria-modal", "true"); document.body.append(w); });
    await page.keyboard.press("Control+k");
    await page.waitForTimeout(100);
    assert.equal(await field.count(), 0, "an edit window is open: Ctrl+K does not open the palette above it");
    await page.evaluate(() => { document.getElementById("other").remove(); const d = document.createElement("dialog"); d.id = "box"; document.body.append(d); d.show(); });
    await page.keyboard.press("Control+k");
    await page.waitForTimeout(100);
    assert.equal(await field.count(), 0, "a confirmation box is open: same");
    await page.evaluate(() => document.getElementById("box").close());
    await page.locator("[data-testid=palette-open]").click();
    await field.waitFor();
    assert.equal(await field.count(), 1, "the button still opens it once nothing else is open");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("the leave question is ONE shared function: link clicks (PageTabs) and the palette use leaveGuard.ts; the window check sees ModalWindow too", async () => {
  const G = await import("@/components/admin/leaveGuard");
  const win = (dirty, ok, href = "http://site.test/admin/settings") => {
    const calls = [];
    return { calls, location: { href }, document: { querySelector: (q) => (q === G.DIRTY_FORM && dirty ? {} : null) }, confirm: (m) => { calls.push(m); return ok; } };
  };
  let w = win(false, false);
  assert.equal(G.confirmLeave("/admin/users", "Q", w), true); assert.deepEqual(w.calls, [], "nothing unsaved: no question");
  w = win(true, false);
  assert.equal(G.confirmLeave("/admin/users", "Q", w), false); assert.deepEqual(w.calls, ["Q"]);
  w = win(true, true);
  assert.equal(G.confirmLeave("/admin/users", "Q", w), true);
  w = win(true, false);
  assert.equal(G.confirmLeave("/admin/settings", "Q", w), true, "same page: nothing is lost");
  assert.match(read("src/components/admin/PageTabs.tsx"), /hasUnsavedChanges\(\)/);
  const cp = read("src/components/admin/CommandPalette.tsx");
  assert.ok(cp.indexOf("confirmLeave(href, labels.leave)") > 0 && cp.indexOf("confirmLeave(href, labels.leave)") < cp.indexOf("router.push(href)"), "asked before the navigation");
  assert.match(read("src/app/admin/(panel)/layout.tsx"), /leave: t\("moduleTabs\.leaveConfirm"\)/, "the words of the link question");
  const q = (sel) => ({ querySelector: (s) => (s.split(",").map((x) => x.trim()).includes(sel) ? {} : null) });
  assert.equal(M.paletteBlockedByWindow(q("dialog[open]")), true);
  assert.equal(M.paletteBlockedByWindow(q('[role="dialog"][aria-modal="true"]')), true);
  assert.equal(M.paletteBlockedByWindow({ querySelector: () => null }), false);
});
