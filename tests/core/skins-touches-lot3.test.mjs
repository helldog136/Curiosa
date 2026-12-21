// T-096 lot 3: the "Adjustments" tab of the Appearance page (route /admin/appearance/touches).
//  - R2 / R4: the short path is TWO visible fields (the text font, the accent colour); everything else is folded under a line that sums it up; no more than 5 visible
//    fields in the form and 7 in an open section (the real page rendered in EN and FR, with the owner and with an advanced person);
//  - R3 / R23 / R40: ONE sticky bar, ONE main button with a precise verb, the answer next to it, one pulse on the short path; the reset is a zone of its own;
//  - R6 / R33: one accent field (no twin in the colour group), no sentence that only reassures, nothing said twice;
//  - R9–R13, R29: the visible words pass the kit of text checks (testsupport/ergonomics.mjs) in both languages, FR and EN keys in parity;
//  - R35: the owner and the Administration open the tab, the Editorial role and a role with a single right do not; each action keeps its own server check;
//  - the actions: the form saves the text font, the title font, the accent, and tells a wrong image under its field with an example.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { createSkinsRepo } from "../helpers/skins.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const K = await import("../../testsupport/ergonomics.mjs");
const S = await import("@/core/skins/service");
const A = await import("@/core/skins/appearance");
const { setSetting, getSetting } = await import("@/core/settings");
const actions = await import("@/app/admin/(panel)/appearance/actions");
const cat = createSkinsRepo();
const SKINS = path.join(db.dir, "skins");
const read = (p) => fs.readFileSync(p, "utf8");
const fr = JSON.parse(read("src/locales/fr.json"));
const en = JSON.parse(read("src/locales/en.json"));
const PAGE_FILE = "src/app/admin/(panel)/appearance/touches/page.tsx";

beforeEach(async () => {
  await db.reset();
  fs.rmSync(SKINS, { recursive: true, force: true });
  await cat.clear();
  S.clearSkinCaches();
  process.env.CURIOSA_SKINS_REPO = cat.url;
  globalThis.curiosaTestSession = null;
});
after(() => { db.close(); cat.close(); });

const resolveAsync = async (node) => {
  if (Array.isArray(node)) return Promise.all(node.map(resolveAsync));
  if (!node || typeof node !== "object" || !node.type) return node;
  if (typeof node.type === "function" && node.type.constructor.name === "AsyncFunction") return resolveAsync(await node.type(node.props));
  const children = node.props?.children;
  if (children === undefined) return node;
  return React.cloneElement(node, undefined, ...(Array.isArray(children) ? await Promise.all(children.map(resolveAsync)) : [await resolveAsync(children)]));
};
const as = async (role, { locale = "fr", advanced = false, email = `${role}-${locale}${advanced ? "-adv" : ""}@example.org` } = {}) => {
  const u = (await db.prisma.user.findUnique({ where: { email } })) ?? (await db.prisma.user.create({ data: { email, name: role, role, passwordHash: "x", locale, advanced } }));
  globalThis.curiosaTestSession = { user: { id: u.id, sv: 0 } };
  return u;
};
async function touches(opts = {}) {
  await as(opts.role ?? "owner", opts);
  const { default: Page } = await import("@/app/admin/(panel)/appearance/touches/page");
  return renderToStaticMarkup(await resolveAsync(await Page({ searchParams: Promise.resolve({}) })));
}
const install = async (id, from) => { await cat.publish(id, { from }); assert.equal((await S.installFromCatalogue(id)).ok, true); };
const esc = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
const count = (html, re) => (html.match(re) ?? []).length;

/**
 * The fields a person can type in or pick, with whether they are visible (no closed fold above them, not in a hidden block such as the fine settings of a choice that is
 * not made) and the top-level fold they are in. Radios count once per name, a list button counts as one field; hidden fields, buttons that are not lists, the search
 * of a list and anything inside a window do not count. A tiny scanner: the folds are <details>, they nest.
 */
function fields(html) {
  const out = [];
  const folds = [];   // <details> being read
  const blocks = [];  // <div> being read: hidden or not
  const names = new Set();
  let dialogs = 0;
  let top = -1;
  for (const m of html.matchAll(/<(\/?)(details|dialog|div|input|select|textarea|button)\b([^>]*)>/g)) {
    const [, close, tag, attrs] = m;
    if (tag === "details") { if (close) { folds.pop(); } else { if (folds.length === 0) top++; folds.push({ open: /\bopen(=|\s|$)/.test(attrs) }); } continue; }
    if (tag === "dialog") { dialogs += close ? -1 : 1; continue; }
    if (tag === "div") { if (close) blocks.pop(); else blocks.push(/\bhidden(=|\s|$)/.test(attrs)); continue; }
    if (close || dialogs > 0) continue;
    let field = null;
    if (tag === "input") {
      const type = attrs.match(/\btype="([^"]+)"/)?.[1] ?? "text";
      if (["hidden", "submit", "button", "file", "search"].includes(type)) continue;
      const name = attrs.match(/\bname="([^"]+)"/)?.[1] ?? "?";
      if (type === "radio") { if (names.has(name)) continue; names.add(name); }
      field = name;
    } else if (tag === "select" || tag === "textarea") field = attrs.match(/\bname="([^"]+)"/)?.[1] ?? tag;
    else if (/aria-haspopup="listbox"/.test(attrs)) field = "list";
    if (field === null) continue;
    if (blocks.some(Boolean)) continue;   // the settings of a choice that is not made
    out.push({ field, visible: folds.every((d) => d.open), fold: folds.length ? top : -1 });
  }
  return out;
}
/** The fields of each top-level fold, as if every fold was open. */
function foldFields(html) {
  const byFold = new Map();
  for (const f of fields(html)) if (f.fold >= 0) byFold.set(f.fold, [...(byFold.get(f.fold) ?? []), f.field]);
  return [...byFold.values()].map((list) => ({ fields: list }));
}
/** Every text a person reads in the page (text between tags), without the sample of the font preview and the font names. */
function visibleTexts(html) {
  const page = html.replace(/<figure[^>]*data-testid="font-preview"[\s\S]*?<\/figure>/, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<svg[\s\S]*?<\/svg>/g, "");
  return [...page.matchAll(/>([^<>]+)</g)].map((m) => m[1].replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&").trim()).filter((t) => t.length > 1);
}

async function duoRetouched() {
  await install("duo", "duo");
  await A.chooseSkin("duo");
  await setSetting("theme.accent", "#00aa00");
}

// ── R2 / R4: the short path and the budget of fields

for (const locale of ["fr", "en"]) {
  const t = makeTranslator(locale);

  test(`[${locale}] short path: TWO visible fields (the text font, the accent colour), everything else is folded under ONE line that sums it up (R2, R4, R7)`, async () => {
    const html = await touches({ locale });
    const all = fields(html);
    const shown = all.filter((f) => f.visible);
    assert.deepEqual(shown.map((f) => f.field).sort(), ["accent", "list"], "the text font (a list) and the accent: nothing else is visible");
    assert.ok(shown.length <= K.FORM_FIELDS_MAX, "at most 5 visible fields (R4)");
    assert.equal(count(html, /<details[^>]*data-more-options/g) >= 4, true, "fonts, colors, header, background: four folds");
    assert.equal(count(html, /<details[^>]*\sopen(=|\s|>)/g), 0, "all folded at the start");
    for (const title of [t("appearance.font.title"), t("appearance.touch.colors"), t("settings.header"), t("settings.layers")]) assert.ok(html.includes(`>${esc(title)}</span>`), `fold: ${title}`);
    // each fold says what it holds without being opened (R2): one short line
    const sums = [...html.matchAll(/<span class="min-w-0 truncate text-sm font-normal text-muted group-open:hidden"[^>]*>([^<]*)</g)].map((m) => m[1]);
    assert.equal(sums.length, 4);
    assert.ok(sums.every((s) => s.length > 0 && s.length <= 60), `one short line each: ${sums.join(" | ")}`);
    assert.ok(sums.includes(esc(t("appearance.touch.fonts.summary", { font: t("appearance.font.skin") }))), "the title font, said in the fold");
  });

  test(`[${locale}] every fold opened: at most 7 fields in a section (R4), with a skin of two modes retouched, and for an advanced person`, async () => {
    for (const [label, html] of [["basic", await touches({ locale })], ["advanced", await touches({ locale, advanced: true, email: `adv-${locale}@example.org` })]]) {
      const groups = foldFields(html);
      assert.ok(groups.length >= 3, label);   // the colour fold has no typed field until a colour is edited (palettes are buttons)
      for (const g of groups) assert.ok(g.fields.length <= K.SECTION_FIELDS_MAX, `${label}: a fold holds ${g.fields.length} fields: ${g.fields.join(", ")}`);
    }
    await duoRetouched();
    await setSetting("theme.palette", "both");
    const both = await touches({ locale });
    for (const g of foldFields(both)) assert.ok(g.fields.length <= K.SECTION_FIELDS_MAX, `two modes: ${g.fields.join(", ")}`);
    assert.deepEqual(fields(both).filter((f) => f.visible).map((f) => f.field), ["list"], "with a colour set per mode the accent is asked in the colour group, not twice");
  });

  test(`[${locale}] ONE accent field: the colour group has no twin of it; with two sets of colours each set keeps its own (R6, R33.7)`, async () => {
    const one = await touches({ locale });
    assert.equal(count(one, /name="accent"/g), 1, "one field named accent");
    assert.match(one, /<input(?=[^>]*id="accent-color")(?=[^>]*name="accent")(?=[^>]*form="retouches-form")(?=[^>]*type="color")/, "it belongs to the one form");
    for (const f of ["background", "accent2", "surface", "text"]) assert.match(one, new RegExp(`name="${f}"`), f);
    await duoRetouched();
    await setSetting("theme.palette", "both");
    const both = await touches({ locale });
    assert.equal(count(both, /name="accent"/g), 0, "no single accent when each mode has its own");
    assert.equal(count(both, /name="light_accent"/g), 1);
    assert.equal(count(both, /name="dark_accent"/g), 1);
    assert.match(both, /id="polices"/, "the anchor of the links to the fonts stays");
    assert.match(read("src/core/adminLinks.ts"), /APPEARANCE_FONTS_HREF = `\$\{APPEARANCE_HREF\}\/touches#polices`/);
  });

  test(`[${locale}] ONE form and ONE main button with a precise verb; the upload of a font is outside it; the reset is a zone of its own that names the loss (R3, R24)`, async () => {
    const html = await touches({ locale });
    // forms never nest
    let depth = 0;
    for (const m of html.matchAll(/<(\/?)form\b/g)) { depth += m[1] ? -1 : 1; assert.ok(depth <= 1, "a form inside a form"); }
    assert.equal(count(html, /id="retouches-form"/g), 1);
    const label = t("appearance.touch.save");
    assert.ok(!/^(OK|Valider|Soumettre|Submit|Save)$/i.test(label) && label.split(" ").length >= 2, `a verb and what it saves: ${label}`);
    const page = read(PAGE_FILE);
    assert.equal(count(page, /floating=\{floatingLabels\(t\)\}/g), 1, "one sticky bar for the page");
    assert.match(page, /submitLabel=\{t\("appearance\.touch\.save"\)\}/);
    // nothing retouched: no reset zone, no sentence that says there is nothing to reset (R33)
    assert.doesNotMatch(html, /data-testid="reset-card"/);
    await duoRetouched();
    const retouched = await touches({ locale });
    const card = retouched.match(/<section[^>]*data-testid="reset-card"[\s\S]*?<\/section>/)?.[0] ?? "";
    assert.ok(card, "the zone appears once something is retouched");
    assert.ok(card.includes(esc(t("appearance.reset.help", { name: "Duo de test" }))) || card.includes(esc(t("appearance.reset.help", { name: "Duo test" }))) || /role="tooltip"[^>]*>[^<]{20,}</.test(card), "it says what is put back, in the « ? » tip (R32), not in a paragraph");
    assert.doesNotMatch(card, /<p[^>]*class="[^"]*help[^"]*"/, "no paragraph under the title");
    assert.match(card, /border-red-500\/40[\s\S]*<button[^>]*text-red-600/, "danger edge, danger button (never the main one)");
    assert.ok(card.includes(`>${esc(t("appearance.reset.button"))}<`));
    assert.ok(retouched.indexOf('data-testid="reset-card"') > retouched.indexOf('id="retouches-form"'), "after the form, apart");
    assert.doesNotMatch(card, /bg-accent/, "never the accent-coloured main button");
    assert.match(page, /confirm=\{t\("appearance\.reset\.confirm"/, "and a confirmation that says what will be set aside");
    assert.ok(t("appearance.reset.confirm", { name: "X" }).includes("X"));
  });

  test(`[${locale}] the answer is next to the button: the sticky bar of the form, one pulse on the short path, "in progress" from the first tap (R23, R38, R40)`, () => {
    const parts = read("src/app/admin/(panel)/appearance/touchesParts.tsx");
    assert.match(parts, /onSaved=\{saved\?\.pulse\}/, "a saved form pulses");
    assert.match(parts, /usePulse</);
    assert.match(parts, /className=\{`\$\{ui\.card\} motion-pulse/, "the element that received the action is the card of the short path");
    const form = read("src/components/admin/ActionForm.tsx");
    assert.match(form, /<PendingButton type="button" onClick=\{saveAll\} pending=\{pending\} pendingLabel=\{busyLabel\} variant="primary">\{submitLabel\}/, "ONE main button, 'in progress' from PendingButton (100 ms)");
    assert.match(form, /<StickyActionBar label=\{floating\.dirty\}>/);
    assert.ok(t("appearance.touch.saving").endsWith("…"));
    // the form is rebuilt for another skin or after "reset / undo", NOT after a save (the "Saved" answer would disappear with it)
    assert.match(read(PAGE_FILE), /const formKey = JSON\.stringify\(\[view\.activeId, view\.snapshot\?\.at \?\? ""\]\);/);
  });

  test(`[${locale}] the words: no code word, short labels, no filler, no conditional wording, vouvoiement (R9–R13, R32, R33, R34)`, async () => {
    for (const html of [await touches({ locale }), await touches({ locale, advanced: true, email: `adv2-${locale}@example.org` })]) {
      for (const text of new Set(visibleTexts(html))) {
        const where = `« ${text} »`;
        if (!html.includes("name=\"__adv\"")) assert.deepEqual(K.forbiddenWords(text), [], `code word in ${where}`);   // R9 does not apply in advanced mode
        assert.deepEqual(K.fillerPhrases(text), [], `filler in ${where}`);
        assert.deepEqual(K.conditionalWording(text), [], `conditional wording in ${where}`);
        assert.deepEqual(K.retiredTerms(text, locale), [], `retired word in ${where}`);
        assert.deepEqual(K.toneProblems(text, locale), [], `tone of ${where}`);
      }
    }
    for (const k of ["appearance.touch.save", "appearance.touch.colors", "appearance.touch.quick", "appearance.touch.fonts.summary", "appearance.touch.fonts.mine", "settings.header", "settings.layers", "appearance.font.title", "appearance.font.heading", "appearance.font.body", "settings.accent", "appearance.reset.title", "appearance.reset.button"]) {
      assert.deepEqual(K.labelProblems(t(k)), [], k);
    }
    assert.ok(!/[!]/.test(t("appearance.touch.save")));
  });

  test(`[${locale}] what the page used to say only to reassure or describe is gone (R32, R33): no paragraph under the title, no "nothing to reset", no note about a button that is there`, async () => {
    const html = await touches({ locale });
    for (const k of ["appearance.touch.help", "appearance.touch.helpBasic", "appearance.reset.none", "appearance.switch.on", "appearance.font.help"]) assert.ok(!(k in (locale === "fr" ? fr : en)), `${k} is removed`);
    assert.equal(count(html, /data-testid="switch-note"/g), 0, "the Light / Dark note is only written when the button goes away");
    assert.equal(count(html, /data-testid="adjusted-notice"/g), 0);
    assert.ok(!html.includes(esc(t("appearance.fromSkin") + " (")), "no repeated label");
    // the "adjusted" notice is a pill with a "?" (a box with no action is a pill, R32)
    const page = read(PAGE_FILE);
    assert.match(page, /<StatusPill tone="warn">\{t\("appearance\.adjusted"\)\}<\/StatusPill>/);
    // the four layers are three: the background colour is not a layer with nothing to do
    assert.equal(count(page, /<LayerRow n=\{/g), 3);
  });
}

// ── FR / EN parity of the keys of the tab

test("texts: every key the tab uses exists in French and English with the same {variables}; the new keys are in both", () => {
  const files = [PAGE_FILE, "src/app/admin/(panel)/appearance/touchesParts.tsx", "src/app/admin/(panel)/appearance/FontPickers.tsx", "src/app/admin/(panel)/appearance/ColorSection.tsx"];
  const used = new Set();
  for (const f of files) for (const m of read(f).matchAll(/["'`]((?:appearance|settings|nav)\.[A-Za-z0-9_.]+)["'`]/g)) used.add(m[1]);
  for (const k of used) {
    if (k.endsWith(".")) continue;
    if (!(k in en) && !(k in fr)) continue;   // a key built from a prefix
    assert.ok(k in en, `en: ${k}`);
    assert.ok(k in fr, `fr: ${k}`);
    const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(vars(fr[k]), vars(en[k]), k);
  }
  for (const k of ["appearance.touch.save", "appearance.touch.saving", "appearance.touch.quick", "appearance.touch.colors", "appearance.touch.fonts.summary", "appearance.touch.fonts.mine"]) assert.ok(en[k] && fr[k], k);
  assert.equal(fr["appearance.touch.save"], "Enregistrer les retouches");
  assert.equal(en["appearance.touch.save"], "Save adjustments");
});

// ── R35: who opens the tab, and the server checks of each action

test("R35: the owner and the Administration open the tab; the Editorial role and a role with one editorial right are refused, with who can help; each action keeps its own check", async () => {
  const render = (role) => touches({ role, locale: "en" });
  assert.match(await render("owner"), /data-testid="quick-card"/);
  assert.match(await render("admin"), /data-testid="quick-card"/, "the Administration adjusts the look");
  await assert.rejects(() => render("editor"), "the Editorial role does not open the tab");
  const owner = await as("owner", { locale: "en", email: "owner-en@example.org" });
  const R = await import("@/core/auth/roles");
  await R.syncSystemAssignments();
  const single = await R.createRole(owner.id, { name: "Brouillons", description: "", rights: ["core:entries.edit"] });
  assert.equal(single.ok, true);
  const person = await as("editor", { locale: "en", email: "seul@example.org" });
  assert.equal((await R.setUserRoles(owner.id, person.id, [single.id])).ok, true);
  await assert.rejects(() => touches({ role: "editor", locale: "en", email: "seul@example.org" }), "one editorial right is not enough");
  // the refusal names who can help (never a person)
  const { denialText } = await import("@/core/adminDenial");
  for (const l of ["fr", "en"]) {
    const text = denialText(makeTranslator(l), "admin");
    assert.ok(text.includes("Administration"), text);
    assert.match(text, /Demandez|Ask/);
  }
  // each action keeps its own server check
  const fd = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  await as("editor", { locale: "en" });
  await assert.rejects(() => actions.saveAppearance(null, fd({ background: "#101018", accent: "#e8a23b" })), "saving is refused");
  await assert.rejects(() => actions.resetSkinAction(null, fd({ what: "reset" })), "putting the skin's values back is refused");
  await assert.rejects(() => actions.uploadFontAction(null, fd({})), "uploading a font is refused");
});

// ── the form: what it saves

test("save: the text font, the title font and the accent go with the one form; the saved values come back on the page", async () => {
  await as("owner");
  const fd = new FormData();
  for (const [k, v] of Object.entries({ background: "#101018", accent: "#e8a23b", palette: "single", glow: "none", bgPreset: "none", headerLayout: "classic", fontBody: "sys:serif", fontHeading: "sys:mono" })) fd.set(k, v);
  const r = await actions.saveAppearance(null, fd);
  assert.deepEqual(r, { ok: makeTranslator("fr")("action.saved") });
  assert.equal(await getSetting("theme.accent"), "#e8a23b");
  const html = await touches();
  assert.match(html, /name="fontBody" value="sys:serif"/);
  assert.match(html, /name="fontHeading" value="sys:mono"/);
  assert.match(html, /<input(?=[^>]*name="accent")(?=[^>]*form="retouches-form")(?=[^>]*value="#e8a23b")/);
  const en2 = await touches({ locale: "en", email: "o2@example.org" });
  assert.ok(en2.includes("Titles: System monospace"), "the fold says the title font");
});

test("save: a wrong image address is told under its field with an example, and nothing is written (R22)", async () => {
  await as("owner", { locale: "en" });
  const fd = new FormData();
  for (const [k, v] of Object.entries({ background: "#101018", accent: "#e8a23b", palette: "single", glow: "none", bgPreset: "none", headerLayout: "classic", bgImage: "ftp://nope" })) fd.set(k, v);
  const r = await actions.saveAppearance(null, fd);
  assert.ok(r.errors?.bgImage, "under the field");
  assert.ok(K.hasExample(r.errors.bgImage), r.errors.bgImage);
  assert.equal(await getSetting("theme.accent"), undefined, "nothing saved");
});

test("the image field sits in a data-setting block, so its error is written under the visible input (R22)", () => {
  assert.match(read(PAGE_FILE), /<div data-setting="bgImage"><ImageField name="bgImage"/);
});

test("no label says again what the title above it says; the preview of one mode has no second caption; the image address wraps instead of shrinking (R10, R14)", () => {
  for (const [l, d] of [["fr", fr], ["en", en]]) {
    assert.ok(!d["settings.glow"].toLowerCase().includes(d["settings.layer.glow"].toLowerCase().split(" ").at(-1)), `${l}: glow`);
    assert.notEqual(d["settings.bg"], d["settings.layer.pattern"], `${l}: pattern`);
    assert.ok(!("appearance.mock.site" in d) && !("appearance.mock.yours" in d), `${l}: caption keys gone`);
  }
  assert.match(read("src/components/admin/ImageField.tsx"), /min-w-\[12rem\] flex-1/);
});

for (const locale of ["fr", "en"]) {
  test(`[${locale}] the colour fields show their value next to the swatch; the preview speaks the language of the page and has no text written in code (R20, R29)`, async () => {
    const html = await touches({ locale, advanced: false });
    assert.match(html, /data-testid="accent-hex"[^>]*>#[0-9a-f]{6}</i, "accent value beside the swatch");
    await setSetting("theme.background", "#101018");   // a colour that is no palette: the background field is shown
    assert.match(await touches({ locale }), /data-testid="background-hex"[^>]*>#101018</i, "background value beside the swatch");
    const t = makeTranslator(locale);
    for (const k of ["appearance.mock.link", "appearance.mock.button", "appearance.mock.text"]) assert.ok(html.includes(esc(t(k))), k);
    assert.doesNotMatch(html, /Lorem ipsum/);
    assert.ok(!(locale === "en" && html.includes(">Lien<")), "no French word in the English preview");
  });
}
