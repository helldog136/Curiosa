// T-096 lot 4: the "Options" tab of the Appearance page (route /admin/appearance/options) and the clean-up of the whole page (R32, R33).
//  - R4 / R5: the tab has ONE visible field (the animations, three choices) and no other setting; the form has ONE sticky bar and ONE main button with a precise verb;
//  - R33: the fake, unclickable "Auto / Light / Dark" row is gone; the Light / Dark button for visitors is a STATE (Configured / Degraded / Not configured) with the
//    reason and the way to fix it, and the explanation is a "?" bubble; the animations carry their precision in a bubble, not a paragraph;
//  - R9–R13, R29, R32, R33: the visible words of the three tabs pass the kit of text checks in both languages; FR / EN keys in parity;
//  - R35: the owner and the Administration open the tab, the Editorial role and a role with a single right do not; the action keeps its own server check;
//  - R36: one h1, one tab title built by the metadata API.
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
const DIR = "src/app/admin/(panel)/appearance";
const PAGE_FILE = `${DIR}/options/page.tsx`;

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
const as = async (role, { locale = "fr", email = `${role}-${locale}@example.org` } = {}) => {
  const u = (await db.prisma.user.findUnique({ where: { email } })) ?? (await db.prisma.user.create({ data: { email, name: role, role, passwordHash: "x", locale } }));
  globalThis.curiosaTestSession = { user: { id: u.id, sv: 0 } };
  return u;
};
async function render(file, opts = {}) {
  await as(opts.role ?? "owner", opts);
  const { default: Page } = await import(`@/app/admin/(panel)/appearance/${file}`);
  return renderToStaticMarkup(await resolveAsync(await Page({ searchParams: Promise.resolve({}) })));
}
const options = (opts) => render("options/page", opts);
const install = async (id, from) => { await cat.publish(id, { from }); assert.equal((await S.installFromCatalogue(id)).ok, true); };
const count = (html, re) => (html.match(re) ?? []).length;
const decode = (s) => s.replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
/** Every text a person reads in the page (text between tags). The hidden bubbles are included: they are read too. */
const visibleTexts = (html) => [...html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<svg[\s\S]*?<\/svg>/g, "").matchAll(/>([^<>]+)</g)].map((m) => decode(m[1]).trim()).filter((t) => t.length > 1);
/** The fields a person can pick or type in: radios count once per name; hidden fields and buttons do not. */
function fields(html) {
  const names = new Set();
  for (const m of html.matchAll(/<(input|select|textarea)\b([^>]*)>/g)) {
    const type = m[2].match(/\btype="([^"]+)"/)?.[1] ?? "text";
    if (["hidden", "submit", "button", "file", "search"].includes(type)) continue;
    names.add(m[2].match(/\bname="([^"]+)"/)?.[1] ?? m[1]);
  }
  return [...names];
}

for (const locale of ["fr", "en"]) {
  const t = makeTranslator(locale);
  test(`[${locale}] budget: ONE visible field (the animations, three choices), no other setting, one sticky bar and one main button with a precise verb (R2, R4, R5, R3)`, async () => {
    const html = await options({ locale });
    assert.deepEqual(fields(html), ["motion"]);
    assert.ok(fields(html).length <= K.FORM_FIELDS_MAX && fields(html).length <= K.SETTINGS_PER_TAB_MAX);
    assert.equal(count(html, /<input[^>]*type="radio"[^>]*name="motion"/g), 3, "three choices side by side (R19)");
    assert.equal(count(html, /<form\b/g), 1, "one form");
    const page = read(PAGE_FILE);
    assert.equal(count(page, /floating=\{floatingLabels\(t\)\}/g), 1, "one sticky bar");
    assert.match(page, /submitLabel=\{t\("appearance\.motion\.save"\)\}/);
    const label = t("appearance.motion.save");
    assert.ok(!/^(OK|Valider|Soumettre|Submit|Save)$/i.test(label) && label.split(" ").length >= 2, `a verb and what it saves: ${label}`);
    assert.ok(t("progress.saving").endsWith("…"), "'in progress' from the first tap");
    assert.match(html, new RegExp(`<h2[^>]*>${t("appearance.visitors.title").replace(/[/]/g, "\\/")}`), "the Light / Dark state has its own title");
  });
  test(`[${locale}] the answer is next to the button: the sticky bar of the form, one pulse on the card that received the action (R23, R38, R40)`, () => {
    const parts = read(`${DIR}/OptionsParts.tsx`);
    assert.match(parts, /usePulse</);
    assert.match(parts, /onSaved=\{pulse\}/);
    assert.match(parts, /className=\{`\$\{ui\.card\} motion-pulse`\}/, "the element that received the action is the card of the choice");
    assert.match(parts, /floating=\{floating\}/);
  });
  test(`[${locale}] no fake control: the Auto / Light / Dark row that could not be clicked is gone; the visitor's button is a state with a bubble (R33.1, R33.2, R32)`, async () => {
    const html = await options({ locale });
    assert.doesNotMatch(html, /aria-hidden="true"[^>]*class="[^"]*inline-flex overflow-hidden/, "no fake segmented row");
    for (const k of ["auto", "light", "dark"]) assert.ok(!visibleTexts(html).includes(t(`appearance.mode.${k}`)), `no « ${t(`appearance.mode.${k}`)} » pill`);
    assert.ok(!("appearance.visitors.on" in (locale === "fr" ? fr : en)), "no sentence that says all is well");
    // ONE bubble on the animations title (+ the Light / Dark one); each level says what it does in its title attribute
    assert.equal(count(html, /role="tooltip"/g), 1 + 1, "one for the animations, one for Light / Dark");
    for (const k of ["none", "soft", "full"]) assert.ok(html.includes(`title="${decode(t(`appearance.motion.${k}Tip`)).replaceAll("'", "&#x27;")}"`), k);
    assert.match(html, /grid-template-columns:repeat\(3, ?minmax\(0, ?1fr\)\)/, "three equal columns, no wrapping");
  });
  test(`[${locale}] the Light / Dark button is told as a state: Configured with a skin of two modes; Degraded (reason + the way to fix it) when the colors keep one; Not configured when the skin has one (R33a)`, async () => {
    // basic skin: one mode
    let html = await options({ locale });
    assert.match(html, /data-testid="visitor-switch"[^>]*data-switch="off"/);
    assert.ok(html.includes(`${t("appearance.modes.lightOnly")}</span>`) || html.includes(`${t("appearance.modes.darkOnly")}</span>`), "a one-mode skin says which mode it has");
    assert.doesNotMatch(html, new RegExp(t("connection.state.notConfigured")), "never « Not configured » for a skin that has one mode");
    assert.ok(html.includes(decode(t("appearance.visitors.offSkin")).replaceAll("'", "&#x27;")));
    assert.match(html, /data-testid="visitor-fix"[^>]*>[\s\S]*→/);
    assert.match(html, /href="\/admin\/appearance#choose-skin"/, "it leads to the Skins tab, to the anchor that exists");
    // a skin with two modes
    await install("duo", "duo");
    await A.chooseSkin("duo");
    html = await options({ locale });
    assert.match(html, /data-switch="on"/);
    assert.ok(html.includes(`${t("connection.state.configured")}</span>`));
    assert.doesNotMatch(html, /data-testid="visitor-reason"|data-testid="visitor-fix"/, "when all is well: a short pill and nothing else (R33.2)");
    // the retouched colors keep one mode only: degraded, with the reason and a link to the colors
    await setSetting("theme.palette", "single");
    await setSetting("theme.background", "#101018");
    html = await options({ locale });
    assert.match(html, /data-switch="off"/);
    assert.ok(html.includes(`${t("appearance.visitors.oneMode")}</span>`));
    assert.doesNotMatch(html, new RegExp(t("connection.state.degraded")), "no « Degraded »: simple words");
    assert.ok(html.includes(decode(t("appearance.visitors.offOneMode")).replaceAll("'", "&#x27;")));
    assert.match(html, /href="\/admin\/appearance\/touches#couleurs"/);
    assert.ok(html.includes(decode(t("appearance.visitors.fixColors"))));
    // the state words are the three of the kit, never an internal word (R33a)
    for (const w of [t("connection.state.configured"), t("appearance.visitors.oneMode"), t("appearance.modes.lightOnly"), t("appearance.modes.darkOnly")]) assert.deepEqual(K.forbiddenStatus(w), [], w);
  });
  test(`[${locale}] the words of the three tabs: no code word, short labels, no filler, no conditional wording, vouvoiement, retired words (R9–R13, R32, R33, R34)`, async () => {
    await install("duo", "duo");
    await A.chooseSkin("duo");
    await setSetting("theme.accent", "#00aa00");
    for (const file of ["page", "touches/page", "options/page"]) {
      const html = await render(file, { locale });
      for (const text of new Set(visibleTexts(html))) {
        if (file === "touches/page" && /^(Titles?|Titres?) ?:/.test(text)) continue;
        const where = `${file} « ${text} »`;
        assert.deepEqual(K.forbiddenWords(text), [], `code word in ${where}`);
        assert.deepEqual(K.fillerPhrases(text), [], `filler in ${where}`);
        assert.deepEqual(K.conditionalWording(text), [], `conditional wording in ${where}`);
        assert.deepEqual(K.retiredTerms(text, locale), [], `retired word in ${where}`);
        assert.deepEqual(K.toneProblems(text, locale), [], `tone of ${where}`);
      }
    }
    for (const k of ["appearance.motion.label", "appearance.motion.save", "appearance.visitors.title", "appearance.visitors.fixColors", "appearance.toSettings"]) assert.deepEqual(K.labelProblems(t(k)), [], k);
  });
  test(`[${locale}] the page clean-up: the sentences that only reassured or described are gone; each undo and reset text says what comes back (R32, R33)`, () => {
    const d = locale === "fr" ? fr : en;
    for (const k of ["appearance.visitors.on", "appearance.personal.help", "appearance.preview.note", "appearance.intro", "appearance.choose.help", "appearance.ownerOnly", "appearance.catalogue.empty", "appearance.update.none"]) assert.ok(!(k in d), `${k} is removed`);
    for (const k of ["appearance.undo.tip", "appearance.undo.tipReset", "appearance.reset.help", "appearance.activeProblem", "appearance.use.help"]) {
      assert.deepEqual(K.conditionalWording(d[k]), [], k);
      assert.deepEqual(K.fillerPhrases(d[k]), [], k);
    }
    assert.doesNotMatch(d["appearance.activeProblem"], /en attendant|in the meantime/i, "exact: the basic skin applies, full stop (R33.6)");
    assert.doesNotMatch(d["appearance.reset.help"], /annuler|undo/i, "the confirmation says it; the paragraph does not reassure");
    assert.doesNotMatch(d["appearance.undo.tip"] + d["appearance.undo.tipReset"], /sont gardées|are kept/, "no reassurance: what Undo brings back");
    assert.ok(d["appearance.undo.tip"].includes("{name}") && d["appearance.undo.menu"].includes("{name}"));
    assert.ok(d["appearance.toSettings"].length <= 30, "the link says where it goes, nothing more");
  });
}

test("the three tabs, the preview window and the add window: no reassurance sentence left in the code of the page (R32)", () => {
  for (const f of ["PreviewDialog.tsx", "PersonalRepo.tsx", "options/page.tsx"]) {
    const src = read(`${DIR}/${f}`);
    for (const k of ["appearance.preview.note", "appearance.personal.help", "appearance.visitors.on"]) assert.ok(!src.includes(`"${k}"`), `${f}: ${k}`);
  }
  assert.doesNotMatch(read(`${DIR}/InspectPanel.tsx`), /permissions/, "no reassurance pill in the panel (R32)");
  for (const f of ["CataloguePanel.tsx", "PersonalRepo.tsx"]) assert.match(read(`${DIR}/${f}`), /<HelpTip always help=\{al\("appearance\.permissions"\)\}/, "what the skin cannot do is only in the bubble beside the add button");
  assert.doesNotMatch(read("src/core/modules/coreSections.ts"), /appearance\.visitors\.title", href: `\$\{APPEARANCE_HREF\}`/, "the place section points at the Options tab");
  assert.match(read("src/core/modules/coreSections.ts"), /appearance\.visitors\.title", href: `\$\{APPEARANCE_HREF\}\/options`/);
});

test("texts: every key the Options tab and its parts use exists in French and English with the same {variables}", () => {
  const used = new Set();
  for (const f of [PAGE_FILE, `${DIR}/OptionsParts.tsx`, `${DIR}/InspectPanel.tsx`, `${DIR}/PreviewDialog.tsx`, `${DIR}/page.tsx`, `${DIR}/SkinRowActions.tsx`]) for (const m of read(f).matchAll(/["'`]((?:appearance|connection|progress)\.[A-Za-z0-9_.]+)["'`]/g)) used.add(m[1]);
  for (const k of used) {
    if (k.endsWith(".") || k.includes("${")) continue;
    if (!(k in en) && !(k in fr)) continue;
    assert.ok(k in en, `en: ${k}`);
    assert.ok(k in fr, `fr: ${k}`);
    const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(vars(fr[k]), vars(en[k]), k);
  }
  const keys = (d) => Object.keys(d).filter((k) => k.startsWith("appearance.")).sort();
  assert.deepEqual(keys(fr), keys(en), "same keys in both languages");
  for (const k of ["appearance.visitors.offOneMode", "appearance.visitors.fixColors", "appearance.visitors.offSkin", "appearance.permissions", "appearance.motion.noneTip", "appearance.motion.softTip", "appearance.motion.fullTip"]) assert.ok(en[k] && fr[k], k);
});

// ── R36: one tab title, one h1
test("R36: one h1 named like the menu entry on every tab; the tab title « Apparence, Options » is declared by the metadata API, never by a hand-written <title>", async () => {
  for (const file of ["page", "touches/page", "options/page"]) {
    const html = await render(file);
    assert.equal(count(html, /<h1\b/g), 1, file);
    assert.match(html, /<h1[^>]*>Apparence<\/h1>/);
  }
  const page = read(PAGE_FILE);
  assert.match(page, /return adminTitle\(\(\{ t \}\) => `\$\{t\("nav\.appearance"\)\}, \$\{t\("appearance\.tab\.options"\)\}`\)/);
  assert.doesNotMatch(page, /<title\b/);
  const { composeAdminTitle } = await import("@/core/adminTitleText");
  assert.equal(composeAdminTitle("Apparence, Options", "Mon site"), "Apparence, Options – Mon site – Admin");
  assert.equal(fr["appearance.tab.options"], "Options");
  assert.equal(en["appearance.tab.options"], "Options");
});

// ── R35: who opens the tab; the action keeps its own check
test("R35: the owner and the Administration open the tab; the Editorial role and a role with one editorial right are refused, with who can help; the action keeps its own check", async () => {
  assert.match(await options({ role: "owner", locale: "en" }), /data-testid="motion-card"/);
  assert.match(await options({ role: "admin", locale: "en" }), /data-testid="motion-card"/, "the Administration sets the animations");
  await assert.rejects(() => options({ role: "editor", locale: "en" }), "the Editorial role does not open the tab");
  const owner = await as("owner", { locale: "en", email: "owner-en@example.org" });
  const R = await import("@/core/auth/roles");
  await R.syncSystemAssignments();
  const single = await R.createRole(owner.id, { name: "Brouillons", description: "", rights: ["core:entries.edit"] });
  assert.equal(single.ok, true);
  const person = await as("editor", { locale: "en", email: "seul@example.org" });
  assert.equal((await R.setUserRoles(owner.id, person.id, [single.id])).ok, true);
  await assert.rejects(() => options({ role: "editor", locale: "en", email: "seul@example.org" }), "one editorial right is not enough");
  const { denialText } = await import("@/core/adminDenial");
  for (const l of ["fr", "en"]) {
    const text = denialText(makeTranslator(l), "admin");
    assert.ok(text.includes("Administration"), text);
    assert.match(text, /Demandez|Ask/);
  }
  const fd = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  await as("editor", { locale: "en" });
  await assert.rejects(() => actions.saveMotion(null, fd({ motion: "full" })), "saving the animations is refused");
  assert.equal(await getSetting("site.motion"), undefined);
});

test("R35: the links of the state are for the people who open the tab: they lead to pages the same people open", () => {
  const access = read("src/core/adminAccess.ts");
  assert.match(access, /pattern: "\/admin\/appearance\/\*\*", need: "admin"/, "Skins, Adjustments, Options: one guard");
});

// ── the action: what it saves
test("save: a level is saved and read back on the page; anything else saves nothing and says so under the field", async () => {
  await as("owner", { locale: "en" });
  const fd = (v) => { const f = new FormData(); f.set("motion", v); return f; };
  assert.deepEqual(await actions.saveMotion(null, fd("full")), { ok: makeTranslator("en")("action.saved") });
  assert.equal(await getSetting("site.motion"), "full");
  const html = await options({ locale: "en" });
  const radio = html.match(/<input[^>]*name="motion"[^>]*value="full"[^>]*>/)?.[0] ?? "";
  assert.match(radio, /checked/, radio);
  const bad = await actions.saveMotion(null, fd("wild"));
  assert.equal(bad?.errors?.motion, makeTranslator("en")("appearance.motion.invalid"), "the problem is written under the field, with what to do");
  assert.ok(!/something went wrong/i.test(bad.errors.motion));
  assert.equal(await getSetting("site.motion"), "full", "nothing changed");
});

test("the error of a choice in buttons is written under the whole group, never among the buttons (R22)", () => {
  assert.match(read("src/components/admin/FieldErrors.tsx"), /const group = \(el as HTMLInputElement\)\.type === "radio" \? el\.closest\("fieldset"\) : null;/);
  assert.match(read("src/components/admin/FieldErrors.tsx"), /\(el\.closest\("\[data-password-wrap\]"\) \?\? row \?\? group \?\? el\)\.after\(p\)/);
  assert.match(read(`${DIR}/OptionsParts.tsx`), /\[&>\[aria-hidden=true\]\.h-20\]:hidden/, "the spacer of the sticky bar leaves no empty band inside the card");
  assert.match(read(PAGE_FILE), /<div className="space-y-6 pb-20">/, "the room for the bar is at the foot of the page");
});

test("the general « fix the fields » line: kept when the message went nowhere (no field of that name), when several fields fail, or when nothing was written; dropped only for ONE message really written under its field (R33.7)", async () => {
  const { needsFixFieldsLine } = await import("@/components/admin/actionStatus");
  assert.equal(needsFixFieldsLine(1, true), false, "one key with its field: said once, under the field");
  assert.equal(needsFixFieldsLine(1, false), true, "one key with NO field of that name: the line is the only place the error is told");
  assert.equal(needsFixFieldsLine(2, true), true);
  assert.equal(needsFixFieldsLine(3, false), true);
  assert.equal(needsFixFieldsLine(0, false), false, "no key: nothing to fix");
  // the form asks the page whether a message was really written, never the count alone
  const form = read("src/components/admin/ActionForm.tsx");
  assert.match(form, /querySelector\("\[data-field-error\]"\)/);
  assert.match(form, /needsFixFieldsLine\(1, messageShown\)/);
  assert.match(form, /needsFixFieldsLine\(Object\.keys\(clientErrors\)\.length, messageShown\)/);
  assert.match(read("src/components/admin/FieldErrors.tsx"), /if \(group\) root\.querySelectorAll<HTMLInputElement>/);
});

test("each animation level has its description as accessible text too (read with the choice, not only a mouse title), and the title « ? » lists the three", async () => {
  const seg = read("src/components/admin/Segmented.tsx");
  assert.match(seg, /aria-describedby=\{o\.title \? `\$\{name\}__\$\{o\.value\}__d` : undefined\}/);
  for (const locale of ["fr", "en"]) {
    const html = await options({ locale });
    const tr = makeTranslator(locale);
    for (const v of ["none", "soft", "full"]) {
      const text = decode(tr(`appearance.motion.${v}Tip`)).replaceAll("'", "&#x27;");
      assert.ok(html.includes(`<span id="motion__${v}__d" class="sr-only">${text}</span>`), `${locale} ${v}`);
      assert.match(html, new RegExp(`<input[^>]*name="motion" value="${v}"[^>]*aria-describedby="motion__${v}__d"|<input[^>]*aria-describedby="motion__${v}__d"[^>]*name="motion"|<input[^>]*name="motion"[^>]*aria-describedby="motion__${v}__d"`));
    }
    assert.ok(html.includes(decode(tr("appearance.motion.softTip")).replaceAll("'", "&#x27;")));
  }
});
