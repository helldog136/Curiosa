// Visual hierarchy audit, item I5 (Settings › "Name and logo"): the texts that exist once per language (site name, tagline, presentation, footer) were drawn once per language,
// one block under the other. With several languages the tab now shows ONE set of fields, the one of the chosen language, under a language switch.
//  - NOTHING IS LOST: the other languages' fields stay in the page, `hidden`, and are sent by the same form with the same names. The inventory of the tab (every control, text, button,
//    link) is compared with the one taken from the real page of `dev` before the change (tests/fixtures/identity-tab-before.json); the pairs the form sends are the same.
//  - R4: at most 5 visible fields (the switch is not a field of the form: its radios belong to no form).
//  - R22: an error in a language that is not shown shows that language first, then gives the focus to the field; a native check reaches the hidden fields too.
//  - A site with ONE language is drawn exactly as before (no switch, no pane).
// The real-browser part draws the real core CSS and the real components (transpiled, no bundler) in Chromium; it is skipped, with its reason, when there is no Chromium.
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
const BEFORE = JSON.parse(read("tests/fixtures/identity-tab-before.json"));
const nodeRequire = createRequire(path.join(ROOT, "package.json"));
const React = nodeRequire("react");
const { renderToStaticMarkup } = nodeRequire("react-dom/server");
const h = React.createElement;

const { IdentitySection, PER_LANGUAGE_KEYS } = await import("@/app/admin/(panel)/settings/IdentitySection");

// ── The tab as the page builds it: invented content, the real French strings (the fixture was taken from a French admin) ──
const tOf = (dict) => (key, vars) => (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, v) => String(vars?.[v] ?? ""));
const config = (locales, over = {}) => ({ locales, defaultLocale: locales[0], contactEmail: "", favicon: "", logos: { wide: "", share: "", wideDark: "", squareDark: "" }, ...over });
const VALUES_BOTH = {
  "site.name": { fr: "Etoile Nord", en: "Etoile Nord" }, "site.tagline": { fr: "Un coin tranquille pour les curieux", en: "A quiet corner for the curious" },
  "site.about": { fr: "Etoile Nord est un site d'essai.", en: "Etoile Nord is a test site." }, "footer.text": { fr: "© Etoile Nord", en: "© Etoile Nord" },
};
const section = (props) => h(IdentitySection, { t: tOf(fr), advanced: false, values: VALUES_BOTH, logo: "", entity: "organization", festive: "auto", timezoneSaved: "", systemZone: "Europe/Brussels", ...props, config: props.config });
const markup = (props) => renderToStaticMarkup(section(props));
const names = (html) => [...html.matchAll(/<(?:input|textarea|select)\b[^>]*?\bname="([^"]+)"/g)].map((m) => m[1]);

/** The names a form of this tab sends, before the change: read from the fixture of the real page. */
const beforeNames = (key) => BEFORE[key].controls.filter((c) => c[2]).map((c) => c[2]);

test("setup: the fixture of the page before the change is the one of the real tab (two languages: 4 texts each, one language: 4)", () => {
  assert.ok(BEFORE.two.controls.length > BEFORE.one.controls.length);
  for (const key of PER_LANGUAGE_KEYS) {
    assert.equal(beforeNames("two").filter((n) => n.startsWith(`${key}__`)).length, 2, `${key}: one field per language, two languages`);
    assert.equal(beforeNames("one").filter((n) => n.startsWith(`${key}__`)).length, 1, `${key}: one field, one language`);
  }
});

// ── (a) Inventory, server render: the same names, nothing added to the form ──
test("inventory (a): two languages: the form of the tab has the SAME named fields as before, in the same order; the switch has no name in the form", () => {
  const html = markup({ config: config(["fr", "en"]) });
  const after = names(html).filter((n) => n !== "lang-switch");
  assert.deepEqual(after, beforeNames("two"), "same names, same order, none lost, none added");
  // The switch: radios that belong to no form (so no form sends them), a group name that is not a field name of the tab.
  const switchRadios = [...html.matchAll(/<input\b[^>]*name="lang-switch"[^>]*>/g)].map((m) => m[0]);
  assert.equal(switchRadios.length, 2);
  for (const r of switchRadios) assert.match(r, /form="curiosa-not-sent"/, "outside every form");
  assert.equal((html.match(/id="curiosa-not-sent"/g) ?? []).length, 0, "no form has that id");
});

test("inventory (a): the other language is in the page, hidden; the default language is shown (the site default, not the first one)", () => {
  for (const [locales, def] of [[["fr", "en"], "fr"], [["fr", "en"], "en"], [["en", "fr"], "fr"]]) {
    const html = markup({ config: config(locales, { defaultLocale: def }) });
    const panes = [...html.matchAll(/<div data-lang-pane="(\w+)"([^>]*)>/g)].map((m) => ({ code: m[1], hidden: /\bhidden=""/.test(m[2]) }));
    assert.ok(panes.length >= 4, "name + tagline, presentation, footer: one pane per language and per place");
    for (const p of panes) assert.equal(p.hidden, p.code !== def, `${locales.join("/")}, default ${def}: pane ${p.code}`);
    assert.deepEqual(new Set(panes.map((p) => p.code)), new Set(locales));
    const checked = html.match(/<input[^>]*name="lang-switch"[^>]*checked=""[^>]*value="(\w+)"|<input[^>]*name="lang-switch"[^>]*value="(\w+)"[^>]*checked=""/);
    assert.equal(checked?.[1] ?? checked?.[2], def, "the radio of the default language is the chosen one");
  }
  // A default that is not among the languages (stale setting): the first language, never nothing.
  const html = markup({ config: config(["fr", "en"], { defaultLocale: "de" }) });
  assert.match(html, /data-lang-pane="fr"( class="[^"]*")?>/);
  assert.doesNotMatch(html, /data-lang-pane="fr"[^>]*hidden/);
});

test("inventory (a): ONE language: drawn exactly as before: no switch, no pane, the fieldset of the name and tagline, the same names", () => {
  const html = markup({ config: config(["fr"]), values: { "site.name": { fr: "Etoile Nord" }, "site.tagline": { fr: "Un coin tranquille pour les curieux" }, "site.about": { fr: "Etoile Nord est un site d'essai." }, "footer.text": { fr: "© Etoile Nord" } } });
  assert.deepEqual(names(html), beforeNames("one"));
  assert.doesNotMatch(html, /data-lang-|lang-switch|curiosa-not-sent|data-segmented-mark/);
  assert.match(html, /<fieldset class="space-y-4"><div>[\s\S]*?site\.name__fr[\s\S]*?site\.tagline__fr[\s\S]*?<\/fieldset>/);
  assert.doesNotMatch(html.match(/<fieldset class="space-y-4">[\s\S]*?<\/fieldset>/)[0], /<legend/, "no language legend with one language (as before)");
  assert.doesNotMatch(html, /Français —/, "no language suffix on the labels (as before)");
});

test("inventory (a): advanced mode keeps its extra fields (time zone) and the festive choice; the same texts per language", () => {
  const html = markup({ config: config(["fr", "en"]), advanced: true, timezoneSaved: "Europe/Brussels" });
  const list = names(html);
  for (const n of ["timezone", "contactEmail", "adminFestive", "favicon", "logoShare", "site.about__fr", "site.about__en", "footer.text__fr", "footer.text__en", "site.name__en", "site.tagline__en"]) assert.ok(list.includes(n), n);
  assert.equal(list.filter((n) => n === "lang-switch").length, 2);
  assert.match(html, /name="timezone"[^>]*value="Europe\/Brussels"/);
});

// ── (b) What is shown in each language and what the marks say ──
test("marks (b): a language with nothing written is marked « vide » on the switch from the first paint; one with something is not; the shown one is never marked", () => {
  const empty = { "site.name": { fr: "Etoile Nord" }, "site.tagline": { fr: "Un coin" }, "site.about": {}, "footer.text": {} };
  const html = markup({ config: config(["fr", "en"]), values: empty });
  const marks = [...html.matchAll(/data-segmented-mark=""><span aria-hidden="true">([^<]*)<\/span>([^<]*)<\/span>/g)].map((m) => m[1] + m[2]);
  assert.deepEqual(marks, [`○${fr["settings.langEmpty"]}`], "only English, only « empty »");
  assert.match(html, /<label(?:(?!<\/label>)[\s\S])*English(?:(?!<\/label>)[\s\S])*data-segmented-mark/, "the mark is inside the label of English");
  // Both filled, or only the footer filled in the other language: no mark.
  assert.doesNotMatch(markup({ config: config(["fr", "en"]) }), /data-segmented-mark/);
  assert.doesNotMatch(markup({ config: config(["fr", "en"]), values: { ...empty, "footer.text": { en: "© Etoile Nord" } } }), /data-segmented-mark/, "one text in a language is enough");
  // The default language being empty is not marked either: it is the one on screen.
  assert.doesNotMatch(markup({ config: config(["fr", "en"]), values: { "site.name": { en: "x" } } }).match(/Français[\s\S]{0,60}/)?.[0] ?? "", /data-segmented-mark/);
});

test("more than 4 languages: a list (no radios), without a name (not sent), the marks written in the option; 2 to 4: buttons", () => {
  const six = ["fr", "en", "es", "de", "it", "nl"];
  const html = markup({ config: config(six), values: { "site.name": { fr: "Etoile Nord" }, "site.tagline": {}, "site.about": {}, "footer.text": {} } });
  assert.doesNotMatch(html, /name="lang-switch"/, "no buttons");
  const select = html.match(/<select\b[^>]*>/)?.[0] ?? "";
  assert.ok(select && !/name=/.test(select), "the list has no name: no form sends it");
  assert.equal((html.match(/<option\b/g) ?? []).length, 6);
  assert.match(html, /<option value="en">[^<]*— vide<\/option>/, "the mark is in the option");
  assert.doesNotMatch(html, /<option value="fr">[^<]*vide/);
  assert.deepEqual(names(html).filter((n) => n.startsWith("site.name__")), six.map((l) => `site.name__${l}`), "all six names are in the form");
  for (const k of [2, 3, 4]) assert.match(markup({ config: config(six.slice(0, k)) }), /name="lang-switch"/, `${k} languages: buttons`);
});

// ── (c) Roles (R35): who can open the tab is unchanged ──
test("roles (c): the tab is on the settings page: owner and administration open it, editors and a role with one right do not, before and after", async () => {
  const A = await import("@/core/adminAccess");
  const { systemRights, rightsCatalogue } = await import("@/core/auth/rights");
  const CAT = rightsCatalogue([]);
  const person = (name, level, extra = []) => ({ id: `u-${name}`, email: `${name}@example.test`, name, level, roles: [level], rights: new Set([...systemRights(level, CAT), ...extra]), locale: null, advanced: false, totp: true, passkeys: 0, twoFactor: true, needsTwoFactor: false, mustChangePassword: false });
  const open = (p) => A.canOpen(p, "/admin/settings");
  assert.equal(open(person("Camille", "owner")), true, "owner");
  assert.equal(open(person("lune_douce", "admin")), true, "administration");
  assert.equal(open(person("etoile_nord", "editor")), false, "editors");
  assert.equal(open(person("custom_one_right", "none", ["core:entries.edit"])), false, "a custom role with a single right");
  const page = read("src/app/admin/(panel)/settings/page.tsx");
  assert.match(page, /await adminCtx\("admin"\)/, "the page keeps its own gate");
  assert.match(read("src/app/admin/(panel)/settings/actions.ts"), /await adminCtx\("admin"\)/, "and so does the action that saves it");
  assert.match(page, /<IdentitySection /);
});

test("source: the action that saves reads every language's field by name, unchanged; the switch adds nothing to it", () => {
  const actions = read("src/app/admin/(panel)/settings/actions.ts");
  assert.match(actions, /for \(const locale of locales\) \{\s*const value = String\(formData\.get\(`\$\{key\}__\$\{locale\}`\) \?\? ""\)\.trim\(\)\.slice\(0, 20000\);/);
  assert.doesNotMatch(actions, /lang-switch/);
  assert.deepEqual([...PER_LANGUAGE_KEYS], ["site.name", "site.tagline", "site.about", "footer.text"]);
  const page = read("src/app/admin/(panel)/settings/page.tsx");
  assert.match(page, /const TRANSLATABLE = \["site\.name", "site\.tagline", "site\.about", "footer\.text", "privacy\.extra"\] as const;/, "the page still loads every text");
});

test("texts: the two new words exist in both languages, short, no colon, neutral", () => {
  for (const k of ["settings.langEmpty", "settings.langFix"]) {
    assert.ok(en[k] && fr[k], k);
    for (const d of [en, fr]) { assert.ok(d[k].length <= 60); assert.doesNotMatch(d[k], /[:!]/); }
  }
  assert.deepEqual([en["settings.langEmpty"], fr["settings.langEmpty"], en["settings.langFix"], fr["settings.langFix"]], ["empty", "vide", "to fix", "à corriger"]);
  assert.equal(en["entries.language"], "Language");
  assert.equal(fr["entries.language"], "Langue");
});

// ── real Chromium ──
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: real render not tried";

// A tiny module loader: the REAL component files, transpiled, for the browser page (no bundler, no dependency).
const SRC_EXT = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];
const resolveSrc = (from, spec) => {
  const base = spec.startsWith("@/") ? path.join(ROOT, "src", spec.slice(2)) : path.resolve(path.dirname(from), spec);
  for (const e of SRC_EXT) { const f = base + e; if (fs.existsSync(f) && fs.statSync(f).isFile()) return f; }
  throw new Error(`cannot resolve ${spec} from ${from}`);
};
function graph(entries) {
  const out = new Map();
  const visit = (file) => {
    if (out.has(file)) return;
    if (file.endsWith(".json")) { out.set(file, { code: `module.exports = { __esModule: true, default: ${fs.readFileSync(file, "utf8")} };`, deps: new Map() }); return; }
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

async function browserPage() {
  const G = graph(["src/app/admin/(panel)/settings/IdentitySection.tsx", "src/components/admin/FieldErrors.tsx", "src/components/admin/nativeValidation.ts"]);
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const css = await coreCss();
  const nm = (p) => read(path.join("node_modules", p));
  const defs = {
    "ext:react": nm("react/cjs/react.production.js"), "ext:react/jsx-runtime": nm("react/cjs/react-jsx-runtime.production.js"), "ext:react-dom": nm("react-dom/cjs/react-dom.production.js"),
    "ext:react-dom/client": nm("react-dom/cjs/react-dom-client.production.js"), "ext:scheduler": nm("scheduler/cjs/scheduler.production.js"),
  };
  const links = {};
  for (const [file, { code, deps }] of G) { defs[file] = code; links[file] = Object.fromEntries(deps); }
  const table = Object.entries(defs).map(([k, src]) => `${JSON.stringify(k)}: function (module, exports, require, process) {\n${src}\n}`).join(",\n");
  const abs = (f) => JSON.stringify(path.join(ROOT, f));
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body class="bg-bg text-fg">
<main class="mx-auto max-w-3xl p-4 md:p-8"><div id="root" data-tab="site"></div><button id="elsewhere" class="mt-4 rounded border p-2">Elsewhere</button></main>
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
  window.mount = (cfg) => {
    const { IdentitySection } = load(${abs("src/app/admin/(panel)/settings/IdentitySection.tsx")});
    const dict = cfg.dict;
    const t = (key, vars) => (dict[key] ?? key).replace(/\\{(\\w+)\\}/g, (_, v) => String(vars?.[v] ?? ""));
    window.H = { ...load(${abs("src/components/admin/FieldErrors.tsx")}), ...load(${abs("src/components/admin/nativeValidation.ts")}) };
    createRoot(document.getElementById("root")).render(React.createElement("form", { id: "f", noValidate: true, method: "post" }, React.createElement(IdentitySection, { t, advanced: false, logo: "", entity: "organization", festive: "auto", timezoneSaved: "", systemZone: "Europe/Brussels", ...cfg.props })));
  };
  window.ready = true;
</script></body></html>`;
}

async function open(browser, width, props, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const body = await browserPage();
  await page.route("http://identity.test/**", (route) => (route.request().url().includes("/api/") ? route.fulfill({ status: 404, body: "" }) : route.fulfill({ contentType: "text/html", body })));
  await page.goto("http://identity.test/admin/settings");
  await page.waitForFunction(() => window.ready === true);
  await page.evaluate(([dict, p]) => window.mount({ dict, props: p }), [fr, props]);
  await page.waitForSelector('[name="site.name__fr"], [name="site.name__en"]', { state: "attached" });
  await page.waitForTimeout(150);
  return { page, errors, close: () => ctx.close() };
}
const props2 = (over = {}) => ({ config: config(["fr", "en"]), values: VALUES_BOTH, ...over });

/** The inventory of the tab taken from the live DOM: the same function (and the same shape) as the one that produced the fixture on the real page. */
const collect = () => {
  const form = document.getElementById("f");
  const root = form;
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
  const controls = [...root.querySelectorAll("input, textarea, select")].filter((el) => el.form === form).map((el) => {
    const lab = el.id ? txt(document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) : "";
    const radioLabel = el.type === "radio" ? txt(el.closest("label")) : "";
    return [el.tagName.toLowerCase(), el.type || "", el.name || "", el.id, el.type === "radio" || el.type === "checkbox" ? (el.checked ? el.value : null) : el.value, lab || radioLabel];
  });
  const texts = [...root.querySelectorAll("*")].filter((e) => !e.children.length && !["SCRIPT", "STYLE", "INPUT", "TEXTAREA", "OPTION", "NOSCRIPT"].includes(e.tagName) && txt(e) && !/ Go libres |^Voir le détail$/.test(txt(e))).map(txt);
  const links = [...root.querySelectorAll("a[href]:not([href='/admin#storage']), button")].map((el) => [el.tagName.toLowerCase(), txt(el) || el.getAttribute("aria-label") || el.title, el.getAttribute("href") || ""]);
  const summaries = [...root.querySelectorAll("summary")].map((s) => txt(s));
  const headings = [...root.querySelectorAll("h3")].map(txt);
  return { controls, texts, links, summaries, headings };
};
const multiset = (a) => a.map((x) => JSON.stringify(x)).sort();
const diff = (after, before) => { const b = multiset(before); return multiset(after).filter((x) => { const i = b.indexOf(x); if (i < 0) return true; b.splice(i, 1); return false; }); };
/** The pairs a form sends: named controls, a radio or a box only when ticked. */
const pairsOf = (controls) => controls.filter((c) => c[2] && (c[1] !== "radio" && c[1] !== "checkbox" || c[4] !== null)).map((c) => [c[2], c[4]]);
const formPairs = (page) => page.evaluate(() => { const out = []; for (const [k, v] of new FormData(document.getElementById("f")).entries()) out.push([k, String(v)]); return out; });
const sorted = (pairs) => multiset(pairs);

const shownNames = (page) => page.evaluate(() => {
  const vis = (e) => e.checkVisibility({ checkVisibilityCSS: true });
  const form = document.getElementById("f");
  const hiddenNames = new Set([...form.querySelectorAll('input[type="hidden"]')].map((i) => i.name));
  const out = new Set();
  for (const el of form.querySelectorAll("input, textarea, select")) {
    if (el.type === "hidden" || el.type === "file" || el.form !== form || !vis(el)) continue;
    const key = el.type === "radio" || el.type === "checkbox" ? `group:${el.name}` : el.name || (hiddenNames.has(el.id) ? el.id : "");
    if (key) out.add(`${key}${el.closest("details") ? " (folded)" : ""}`);
  }
  return [...out];
});
const chosen = (page) => page.evaluate(() => [...document.querySelectorAll('[name="lang-switch"]')].find((r) => r.checked)?.value ?? document.querySelector("[data-lang-switch] select")?.value);
/** Not `hidden` (a pane inside a closed fold is not visible whatever the language: this one only says what the switch decided). */
const paneOn = (page, code) => page.evaluate((c) => [...document.querySelectorAll(`[data-lang-pane="${c}"]`)].map((p) => !p.hidden), code);
const paneShown = (page, code) => page.evaluate((c) => [...document.querySelectorAll(`[data-lang-pane="${c}"]`)].map((p) => p.checkVisibility({ checkVisibilityCSS: true })), code);

test("real browser (d): two languages: the inventory is the one of the page before, plus the switch only; the form sends the same pairs; 5 visible fields (1280 and 390 px)", { skip: skipBrowser, timeout: 180000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const width of [1280, 390]) {
      const { page, errors, close } = await open(browser, width, props2());
      const label = `${width}px`;
      const inv = await page.evaluate(collect);
      assert.deepEqual(diff(inv.controls, BEFORE.two.controls), [], `${label}: no control added to the form`);
      assert.deepEqual(diff(BEFORE.two.controls, inv.controls), [], `${label}: no control lost: same names, ids, values, labels`);
      assert.deepEqual(diff(inv.links, BEFORE.two.links), [], `${label}: no button or link added`);
      assert.deepEqual(diff(BEFORE.two.links, inv.links), [], `${label}: no button or link lost`);
      assert.deepEqual(inv.summaries, BEFORE.two.summaries, `${label}: same folds`);
      assert.deepEqual(inv.headings, BEFORE.two.headings, `${label}: same headings`);
      // Texts: the two language legends become the two buttons of the switch (same words), and the switch adds its name and the ✓ of the chosen one.
      assert.deepEqual(diff(inv.texts, BEFORE.two.texts), [`"${fr["entries.language"]}"`, '"✓"', '"✓"'], `${label}: only the name of the switch and its two ✓ (one per button, shown for the chosen one) are new`);
      assert.deepEqual(diff(BEFORE.two.texts, inv.texts), [], `${label}: no text lost`);
      // What the form sends: exactly the pairs of the page before; the switch is not among them.
      const sent = await formPairs(page);
      assert.deepEqual(sorted(sent), sorted(pairsOf(BEFORE.two.controls)), `${label}: the same pairs`);
      assert.ok(!sent.some(([k]) => k === "lang-switch"), `${label}: the switch is not sent`);
      for (const k of ["site.name", "site.tagline", "site.about", "footer.text"]) for (const l of ["fr", "en"]) assert.ok(sent.some(([n, v]) => n === `${k}__${l}` && v === VALUES_BOTH[k][l]), `${label}: ${k}__${l} is sent with its saved value`);
      // R4: at most 5 visible fields on the short path (folds closed), the language switch not counted (it holds no value of the form).
      const shown = await shownNames(page);
      const outside = shown.filter((s) => !s.endsWith("(folded)")).sort();
      assert.deepEqual(outside, ["group:entityType", "logo", "logoWide", "site.name__fr", "site.tagline__fr"], `${label}: the fields of the short path`);
      assert.ok(outside.length <= 5, `${label}: R4, at most 5 visible fields (${outside.length})`);
      assert.equal(await chosen(page), "fr", `${label}: the default language is chosen`);
      assert.deepEqual(await paneShown(page, "en"), [false, false, false], `${label}: every English pane is hidden`);
      assert.deepEqual(await paneShown(page, "fr"), [true, true, true]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${label}: no sideways scroll`);
      assert.deepEqual(errors, [], `${label}: no script error`);
      await close();
    }
  } finally { await browser.close(); }
});

test("real browser (e): choosing a language shows its fields only; mouse and keyboard (arrows) both work; nothing is sent differently; targets of 44 px; the switch never makes the form 'changed'", { skip: skipBrowser, timeout: 180000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const width of [1280, 390]) {
      const { page, errors, close } = await open(browser, width, props2());
      const label = `${width}px`;
      const before = sorted(await formPairs(page));
      // Targets
      for (const r of await page.locator('[name="lang-switch"]').all()) {
        const b = await r.evaluate((e) => { const l = e.closest("label").getBoundingClientRect(); return { w: l.width, h: l.height }; });
        assert.ok(b.h >= 44 && b.w >= 44, `${label}: a button of the switch is a 44 px target (${b.w} x ${b.h})`);
      }
      assert.equal(await page.getByRole("radiogroup").count(), 0, "(native radios in a fieldset: the group is the fieldset)");
      assert.equal(await page.getByRole("radio", { name: "English" }).count(), 1, `${label}: the button has its name`);
      // Mouse
      await page.getByText("English", { exact: true }).click();
      assert.equal(await chosen(page), "en");
      assert.deepEqual(await paneShown(page, "fr"), [false, false, false]);
      assert.deepEqual(await paneShown(page, "en"), [true, true, true]);
      assert.deepEqual(sorted(await formPairs(page)), before, `${label}: choosing a language changes nothing in what the form sends`);
      assert.equal(await page.locator("#site\\.name__en").inputValue(), "Etoile Nord");
      assert.equal(await page.locator("#site\\.tagline__en").inputValue(), "A quiet corner for the curious");
      assert.equal(await page.evaluate(() => document.getElementById("f").dataset.dirty ?? null), null);
      // The chosen one carries a ✓ (a shape, not only the colour)
      assert.notEqual(await page.locator('[name="lang-switch"][value="en"]').evaluate((e) => getComputedStyle(e.nextElementSibling).display), "none", `${label}: ✓ in front of the chosen one`);
      assert.equal(await page.locator('[name="lang-switch"][value="fr"]').evaluate((e) => getComputedStyle(e.nextElementSibling).display), "none", `${label}: and not in front of the other`);
      // Keyboard: the arrows move inside the group (Tab leaves it), the pane follows.
      await page.locator('[name="lang-switch"][value="en"]').focus();
      await page.keyboard.press("ArrowLeft");
      assert.equal(await chosen(page), "fr", `${label}: ArrowLeft → the previous language`);
      assert.deepEqual(await paneShown(page, "fr"), [true, true, true]);
      await page.keyboard.press("ArrowRight");
      assert.equal(await chosen(page), "en", `${label}: ArrowRight → the next language`);
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "site.name__en", `${label}: Tab goes on to the next field, in the shown language`);
      // Typing in a language that was hidden, then back: both values are sent, the others unchanged.
      await page.fill("#site\\.name__en", "North Star");
      await page.getByText("Français", { exact: true }).click();
      await page.fill("#site\\.tagline__fr", "Un coin calme");
      const sent = await formPairs(page);
      const get = (k) => sent.find(([n]) => n === k)?.[1];
      assert.equal(get("site.name__en"), "North Star");
      assert.equal(get("site.tagline__fr"), "Un coin calme");
      assert.equal(get("site.name__fr"), "Etoile Nord");
      assert.equal(get("site.tagline__en"), "A quiet corner for the curious");
      assert.equal(sent.length, JSON.parse(JSON.stringify(before)).length, `${label}: the same number of pairs`);
      assert.deepEqual(errors, [], `${label}: no script error`);
      await close();
    }
  } finally { await browser.close(); }
});

test("real browser (f): one language written, the other empty: the switch says so on the language that is not shown, and takes it away once something is written; one language only → no switch, same inventory as before", { skip: skipBrowser, timeout: 180000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const only = { "site.name": { fr: "Etoile Nord" }, "site.tagline": { fr: "Un coin" }, "site.about": {}, "footer.text": {} };
    let { page, errors, close } = await open(browser, 1280, props2({ values: only }));
    const mark = (code) => page.locator(`[name="lang-switch"][value="${code}"]`).evaluate((e) => e.closest("label").querySelector("[data-segmented-mark]")?.textContent ?? null);
    assert.equal(await mark("en"), `○${fr["settings.langEmpty"]}`, "English is empty: marked");
    assert.equal(await mark("fr"), null, "French is shown: not marked");
    assert.equal(await page.getByRole("radio", { name: /English.*vide/ }).count(), 1, "the mark is part of the name of the button (screen readers)");
    await page.getByText("English", { exact: true }).click();
    assert.equal(await mark("en"), null, "the shown language is not marked");
    assert.equal(await mark("fr"), null, "French is filled");
    await page.fill("#site\\.name__en", "North Star");
    await page.getByText("Français", { exact: true }).click();
    assert.equal(await mark("en"), null, "something written in English: no mark any more");
    await page.getByText("English", { exact: true }).click();
    await page.fill("#site\\.name__en", "");
    await page.getByText("Français", { exact: true }).click();
    assert.equal(await mark("en"), `○${fr["settings.langEmpty"]}`, "emptied again: marked again");
    assert.deepEqual(errors, []);
    await close();

    // One language: no switch, the inventory of the page before.
    ({ page, errors, close } = await open(browser, 1280, { config: config(["fr"]), values: { "site.name": { fr: "Etoile Nord" }, "site.tagline": { fr: "Un coin tranquille pour les curieux" }, "site.about": { fr: "Etoile Nord est un site d'essai." }, "footer.text": { fr: "© Etoile Nord" } } }));
    const inv = await page.evaluate(collect);
    assert.deepEqual(diff(inv.controls, BEFORE.one.controls), []); assert.deepEqual(diff(BEFORE.one.controls, inv.controls), []);
    assert.deepEqual(diff(inv.texts, BEFORE.one.texts), [], "no text added"); assert.deepEqual(diff(BEFORE.one.texts, inv.texts), [], "no text lost");
    assert.deepEqual(diff(inv.links, BEFORE.one.links), []); assert.deepEqual(diff(BEFORE.one.links, inv.links), []);
    assert.equal(await page.locator("[data-lang-switch], [data-lang-pane], [name=lang-switch]").count(), 0);
    assert.deepEqual(sorted(await formPairs(page)), sorted(pairsOf(BEFORE.one.controls)));
    assert.deepEqual((await shownNames(page)).filter((s) => !s.endsWith("(folded)")).sort(), ["group:entityType", "logo", "logoWide", "site.name__fr", "site.tagline__fr"]);
    assert.deepEqual(errors, []);
    await close();
  } finally { await browser.close(); }
});

test("real browser (g): an error in a language that is not shown shows that language BEFORE the focus goes to the field (R22); an error in the shown one stays; a native check reaches the hidden fields", { skip: skipBrowser, timeout: 180000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const { page, errors, close } = await open(browser, 1280, props2());
    const mark = (code) => page.locator(`[name="lang-switch"][value="${code}"]`).evaluate((e) => e.closest("label").querySelector("[data-segmented-mark]")?.textContent ?? null);
    // (1) French shown, an error on the English tagline (what `useFieldErrorsDom` does: aria-invalid on the field): English is shown at once, the focus goes there.
    const synced = await page.evaluate(async () => {
      document.getElementById("site.tagline__en").setAttribute("aria-invalid", "true");
      await new Promise((r) => queueMicrotask(r)); // the observer has run, before any frame
      const shownNow = [...document.querySelectorAll('[data-lang-pane="en"]')].map((p) => !p.hidden);
      window.H.focusFirstError(document.getElementById("f"));
      return { shownNow, focus: document.activeElement?.id };
    });
    assert.deepEqual(synced.shownNow, [true, true, true], "English is shown in the same turn as the error");
    assert.equal(synced.focus, "site.tagline__en", "and the focus is in the field in error");
    assert.equal(await chosen(page), "en");
    assert.deepEqual(await paneShown(page, "fr"), [false, false, false]);
    // (2) The error goes away when the field is corrected: nothing else moves.
    await page.evaluate(() => document.getElementById("site.tagline__en").removeAttribute("aria-invalid"));
    await page.waitForTimeout(100);
    assert.equal(await chosen(page), "en", "no jump back");
    // (3) Errors in both: the one that is shown keeps the screen; the other is marked « à corriger » on the switch; the focus goes to the shown one, even when the hidden one comes first.
    await page.evaluate(() => { for (const id of ["site.name__fr", "site.name__en"]) document.getElementById(id).setAttribute("aria-invalid", "true"); });
    await page.waitForTimeout(100);
    assert.equal(await chosen(page), "en", "English has an error and is shown: it stays");
    assert.equal(await mark("fr"), `⚠${fr["settings.langFix"]}`, "French (not shown, in error) is marked");
    assert.equal(await mark("en"), null);
    await page.evaluate(() => document.getElementById("elsewhere").focus());
    assert.equal(await page.evaluate(() => { window.H.focusFirstError(document.getElementById("f")); return document.activeElement?.id; }), "site.name__en", "the first field in error that is ON SCREEN gets the focus (French comes first in the page, but is hidden)");
    await page.evaluate(() => { for (const id of ["site.name__fr", "site.name__en"]) document.getElementById(id).removeAttribute("aria-invalid"); });
    await page.waitForTimeout(100);
    assert.equal(await mark("fr"), null, "the mark goes with the error");
    // (4) The native check (the form is sent with `noValidate`): a field that fails its check in a hidden language is checked like the others, and a field of a hidden TAB is not.
    await page.getByText("Français", { exact: true }).click();
    await page.evaluate(() => document.getElementById("site.name__en").setCustomValidity("x"));
    const checked = () => page.evaluate(() => window.H.validatableFields(document.getElementById("f")).filter((f) => f.name.startsWith("site.name")).map((f) => f.name));
    assert.deepEqual(await checked(), ["site.name__fr", "site.name__en"], "the hidden language is part of the fields to check");
    assert.equal(await page.evaluate(() => window.H.validatableFields(document.getElementById("f")).find((f) => f.name === "site.name__en").validity.valid), false);
    await page.evaluate(() => { document.getElementById("root").style.display = "none"; });
    assert.deepEqual(await checked(), [], "inside a hidden tab, nothing is checked (as before)");
    await page.evaluate(() => { document.getElementById("root").style.display = ""; });
    assert.deepEqual(errors, []);
    await close();
  } finally { await browser.close(); }
});

test("real browser (h): more than 4 languages: a list; same behaviour; not sent; 44 px; the marks in the options", { skip: skipBrowser, timeout: 180000 }, async () => {
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    const six = ["fr", "en", "es", "de", "it", "nl"];
    const values = { "site.name": { fr: "Etoile Nord", es: "Estrella Norte" }, "site.tagline": {}, "site.about": {}, "footer.text": {} };
    for (const width of [1280, 390]) {
      const { page, errors, close } = await open(browser, width, { config: config(six), values });
      const label = `${width}px`;
      const before = sorted(await formPairs(page));
      assert.equal(await page.locator('[name="lang-switch"]').count(), 0, `${label}: no buttons`);
      const select = page.getByRole("combobox", { name: fr["entries.language"] });
      assert.equal(await select.count(), 1, `${label}: the list has a name`);
      assert.ok((await select.evaluate((e) => e.getBoundingClientRect().height)) >= 44, `${label}: 44 px`);
      assert.equal(await select.evaluate((e) => e.name || null), null);
      const options = await select.locator("option").allTextContents();
      assert.deepEqual(options.filter((o) => /vide/.test(o)).map((o) => o.split(" ")[0]), ["English", "Deutsch", "Italiano", "Nederlands"], `${label}: the languages with nothing written carry the mark`);
      await select.selectOption("es");
      assert.deepEqual(await paneOn(page, "es"), [true, true, true]);
      assert.deepEqual(await paneOn(page, "fr"), [false, false, false]);
      assert.equal(await page.locator("#site\\.name__es").inputValue(), "Estrella Norte");
      assert.deepEqual(sorted(await formPairs(page)), before, `${label}: nothing changes in what is sent`);
      // Errors in the shown language AND in another one: the other is named under the list (a list does not show it otherwise); nothing when there is none.
      assert.equal(await page.locator("[data-lang-failing]").count(), 0, `${label}: nothing written under the list without an error`);
      await page.evaluate(() => { for (const id of ["site.name__es", "site.name__de"]) document.getElementById(id).setAttribute("aria-invalid", "true"); });
      await page.waitForTimeout(100);
      assert.equal(await select.inputValue(), "es", `${label}: the shown language has an error: it stays`);
      assert.equal(await page.locator("[data-lang-failing]").textContent(), "⚠Deutsch à corriger", `${label}: the other one is named`);
      await page.evaluate(() => { for (const id of ["site.name__es", "site.name__de"]) document.getElementById(id).removeAttribute("aria-invalid"); });
      await page.waitForTimeout(100);
      assert.equal(await page.locator("[data-lang-failing]").count(), 0, `${label}: gone with the error`);
      const sent = await formPairs(page);
      for (const l of six) assert.ok(sent.some(([n]) => n === `site.name__${l}`), `${label}: site.name__${l} is sent`);
      assert.deepEqual(errors, [], `${label}: no script error`);
      await close();
    }
  } finally { await browser.close(); }
});
