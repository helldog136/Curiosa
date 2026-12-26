// Visual hierarchy audit, item I7: the page that edits an entry (/admin/entries/[id]).
//  FACT (read in the code): saving is MANUAL for every field of the form (title, text, image, status, options): one form, one action (`saveEntry`), no autosave. Until now the only
//  button was in a floating bar that appeared AFTER the first change, so at rest the page showed no main button and no state, and the two red « Delete… » buttons were the most
//  visible controls. Now:
//   (a) the bar is there from the start (`keepBar`): ONE main button « Save the entry », inactive while nothing changed, and a status line at the top of the page that says where the
//       form stands: « Saved at 14:02 » (time of the person), « Unsaved changes », « Saving… »: a polite `role="status"` region that is always in the page, with a shape before the words;
//   (b) the delete zone stays apart, under everything, with its warning line; the two buttons become quiet red links (same names, same confirmation windows, same actions).
//  NOTHING IS LOST: the inventory of the controls of the page is compared with the one taken from the real page (before the change); only the look of the two delete controls changed, and one
//  button was added (the main one, in the bar).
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
const FORM = "src/app/admin/(panel)/entries/EntryForm.tsx";
const PARTS = "src/app/admin/(panel)/entries/[id]/EntryPageParts.tsx";
const PAGE = "src/app/admin/(panel)/entries/[id]/page.tsx";
const ACTIONS = "src/app/admin/(panel)/entries/actions.ts";
const exists = (f) => fs.existsSync(path.join(ROOT, f));

// ── (a) What the code says ──
test("code (a): saving is manual for the whole form: one form, one action, one bar with the one main button; the save action itself is the same", () => {
  const form = read(FORM);
  assert.equal((form.match(/<ActionForm\b/g) ?? []).length, 1, "ONE form carries every field of the entry (title, text, image, status, options)");
  assert.match(form, /<ActionForm action=\{saveEntry\} floating=\{floatingLabels\(t\)\}/, "saved by hand with the floating bar, by `saveEntry`");
  assert.ok(!/autosave|setTimeout\(.*requestSubmit|onBlur=\{.*submit/i.test(form), "no autosave in the form");
  assert.match(form, /keepBar=\{!!data\.id\}/, "an entry that exists: the bar is there from the start");
  assert.match(form, /id=\{data\.id \? ENTRY_FORM_ID : undefined\}/, "the form tells the page where it stands by its id");
  assert.match(form, /submitLabel=\{data\.id \? t\("entries\.saveEntry"\) : t\("entries\.create"\)\}/, "a precise verb for the main button; creating keeps « Create »");
  const actions = read(ACTIONS);
  assert.match(actions, /export async function saveEntry\(_prev: ActionState, formData: FormData\)/, "the same save action");
  assert.match(actions, /export async function deleteEntry\(entryId: string\)/);
  assert.match(actions, /export async function deleteTranslation\(entryId: string, locale: string\)/);
});

test("code (a): the page is the header, the form, the sections of other modules, then the delete zone; the delete actions are the same bound server actions", () => {
  assert.ok(exists(PARTS), "the parts of the page live in EntryPageParts.tsx");
  const page = read(PAGE);
  const order = ["<EntryHeader", "<EntryForm", "<EntryPanels", "<EntryDangerZone"].map((k) => page.indexOf(k));
  assert.ok(order.every((i) => i > 0) && order.every((v, i) => i === 0 || v > order[i - 1]), "header, form, panels of other modules, delete zone: in that order, the delete zone last");
  assert.match(page, /deleteVersion=\{exists && entry\.translations\.length > 1 \? deleteTranslation\.bind\(null, entry\.id, locale\) : undefined\}/, "« Delete this language version » only when another language exists");
  assert.match(page, /deleteEntry=\{deleteEntry\.bind\(null, entry\.id\)\}/);
  assert.match(page, /await adminCtx\("editor"\)/, "the same right to open the page (the actions keep their own checks)");
  assert.ok(!/<title/.test(page), "the title still comes from the metadata API (R36)");
});

test("code (a): the new words exist in both languages with the same variables, short, no colon, no jargon; the status line reuses the words already used by the bar", () => {
  for (const k of ["entries.saveEntry", "entries.savedAt", "entries.savedOn"]) {
    assert.ok(en[k] && fr[k], `${k} exists in both languages`);
    assert.ok(en[k].length <= 60 && fr[k].length <= 60, `${k}: 60 characters at most`);
    assert.ok(!/:/.test(en[k]) && !/:/.test(fr[k]), `${k}: no colon`);
    assert.ok(!/[!]/.test(en[k] + fr[k]), `${k}: no exclamation mark`);
    assert.deepEqual([...en[k].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), [...fr[k].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), `${k}: the same variables`);
  }
  assert.deepEqual([...en["entries.savedAt"].matchAll(/\{(\w+)\}/g)].map((m) => m[1]), ["time"]);
  assert.deepEqual([...en["entries.savedOn"].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), ["date", "time"]);
  const parts = exists(PARTS) ? read(PARTS) : "";
  for (const k of ["floating.dirty", "progress.saving", "entries.savedAt", "entries.savedOn"]) assert.ok(parts.includes(`"${k}"`), `the header uses ${k}`);
});

test("code (a): a form that publishes its state forgets it when it leaves the page (the id is the same for every entry: A's time must not show on B)", () => {
  const form = fs.readFileSync(new URL("../../src/components/admin/ActionForm.tsx", import.meta.url), "utf8");
  assert.match(form, /useEffect\(\(\) => \(\) => \{ if \(formId\) forgetFormState\(formId\); \}, \[formId\]\);/, "unmount clears the published state");
  assert.match(form, /publishFormState\(formId, \{ savedAt: Date\.now\(\) \}\)/, "a successful save publishes its time");
  // The store itself: forgetting returns to rest, and a second forget is a no-op.
  const store = fs.readFileSync(new URL("../../src/components/admin/formSaveState.ts", import.meta.url), "utf8");
  assert.match(store, /export function forgetFormState\(id: string\) \{\s*if \(states\.delete\(id\)\) listeners\.forEach/);
});

test("code (b): the delete controls keep their messages and are drawn as quiet red links by the shared button (no new button component)", () => {
  const parts = exists(PARTS) ? read(PARTS) : "";
  assert.match(parts, /<ConfirmButton quiet message=\{t\("entries\.deleteVersionConfirm"\)\}>\{t\("entries\.deleteVersion"\)\}<\/ConfirmButton>/);
  assert.match(parts, /<ConfirmButton quiet message=\{t\("entries\.deleteConfirm", \{ title \}\)\}>\{t\("entries\.delete"\)\}<\/ConfirmButton>/);
  assert.match(parts, /<p className="text-\[13px\] text-muted">\{t\("entries\.dangerHelp"\)\}<\/p>/, "what is lost stays written on the page (R24)");
  assert.match(parts, /<section aria-label=\{t\("entries\.dangerTitle"\)\}/, "the zone keeps its name");
  const confirm = read("src/components/admin/ConfirmButton.tsx");
  assert.match(confirm, /danger \? \(quiet \? "dangerLink" : "danger"\)/, "quiet only changes the look of the destructive button");
  assert.match(confirm, /askConfirm\(message/, "the confirmation window is still asked first");
  assert.match(read("src/components/admin/PendingButton.tsx"), /dangerLink: "inline-flex min-h-11 /, "the link keeps a 44 px target");
});

// ── The real components, transpiled: the same loader as the sidebar test ──
const SRC_EXT = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];
const resolveSrc = (from, spec) => {
  const base = spec.startsWith("@/") ? path.join(ROOT, "src", spec.slice(2)) : path.resolve(path.dirname(from), spec);
  for (const e of SRC_EXT) { const f = base + e; if (fs.existsSync(f) && fs.statSync(f).isFile()) return f; }
  throw new Error(`cannot resolve ${spec} from ${from}`);
};
// Two modules are replaced by stand-ins: the save action (a server action that talks to the database) and the preview box (a server component that reads the skins). Neither is touched.
const STUBS = new Map([
  [path.join(ROOT, ACTIONS), `exports.saveEntry = async (prev, fd) => { window.saves.push(Object.fromEntries([...fd.entries()].filter(([k]) => !k.startsWith("$ACTION")))); return window.nextAnswer(); };`],
  [path.join(ROOT, "src/components/admin/EntryPreviewBox.tsx"), `exports.EntryPreviewBox = () => null;`],
]);
function graph(entries) {
  const out = new Map();
  const visit = (file) => {
    if (out.has(file)) return;
    if (STUBS.has(file)) { out.set(file, { code: STUBS.get(file), deps: new Map() }); return; }
    if (file.endsWith(".json")) { out.set(file, { code: `module.exports = ${fs.readFileSync(file, "utf8")}; module.exports.default = module.exports;`, deps: new Map() }); return; }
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
const G = graph([FORM, "src/components/admin/ProgressLabels.tsx", ...(exists(PARTS) ? [PARTS] : [])]);

// ── (b) Inventory of the controls of the page: taken from the real page (live, before the change) and from the same components now ──
const BEFORE = JSON.parse(read("tests/fixtures/entry-edit-before.json"));

// ── real Chromium ──
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: real render not tried";

// The tree of the page (the header, the form, the delete zone), built the same way in Node (server render) and in the browser.
const TREE = `function (React, load, cfg) {
  const h = React.createElement;
  const dict = cfg.dict;
  const t = (k, vars) => (dict[k] ?? k).replace(/\\{(\\w+)\\}/g, (m, n) => (vars && n in vars ? String(vars[n]) : m));
  const { EntryForm } = load(cfg.paths.form);
  const { EntryHeader, EntryDangerZone } = load(cfg.paths.parts);
  const { ProgressLabelsProvider } = load(cfg.paths.progress);
  const progress = Object.fromEntries(Object.entries(dict).filter(([k]) => k.startsWith("progress.")).map(([k, v]) => [k.slice(9), v]));
  const collection = { id: "i-blog", key: "blog", features: cfg.features, fieldSchema: [] };
  const tr = [{ locale: "en", slug: "notebook", title: "Night notebook", summary: "", body: "A text." }, { locale: "fr", slug: "carnet", title: "Carnet de nuit", summary: "Quelques notes.", body: "Un texte." }];
  const data = { id: "e1", status: "published", cover: null, icon: null, url: null, code: null, featured: false, tags: "", expiresAt: "", publishedAt: "", fields: {}, translations: tr };
  return h(ProgressLabelsProvider, { labels: progress }, h("div", { className: "space-y-6" },
    h(EntryHeader, { t, backHref: "/admin/entries?c=blog", backName: "Blog", title: "Carnet de nuit", stateKey: "published", updatedAt: cfg.updatedAt, adminLocale: cfg.lang }),
    h(EntryForm, { t, collection, locales: ["fr", "en"], locale: "fr", data, advanced: false, adminLocale: cfg.lang }),
    h(EntryDangerZone, { t, title: "Carnet de nuit", deleteVersion: async () => { window.deleted.push("version"); }, deleteEntry: async () => { window.deleted.push("entry"); } }),
  ));
}`;
const PATHS = { form: path.join(ROOT, FORM), parts: path.join(ROOT, PARTS), progress: path.join(ROOT, "src/components/admin/ProgressLabels.tsx") };

/** The page: the core CSS, the real components client-rendered with React's production build, the stand-ins for the two server-only modules. */
async function pageHtml() {
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const css = await coreCss();
  const nm = (p) => read(path.join("node_modules", p));
  const defs = {
    "ext:react": nm("react/cjs/react.production.js"), "ext:react/jsx-runtime": nm("react/cjs/react-jsx-runtime.production.js"), "ext:react-dom": nm("react-dom/cjs/react-dom.production.js"),
    "ext:react-dom/client": nm("react-dom/cjs/react-dom-client.production.js"), "ext:scheduler": nm("scheduler/cjs/scheduler.production.js"),
    "ext:next/navigation": "exports.useRouter = () => ({ push() {}, refresh() {} }); exports.usePathname = () => '/admin/entries/e1'; exports.useSearchParams = () => new URLSearchParams();",
  };
  const links = {};
  for (const [file, { code, deps }] of G) { defs[file] = code; links[file] = Object.fromEntries(deps); }
  const table = Object.entries(defs).map(([k, src]) => `${JSON.stringify(k)}: function (module, exports, require, process) {\n${src}\n}`).join(",\n");
  
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body class="bg-bg text-fg">
<div class="flex min-h-screen flex-col"><div class="flex flex-1 flex-col md:flex-row"><div class="hidden w-64 shrink-0 border-r border-line md:block"></div><main id="root" class="min-w-0 flex-1 p-6 md:p-10"></main></div></div>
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
  window.saves = []; window.deleted = []; window.nextAnswer = async () => ({ ok: "Saved." });
  const buildTree = ${TREE};
  window.mountEntry = (cfg) => {
    const root = document.getElementById("root");
    // With cfg.html: the page as the server draws it (renderToString in Node) is hydrated, the way the real page is.
    if (cfg.html) { root.innerHTML = cfg.html; window.hydrationErrors = []; load("ext:react-dom/client").hydrateRoot(root, buildTree(React, load, cfg), { onRecoverableError: (e) => window.hydrationErrors.push(String(e && e.message || e)) }); return; }
    createRoot(root).render(buildTree(React, load, cfg));
  };
  window.ready = true;
</script></body></html>`;
}
const FEATURES = ["cover", "summary", "body", "featured", "tags"];

/** The page drawn by the server (React's renderToString in Node, the real components): what the browser receives before it takes over. */
function serverHtml(cfg) {
  const loaded = new Map();
  const NEXT_NAV = { useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/admin/entries/e1", useSearchParams: () => new URLSearchParams() };
  const load = (file) => {
    if (loaded.has(file)) return loaded.get(file).exports;
    const { code, deps } = G.get(file);
    const mod = { exports: {} };
    loaded.set(file, mod);
    const req = (spec) => { const d = deps.get(spec); if (d.startsWith("ext:")) return spec === "next/navigation" ? NEXT_NAV : nodeRequire(spec); return load(d); };
    new Function("module", "exports", "require", code)(mod, mod.exports, req);
    return mod.exports;
  };
  const React = nodeRequire("react");
  const tree = new Function(`return ${TREE}`)()(React, load, cfg);
  return nodeRequire("react-dom/server").renderToString(tree);
}

async function open(browser, { width, height = 800, lang = "en", updatedAt = new Date().toISOString(), timezoneId = "Europe/Paris", scheme = "light", hydrate = false }) {
  const ctx = await browser.newContext({ viewport: { width, height }, timezoneId, colorScheme: scheme });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const body = await pageHtml();
  await page.route("http://entry.test/**", (route) => route.request().url().includes("/api/") ? route.fulfill({ contentType: "application/json", body: "{}" }) : route.fulfill({ contentType: "text/html", body }));
  await page.goto("http://entry.test/admin/entries/e1");
  await page.waitForFunction(() => window.ready === true);
  const cfg = { dict: lang === "fr" ? fr : en, lang, features: FEATURES, updatedAt, paths: PATHS };
  const html = hydrate ? serverHtml(cfg) : undefined;
  await page.evaluate((c) => window.mountEntry(c), { ...cfg, html });
  await page.waitForSelector('input[name="title"]');
  await page.waitForTimeout(700); // the form takes its reference 500 ms after it is drawn
  return { page, errors, close: () => ctx.close() };
}
const hydrationErrors = (page) => page.evaluate(() => window.hydrationErrors);

/** Every control of the content of the page: kind | accessible name | destination (the same function as the one that took the live inventory). */
const inventoryOf = (page) => page.evaluate(() => {
  const main = document.querySelector("main");
  const name = (e) => {
    const al = e.getAttribute("aria-label"); if (al) return al.trim();
    if (e.labels && e.labels.length) return [...e.labels].map((l) => l.textContent.replace(/\s+/g, " ").trim()).join(" ");
    return (e.textContent || e.getAttribute("title") || e.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim();
  };
  const out = [];
  for (const e of main.querySelectorAll("a[href], button, input, select, textarea, summary")) {
    const tag = e.tagName.toLowerCase();
    const type = tag === "input" ? e.type : tag === "button" ? e.type : "";
    if (tag === "input" && type === "hidden") continue;
    const dest = tag === "a" ? e.getAttribute("href") : tag === "input" || tag === "select" || tag === "textarea" ? e.getAttribute("name") || "" : type;
    out.push(`${tag}${type && tag !== "a" ? `[${type}]` : ""} | ${name(e)} | ${dest}`);
  }
  return out;
});
// The real page also draws the skin preview box (a server component: a stand-in here) and, sometimes, the storage line of the image field: not part of the comparison.
const NOT_COMPARED = [/^summary \| Voir avec mon skin/, /^a \| Changer de skin ou de couleurs/, /^a \| Voir le détail/];
const strip = (rows) => rows.map((r) => r.replace(/Je m'en occupe…/g, "").replace(/\| Help: /, "| Aide : ")).filter((r) => !NOT_COMPARED.some((re) => re.test(r)));

const box = (page, sel) => page.locator(sel).first().evaluate((e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; });
const bar = '[data-testid="floating-bar"]';
const statusText = (page) => page.locator('[data-testid="form-save-status"]').evaluate((e) => e.textContent.replace(/\s+/g, " ").trim());

test("real browser (b): inventory: every control of the page is still there with the same name and destination; the only addition is the main button, in the bar", { skip: skipBrowser, timeout: 120000 }, async () => {
  assert.ok(exists(PARTS), "EntryPageParts.tsx exists");
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const { page, errors, close } = await open(browser, { width: 1280, lang: "fr" });
    const after = strip(await inventoryOf(page));
    const before = strip(BEFORE.main);
    assert.deepEqual(after, before, "no link, field or button lost, none added, same order, same names");
    assert.ok(after.includes("a | ← Retour à Blog | /admin/entries?c=blog"));
    assert.ok(after.includes("button[submit] | Supprimer cette version linguistique | submit"), "delete this language version: same name, still a submit button of its own form");
    assert.ok(after.includes("button[submit] | Supprimer toute l'entrée | submit"), "delete the whole entry: same name");
    // The bar: ONE button, the main one. It was not in the page at rest before.
    assert.equal(await page.locator(`${bar} button`).count(), 1, "one button in the bar at rest");
    assert.equal(await page.locator(`${bar} button`).first().innerText(), "Enregistrer l'entrée");
    assert.deepEqual(BEFORE.bar, [], "before: nothing at rest");
    assert.deepEqual(errors, []);
    await close();
  } finally { await browser.close(); }
});

test("real browser (a): the main button and the state are in sight without scrolling, the delete controls are the quiet ones (1280 and 390 px, light and dark)", { skip: skipBrowser, timeout: 180000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const [width, height] of [[1280, 800], [390, 844]]) for (const scheme of ["light", "dark"]) {
      const label = `${width}px ${scheme}`;
      const { page, errors, close } = await open(browser, { width, height, scheme });
      const save = page.locator(`${bar} button`).last();
      const b = await box(page, `${bar} button`);
      assert.ok(b.y >= 0 && b.b <= height, `${label}: the save button is inside the window (${Math.round(b.y)}..${Math.round(b.b)} of ${height})`);
      assert.ok(b.h >= 44, `${label}: 44 px tall (${b.h})`);
      assert.equal(await save.isDisabled(), true, `${label}: inactive while nothing changed`);
      const st = await box(page, '[data-testid="form-save-status"]');
      assert.ok(st.y >= 0 && st.b <= height, `${label}: the state line is inside the window`);
      assert.match(await statusText(page), /^✓ Saved at \d{2}:\d{2} (AM|PM)$/, `${label}: « Saved at HH:MM », shape before the words`);
      assert.equal(await page.locator('[data-testid="form-save-status"]').getAttribute("role"), "status");
      assert.equal(await page.locator('[data-testid="form-save-status"]').getAttribute("aria-live"), "polite");
      // The delete controls: no box, no fill, red, underlined; the zone is the LAST thing, the save button is the only filled button of the window.
      const del = await page.locator("section[aria-label='Delete'] button").evaluateAll((bs) => bs.map((e) => { const s = getComputedStyle(e); return { name: e.textContent.replace(/Working on it…/, "").trim(), bg: s.backgroundColor, border: s.borderTopWidth, deco: s.textDecorationLine, color: s.color, h: e.getBoundingClientRect().height }; }));
      assert.equal(del.length, 2, `${label}: two delete controls (another language exists)`);
      for (const d of del) {
        assert.equal(d.bg, "rgba(0, 0, 0, 0)", `${label}: « ${d.name} » has no fill`);
        assert.equal(d.border, "0px", `${label}: no box`);
        assert.equal(d.deco, "underline", `${label}: it reads as a link`);
        assert.ok(d.h >= 44, `${label}: still a 44 px target (${d.h})`);
        const [r, g, bl] = d.color.match(/\d+/g).map(Number);
        assert.ok(r > g + 40 && r > bl + 40, `${label}: red (${d.color})`);
      }
      // Filled controls of the window: the save button only (the delete links, the language tabs and the options are not).
      const filled = await page.evaluate(() => [...document.querySelectorAll("button")].filter((e) => e.checkVisibility() && getComputedStyle(e).backgroundColor === getComputedStyle(document.querySelector('[data-testid="floating-bar"] button')).backgroundColor).map((e) => e.textContent.replace(/Saving…$/, "").trim()));
      assert.deepEqual(filled, ["Save the entry"], `${label}: the save button is the one filled button`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${label}: no sideways scroll`);
      // The end of the page is not hidden behind the bar.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const last = await box(page, "section[aria-label='Delete'] p");
      const barBox = await box(page, bar);
      assert.ok(last.b <= barBox.y - 4, `${label}: the line under the delete links is above the bar (${Math.round(last.b)} <= ${Math.round(barBox.y)})`);
      assert.deepEqual(errors, [], label);
      await close();
    }
  } finally { await browser.close(); }
});

test("real browser (a): the status line follows the form: saved → unsaved → saving → saved at the new time; the button wakes up with the first change and sleeps after the save", { skip: skipBrowser, timeout: 120000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    // The page was last saved TWO HOURS ago: the time shown after a save in this visit must be the new one, not the one the page opened with.
    const { page, errors, close } = await open(browser, { width: 1280, lang: "en", updatedAt: new Date(Date.now() - 2 * 3600_000).toISOString() });
    const save = page.locator(`${bar} button`).last();
    assert.equal(await page.locator('[data-testid="form-save-status"]').count(), 1, "one status line, always in the page");
    const opened = await statusText(page);
    assert.match(opened, /Saved/, "at opening, the line gives the time of the last save of the page");
    await page.locator('input[name="title"]').fill("Carnet de nuit, deuxième version");
    await page.waitForFunction(() => document.querySelector('[data-testid="form-save-status"]')?.getAttribute("data-state") === "unsaved");
    assert.equal(await statusText(page), "● Unsaved changes", "the dot and the words");
    assert.equal(await save.isDisabled(), false, "the button is awake");
    assert.equal(await page.locator(bar).innerText().then((s) => /Unsaved changes/.test(s)), false, "the bar does not say it a second time (the page does)");
    // Slow answer: the line says it is saving.
    await page.evaluate(() => { window.nextAnswer = () => new Promise((r) => setTimeout(() => r({ ok: "Saved." }), 600)); });
    await page.locator(`${bar} button`).last().click();
    await page.waitForFunction(() => document.querySelector('[data-testid="form-save-status"]')?.getAttribute("data-state") === "saving");
    assert.equal(await statusText(page), "Saving…");
    await page.waitForFunction(() => document.querySelector('[data-testid="form-save-status"]')?.getAttribute("data-state") === "saved");
    const expected = await page.evaluate(() => new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit" }).format(new Date()));
    assert.equal(await statusText(page), `✓ Saved at ${expected}`, "the time of the save, in the time of the person");
    assert.notEqual(await statusText(page), opened, "after a successful save the line shows the time of THIS save, not the one the page opened with");
    assert.equal((await page.evaluate(() => window.saves)).length, 1, "ONE send, with the fields of the form");
    const sent = (await page.evaluate(() => window.saves))[0];
    assert.equal(sent.title, "Carnet de nuit, deuxième version");
    assert.equal(sent.status, "published");
    assert.equal(sent.id, "e1");
    // At once (not after the few seconds the old bar took to notice): « Saved » at the top and an active « Save » at the bottom would contradict each other.
    await page.waitForFunction(() => document.querySelector(`[data-testid="floating-bar"] button`)?.disabled === true && document.querySelectorAll(`[data-testid="floating-bar"] button`).length === 1, null, { timeout: 1500 });
    assert.equal(await page.locator(`${bar} button`).count(), 1, "back to the one inactive button");
    assert.deepEqual(errors, []);
    await close();
  } finally { await browser.close(); }
});

test("real browser (a): the time is the one of the person, not the one of the server; an older save says the day too", { skip: skipBrowser, timeout: 120000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const iso = "2026-12-20T14:02:00.000Z";
    const paris = await open(browser, { width: 1280, lang: "fr", updatedAt: iso, timezoneId: "Europe/Paris" });
    const la = await open(browser, { width: 1280, lang: "fr", updatedAt: iso, timezoneId: "America/Los_Angeles" });
    assert.equal(await statusText(paris.page), "✓ Enregistré le 20 déc. à 15:02", "14:02 UTC is 15:02 in Paris");
    assert.equal(await statusText(la.page), "✓ Enregistré le 20 déc. à 06:02", "and 06:02 in Los Angeles");
    await paris.close(); await la.close();
    const now = new Date();
    const today = await open(browser, { width: 1280, lang: "fr", updatedAt: new Date(now.getTime() - 1000).toISOString() });
    assert.match(await statusText(today.page), /^✓ Enregistré à \d{2}:\d{2}$/, "saved today: the time alone");
    await today.close();
  } finally { await browser.close(); }
});

test("real browser (c): an error changes nothing: the message under the field, the focus on the first field in error, what was typed kept, still « Unsaved changes », the button awake", { skip: skipBrowser, timeout: 120000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const { page, errors, close } = await open(browser, { width: 1280, lang: "en" });
    // 1. The browser-side check (a required field).
    await page.locator('textarea[name="summary"]').fill("A new summary I do not want to lose");
    await page.locator('input[name="title"]').fill("");
    await page.locator(`${bar} button`).last().click();
    await page.waitForSelector("[data-field-error]");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "title", "the first field in error has the focus");
    assert.match(await page.locator("[data-field-error]").first().innerText(), /\S/, "the message is written under the field");
    assert.equal(await page.locator('textarea[name="summary"]').inputValue(), "A new summary I do not want to lose", "what was typed is kept");
    assert.equal((await page.evaluate(() => window.saves)).length, 0, "nothing was sent");
    await page.waitForFunction(() => document.querySelector('[data-testid="form-save-status"]')?.getAttribute("data-state") === "unsaved");
    assert.equal(await statusText(page), "● Unsaved changes");
    assert.equal(await page.locator(`${bar} button`).last().isDisabled(), false, "the button stays awake");
    // 2. The answer of the server with an error on a field.
    await page.locator('input[name="title"]').fill("Carnet");
    await page.evaluate(() => { window.nextAnswer = async () => ({ errors: { summary: "The summary is too long. Write at most 200 characters, for example one sentence." } }); });
    await page.locator(`${bar} button`).last().click();
    await page.waitForFunction(() => [...document.querySelectorAll("[data-field-error]")].some((e) => /too long/.test(e.textContent)));
    assert.equal(await page.locator('textarea[name="summary"]').inputValue(), "A new summary I do not want to lose", "kept after a refusal from the server");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "summary", "the focus goes to the field in error");
    await page.waitForFunction(() => document.querySelector('[data-testid="form-save-status"]')?.getAttribute("data-state") === "unsaved");
    assert.equal(await statusText(page), "● Unsaved changes", "a refused save is not a saved one");
    assert.equal(await page.locator(`${bar} button`).last().isDisabled(), false);
    // 3. A general error from the server.
    await page.evaluate(() => { window.nextAnswer = async () => ({ error: "You may not publish. Choose « Draft » or ask an editor." }); });
    await page.locator(`${bar} button`).last().click();
    await page.waitForFunction(() => /may not publish/.test(document.body.innerText));
    await page.waitForFunction(() => document.querySelector('[data-testid="form-save-status"]')?.getAttribute("data-state") === "unsaved");
    assert.equal(await statusText(page), "● Unsaved changes");
    assert.equal((await page.evaluate(() => window.saves)).length, 2, "the two sends that reached the server");
    assert.deepEqual(errors, []);
    await close();
  } finally { await browser.close(); }
});

test("real browser (b): the delete links are reached by the keyboard, keep their names, still ask first (what is lost), cancel leaves everything, confirm runs the same action", { skip: skipBrowser, timeout: 120000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const { page, errors, close } = await open(browser, { width: 1280, lang: "en" });
    const entry = page.getByRole("button", { name: "Delete the whole entry" });
    const version = page.getByRole("button", { name: "Delete this language version" });
    assert.equal(await entry.count(), 1); assert.equal(await version.count(), 1);
    // Keyboard: Tab from the last field of the form reaches the links, in the order of the page.
    await page.locator("section[aria-label='Delete']").evaluate(() => {});
    await version.focus();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.includes("Delete this language version")), true);
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.includes("Delete the whole entry")), true, "Tab goes on to the next link");
    assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== "none" || getComputedStyle(document.activeElement).boxShadow !== "none"), true, "the focus is visible");
    // Cancel: nothing runs.
    await page.keyboard.press("Enter");
    await page.waitForSelector("dialog[open]");
    assert.match(await page.locator("dialog[open]").innerText(), /Permanently delete “Carnet de nuit”\? This cannot be undone\./, "the window says what is lost");
    await page.locator("dialog[open] button", { hasText: "Cancel" }).click();
    await page.waitForFunction(() => !document.querySelector("dialog"));
    assert.deepEqual(await page.evaluate(() => window.deleted), [], "cancelled: nothing deleted");
    // Confirm: the same action runs once.
    await entry.click();
    await page.waitForSelector("dialog[open]");
    await page.locator("dialog[open] button", { hasText: "Continue" }).click();
    await page.waitForFunction(() => window.deleted.length === 1);
    assert.deepEqual(await page.evaluate(() => window.deleted), ["entry"]);
    await version.click();
    assert.match(await page.locator("dialog[open]").innerText(), /Delete this language version\? The other languages are untouched\./);
    await page.locator("dialog[open] button", { hasText: "Continue" }).click();
    await page.waitForFunction(() => window.deleted.length === 2);
    assert.deepEqual(await page.evaluate(() => window.deleted), ["entry", "version"]);
    assert.deepEqual(errors, []);
    await close();
  } finally { await browser.close(); }
});

test("real browser (a): the page the server draws is taken over without a mismatch: the bar kept from the start is drawn only once the page is in the browser", { skip: skipBrowser, timeout: 120000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const cfgHtml = serverHtml({ dict: en, lang: "en", features: FEATURES, updatedAt: new Date().toISOString(), paths: PATHS });
    assert.ok(!cfgHtml.includes('data-testid="floating-bar"'), "the server does not draw the bar (it goes to the end of the page in the browser)");
    assert.ok(cfgHtml.includes('data-testid="form-save-status"'), "the server draws the (empty) status line: it is in the page from the start");
    assert.ok(!/Saved at/.test(cfgHtml), "and no time: the time zone is the one of the browser");
    const { page, errors, close } = await open(browser, { width: 1280, hydrate: true });
    assert.deepEqual(await hydrationErrors(page), [], "no recoverable error while taking over the server page");
    assert.equal(await page.locator(`${bar} button`).count(), 1, "the bar is there once the page is live");
    assert.match(await statusText(page), /^✓ Saved at \d{2}:\d{2} (AM|PM)$/);
    assert.deepEqual(errors, []);
    await close();
  } finally { await browser.close(); }
});
