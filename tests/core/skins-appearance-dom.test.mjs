// Page Apparence, côté écran (lot S7, docs/SKINS.md §10) : les vrais composants rendus avec react-dom/server (les .tsx sont transpilés à la volée par
// tests/helpers/alias-hooks.mjs) : structure, accessibilité (cibles de 44 px, rôles, liens étiquette/champ), FR/EN en parité, avertissements de lisibilité
// sous le champ, un site sans skin inchangé. La page entière est rendue avec de vraies données (base jetable, vrais dépôts git locaux).
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { createSkinsRepo, TEST_CORE } from "../helpers/skins.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb n'est pas un hook React
const db = await useTestDb();
const { setCoreVersionForTests } = await import("@/core/modules/compat");
setCoreVersionForTests(TEST_CORE);
const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const { appearanceLabels } = await import("@/app/admin/(panel)/appearance/labels");
const { AppearanceLabelsProvider } = await import("@/app/admin/(panel)/appearance/AppearanceLabels");
const { ColorSection } = await import("@/app/admin/(panel)/appearance/ColorSection");
const { InspectPanel } = await import("@/app/admin/(panel)/appearance/InspectPanel");
const { SkinsTab } = await import("@/app/admin/(panel)/appearance/SkinsTab");
const S = await import("@/core/skins/service");
const A = await import("@/core/skins/appearance");
const { setSetting } = await import("@/core/settings");
const cat = createSkinsRepo();
const SKINS = path.join(db.dir, "skins");
const read = (p) => fs.readFileSync(p, "utf8");
const fr = JSON.parse(read("src/locales/fr.json"));
const en = JSON.parse(read("src/locales/en.json"));

beforeEach(async () => {
  await db.reset();
  fs.rmSync(SKINS, { recursive: true, force: true });
  await cat.clear();
  S.clearSkinCaches();
  globalThis.curiosaTestSession = null;
});
after(() => { db.close(); cat.close(); });

const labelsOf = (locale) => appearanceLabels(makeTranslator(locale));
const render = (el, locale = "fr") => renderToStaticMarkup(React.createElement(AppearanceLabelsProvider, { labels: labelsOf(locale) }, el));
const count = (html, re) => (html.match(re) ?? []).length;

const LIGHT = { background: "#f4efe4", accent: "#a8231b", accent2: "", surface: "#ffffff", text: "#16130f" };
const DARK = { background: "#14110d", accent: "#ff9a8b", accent2: "", surface: "#1f1a14", text: "#f4efe4" };
const pickerLabels = (t) => ({ background: t("settings.background"), accent: t("settings.accent"), accent2: t("settings.accent2"), surface: t("settings.surface"), text: t("settings.text"), addSecond: t("settings.accent2.add"), removeSecond: t("settings.accent2.remove"), optionalHint: t("settings.colorOptionalHint"), invalid: t("settings.colorInvalid"), resetField: t("appearance.resetField"), advice: { tryOne: t("appearance.advice.try"), keep: t("appearance.advice.keep"), use: t("appearance.advice.use"), proposal: t("appearance.advice.proposal"), kept: t("appearance.advice.kept"), review: t("appearance.advice.review") } });
const colorSection = (over = {}, locale = "fr") => {
  const t = makeTranslator(locale);
  return React.createElement(ColorSection, { locale, modes: ["light", "dark"], palette: "both", legacy: false, advanced: true, single: LIGHT, both: { light: LIGHT, dark: DARK }, skinColors: { light: LIGHT, dark: DARK }, names: {}, labels: pickerLabels(t), skinBackgrounds: { light: LIGHT.background, dark: DARK.background }, ...over });
};

// ── dictionnaires

test("textes : chaque clé « appearance.* » / « skins.error.* » utilisée dans le code existe en français ET en anglais, avec les mêmes {variables}", () => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name)) files.push(p); } };
  walk("src/app/admin/(panel)/appearance"); walk("src/app/admin/(panel)/settings");
  files.push("src/components/admin/ThemePicker.tsx", "src/app/admin/(panel)/layout.tsx");
  const used = new Set();
  for (const f of files) for (const m of read(f).matchAll(/["'`]((?:appearance|nav\.appearance|settings\.appearance[A-Za-z]*|settings\.headerLinks|audit\.action\.(?:skin|appearance)\.[a-z.]+)[A-Za-z0-9_.]*)["'`]/g)) used.add(m[1]);
  assert.ok(used.size > 60, `clés repérées : ${used.size}`);
  const dynamic = ["appearance.palette.", "appearance.preview.", "appearance.mode.", "appearance.modes.", "appearance.status."];
  for (const k of used) {
    if (dynamic.includes(k) || k.endsWith(".") || !k.includes(".")) continue;
    assert.ok(k in fr, `fr : ${k}`);
    assert.ok(k in en, `en : ${k}`);
  }
  for (const k of Object.keys(fr)) if (k.startsWith("appearance.")) {
    const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(vars(fr[k]), vars(en[k]), k);
  }
  // les clés construites : toutes leurs variantes existent
  for (const k of ["appearance.palette.single", "appearance.palette.singleHelp", "appearance.palette.both", "appearance.palette.bothHelp", "appearance.preview.phone", "appearance.preview.desktop", "appearance.mode.light", "appearance.mode.dark", "appearance.mode.auto", "appearance.modes.both", "appearance.modes.lightOnly", "appearance.modes.darkOnly", "appearance.status.missing", "appearance.status.modified", "appearance.status.invalid"]) assert.ok(fr[k] && en[k], k);
});

test("textes : le mot « skin » partout (jamais « thème » ni « apparence » pour l'objet choisi), phrases simples, aucun jargon dans la page", () => {
  for (const [k, v] of Object.entries(fr)) {
    if (!k.startsWith("appearance.")) continue;
    assert.ok(!/\bthème\b/i.test(v), `fr ${k} : « thème »`);
    assert.ok(!/\b(jeton|token|sélecteur|CSS|dépôt git|checksum|empreinte)\b/i.test(v), `fr ${k} : jargon`);
  }
  for (const [k, v] of Object.entries(en)) if (k.startsWith("appearance.")) assert.ok(!/\btheme\b/i.test(v), `en ${k}: “theme”`);
  assert.equal(fr["nav.appearance"], "Apparence", "le titre de la page reste « Apparence »");
  assert.equal(en["nav.appearance"], "Appearance");
});

// ── couleurs : un seul mode / clair et sombre

test("couleurs, clair et sombre : choix en deux grandes cases, onglets Clair / Sombre reliés à leurs panneaux, deux jeux de champs, maquette des deux modes", () => {
  const html = render(colorSection());
  assert.match(html, /<fieldset[^>]*><legend[^>]*>Comment choisir vos couleurs \?<\/legend>/);
  assert.equal(count(html, /<input type="radio"[^>]*name="palette"/g), 2);
  assert.match(html, /<input type="radio"[^>]*name="palette" checked="" value="both"/);
  assert.match(html, /role="tablist"[^>]*aria-label="Couleurs de chaque mode"/);
  assert.equal(count(html, /role="tab"/g), 2);
  assert.match(html, /id="tab-light"[^>]*aria-selected="true"[^>]*aria-controls="panel-light"[^>]*tabindex="0"/);
  assert.match(html, /id="tab-dark"[^>]*aria-selected="false"[^>]*aria-controls="panel-dark"[^>]*tabindex="-1"/);
  assert.match(html, /role="tabpanel" id="panel-light" aria-labelledby="tab-light"/);
  assert.match(html, /role="tabpanel" id="panel-dark" aria-labelledby="tab-dark" hidden=""/, "le panneau Sombre est caché mais ses champs partent avec le formulaire");
  for (const set of ["light_", "dark_"]) for (const f of ["background", "accent", "accent2", "surface", "text"]) assert.match(html, new RegExp(`name="${set}${f}"`), `${set}${f}`);
  assert.doesNotMatch(html, /name="background"/, "pas de jeu « un seul mode » en même temps");
  assert.equal(count(html, /data-testid="color-mock"/g), 2, "l'aperçu des deux modes");
  assert.match(html, /Aperçu des deux modes/);
  assert.doesNotMatch(html, /data-testid="switch-note"/, "all is well: nothing is written (R33)");
  // chaque champ de couleur a son étiquette
  assert.ok(count(html, /<label for="light_background-color"/g) === 1 && count(html, /<label for="dark_accent-color"/g) === 1);
  // cibles tactiles
  for (const m of html.matchAll(/<button[^>]*role="tab"[^>]*class="([^"]*)"/g)) assert.match(m[1], /min-h-11/);
  assert.equal(count(html, /<button[^>]*role="tab"/g), 2);
});

test("couleurs, un seul mode : les champs gardent EXACTEMENT leurs noms d'avant (background, accent, accent2, surface, text) ; le choix « mode » n'est proposé qu'avec deux modes", () => {
  const one = render(colorSection({ modes: ["dark"], palette: "single", legacy: true, single: DARK, both: {}, skinColors: {}, skinBackgrounds: {} }));
  for (const f of ["background", "accent", "accent2", "surface", "text"]) assert.match(one, new RegExp(`name="${f}"`), f);
  assert.doesNotMatch(one, /name="palette" value="both"/);
  assert.match(one, /<input type="hidden" name="palette" value="single"\/>/);
  assert.doesNotMatch(one, /role="tablist"/);
  assert.doesNotMatch(one, /data-testid="switch-note"/, "sur basic (site existant) : pas de note sur le bouton Clair / Sombre");
  const duoSingle = render(colorSection({ palette: "single" }));
  assert.match(duoSingle, /name="palette" checked="" value="single"/);
  assert.doesNotMatch(duoSingle, /data-testid="switch-note"/, "un seul mode sans changer de fond : les deux modes du skin restent, rien à dire (R33)");
  const changed = render(colorSection({ palette: "single", single: { ...LIGHT, background: "#101018" } }));
  assert.match(changed, /data-switch="off"[\s\S]*Un seul mode[\s\S]*Avec ce fond, votre site n&#x27;a plus qu&#x27;un seul mode/);
  const oneModeSkin = render(colorSection({ modes: ["light"], palette: "single", single: LIGHT, both: {}, skinColors: { light: LIGHT }, skinBackgrounds: { light: LIGHT.background } }));
  assert.doesNotMatch(oneModeSkin, /data-testid="switch-note"/, "a skin with one mode: the fact is said on the Options tab, not repeated here (R33.7)");
});

test("lisibilité en direct : un texte pâle donne un CONSEIL SOUS le champ (pas une erreur), avec les chiffres, « Essayer une couleur plus lisible » et « Garder ma couleur » ; rien ne bloque l'enregistrement", () => {
  const bad = { ...DARK, text: "#2a2a30" };
  const html = render(colorSection({ both: { light: LIGHT, dark: bad }, skinColors: { light: LIGHT, dark: DARK } }));
  const dark = html.slice(html.indexOf('id="panel-dark"'));
  assert.match(dark, /data-testid="warn-text"/);
  assert.match(dark, /Conseil : dans le mode sombre, le texte serait difficile à lire sur ce fond \(rapport 1,\d+ ; 4,5 recommandé pour le texte\)\. Vous pouvez garder cette couleur\./);
  assert.doesNotMatch(dark, /il faut|<details/, "pas d'exigence, pas de chiffres cachés");
  assert.match(dark, /data-testid="advice-try-text"[^>]*>Essayer une couleur plus lisible<\/button>/);
  assert.match(dark, /data-testid="advice-keep-text"[^>]*>Garder ma couleur<\/button>/);
  assert.doesNotMatch(dark, /data-testid="warn-text"[^>]*(border-danger|text-danger|border-red)/, "jamais en rouge d'erreur");
  assert.doesNotMatch(dark, /advice-proposal/, "la valeur proposée n'est montrée qu'après un clic, et n'est pas appliquée d'office");
  assert.match(dark, /name="dark_text" value="#2a2a30"/, "la couleur choisie reste celle du formulaire");
  const light = html.slice(html.indexOf('id="panel-light"'), html.indexOf('id="panel-dark"'));
  assert.doesNotMatch(light, /data-testid="warn-/, "le mode clair est lisible : aucun conseil");
  assert.doesNotMatch(html, /disabled=/, "rien ne bloque l'enregistrement");
  const e = render(colorSection({ both: { light: LIGHT, dark: bad } }, "en"), "en");
  assert.match(e, /Tip: in dark mode, the text would be hard to read on this background \(ratio 1\.\d+; 4\.5 recommended for text\)\. You can keep this color\./);
  assert.match(e, />Try a more readable color<\/button>/);
  assert.match(e, />Keep my color<\/button>/);
  assert.match(html, /data-testid="reset-dark_text"[^>]*>↺ Valeur du skin/);
  assert.doesNotMatch(html, /data-testid="reset-light_/);
});

test("des liens ou une couleur principale à environ 2,8 du fond ne déclenchent plus de conseil ; très proches du fond, le conseil dit « vous pouvez garder cette couleur »", () => {
  const ok = render(colorSection({ both: { light: { ...LIGHT, background: "#ffffff", accent: "#999999", text: "" }, dark: DARK } }));
  assert.doesNotMatch(ok, /data-testid="warn-/);
  const low = render(colorSection({ both: { light: { ...LIGHT, background: "#ffffff", accent: "#f0e68c", text: "" }, dark: DARK } }));
  assert.match(low, /data-testid="warn-accent"/);
  assert.match(low, /Vous pouvez garder cette couleur\./);
});

test("sur basic (site existant), le même conseil s'affiche sous le champ", () => {
  const html = render(colorSection({ modes: ["dark"], palette: "single", legacy: true, advanced: false, single: { ...DARK, text: "" , background: "#808080", accent: "#838383" }, both: {}, skinColors: {}, skinBackgrounds: {} }));
  assert.match(html, /data-testid="warn-accent"/);
  assert.match(html, /Conseil : /);
  assert.doesNotMatch(html, /il faut|disabled=/);
});

// ── cartes, détails

const line = (over) => ({ id: "duo", kind: "site", name: "Duo de test", version: "1.0.0", origin: "catalogue", active: false, usable: true, bothModes: true, pictures: 0, ...over });
const tab = (lines, locale = "fr", rights = { install: true, choose: true }, lastCheck = "") => render(React.createElement(SkinsTab, { locale, model: { lines, rights, pages: [{ label: "Accueil", path: "/" }], lastCheck } }), locale);

test("tableau « Mes skins » : UN tableau, le skin en cours en premier avec sa pastille, le type en pastille colorée ET écrite avec l'origine, un seul bouton par ligne, rien pour le skin en cours, aperçu et reste dans « ⋯ »", () => {
  const lines = [line({ id: "duo" }), line({ id: "basic", name: "Skin de base", version: "", origin: "core", active: true }), line({ id: "p", name: "Photo", origin: "address" }), line({ id: "casse", name: "Cassé", usable: false, problem: "Les fichiers de ce skin sont introuvables" })];
  const html = tab(lines);
  assert.equal(count(html, /data-live-item="skins"/g), 4, "une ligne par skin, une seule fois chacun");
  assert.ok(html.indexOf('data-testid="skin-row-basic"') < html.indexOf('data-testid="skin-row-duo"'), "le skin en cours passe en premier");
  assert.equal(count(html, /data-testid="in-use"/g), 1);
  assert.match(html, /data-testid="in-use"[^>]*>[^<]*<span[^>]*>[^<]*<\/span>En cours</);
  assert.match(html, /bg-accent-tint[^>]*>Site<\/span>/, "le type est une pastille colorée ET écrite");
  assert.match(html, /bg-neutral-soft[^>]*>Catalogue<\/span>/, "l'origine reste une pastille grise écrite, à côté du type");
  assert.match(html, /<span[^>]*>Adresse<\/span>/);
  assert.match(html, /<span[^>]*>Curiosa<\/span>/);
  assert.equal(count(html, /data-testid="skin-primary"/g), 2, "« Utiliser » pour duo et Photo ; rien pour le skin en cours ni pour le skin cassé");
  assert.doesNotMatch(html.slice(html.indexOf('data-testid="skin-row-basic"'), html.indexOf('data-testid="skin-row-duo"')), /data-testid="skin-primary"/);
  assert.match(html, /data-testid="skin-primary"[\s\S]*?>Utiliser</);
  assert.equal(count(html, /data-testid="row-menu"/g), 4, "un menu « ⋯ » par ligne");
  assert.match(html, /Inutilisable/, "un skin cassé le dit dans la colonne État");
  assert.equal(count(html, /data-testid="live-search"/g), 1, "la recherche est là dès le départ (R15)");
  assert.doesNotMatch(html, /data-skin-card|data-catalogue-skin|data-testid="manage-skins"/, "plus de cartes ni de second tableau");
  const en = tab(lines, "en");
  assert.match(en, /In use/); assert.match(en, />Use</); assert.match(en, />Add a skin</);
});

test("tableau « Mes skins » sans le droit d'installer : on choisit et on voit, rien d'autre (ni barre, ni ajout, ni état, ni retrait)", () => {
  const html = tab([line({ id: "basic", origin: "core", active: true }), line({ update: { status: "update", target: "1.4.0", stale: false, checkedLabel: "x" } })], "fr", { install: false, choose: true });
  assert.doesNotMatch(html, /data-testid="skins-bar"|data-testid="add-skin-open"|Mise à jour 1\.4\.0|Retirer ce skin|Tout mettre à jour/);
  assert.match(html, /data-testid="skin-primary"[\s\S]*?>Utiliser</);
  assert.doesNotMatch(html, /<th[^>]*>État<\/th>/);
});

test("détails d'un dépôt : ce que le skin ne peut PAS faire, licences, lisibilité refusée dite avant d'installer, README en texte (jamais de HTML)", () => {
  const data = { ok: true, mode: "summary", url: "https://x/y", origin: "personal", compatible: true, installable: false, name: { fr: "Pâle", en: "Pale" }, description: { fr: "Trop pâle.", en: "Too pale." }, version: "1.0.0", author: "Moi", license: "MIT", modes: ["light"], sizeKb: 12,
    assets: [{ file: "fonts/a.woff2", kind: "font", license: "OFL-1.1", author: "Fonderie" }], readme: "# Titre\n<script>alert(1)</script> **gras**", licenseText: "MIT License", previews: [{ alt: "Accueil", dataUrl: "data:image/webp;base64,AAAA" }], issues: ["Une remarque."], unreadable: ["Le texte serait trop pâle sur le fond (rapport 2,1 ; il faut au moins 4,5)."] };
  const html = render(React.createElement(InspectPanel, { data, locale: "fr" }));
  assert.match(html, /data-testid="inspect-permissions"[\s\S]*Apparence seulement[\s\S]*Ce skin ne peut changer que l&#x27;apparence : il ne peut ni faire tourner de programme/, "visible: three words and a ✓; the long precision is in the « ? »");
  assert.match(html, /role="alert"[^>]*>[\s\S]*Ce skin n&#x27;est pas assez lisible, il ne sera pas installé :[\s\S]*trop pâle/);
  assert.match(html, /fonts\/a\.woff2<\/span> · OFL-1\.1 · Fonderie/);
  assert.match(html, /<pre[^>]*>[^<]*&lt;script&gt;alert\(1\)&lt;\/script&gt;/, "le README est du texte : rien n'est interprété");
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /<img src="data:image\/webp;base64,AAAA" alt="Accueil"/);
  assert.equal(count(html, /<details/g), 1, "la longue lecture tient sous UNE ligne « Détails »");
  assert.match(html, /<summary[^>]*>[\s\S]*Détails[\s\S]*README · Licence · Remarques \(1\) · Fichiers \(1\)/);
  assert.match(html, /<h5[^>]*>Licence<\/h5>/);
  assert.match(html, /Par Moi · Licence MIT · 12 Ko/);
  assert.equal(render(React.createElement(InspectPanel, { data: { ...data, name: { fr: "Pâle", en: "Pale" } }, locale: "en" }), "en").includes("By Moi · License MIT · 12 KB"), true);
});

// ── la page entière

const resolveAsync = async (node) => {
  if (Array.isArray(node)) return Promise.all(node.map(resolveAsync));
  if (!node || typeof node !== "object" || !node.type) return node;
  if (typeof node.type === "function" && node.type.constructor.name === "AsyncFunction") return resolveAsync(await node.type(node.props));
  const children = node.props?.children;
  if (children === undefined) return node;
  return React.cloneElement(node, undefined, ...(Array.isArray(children) ? await Promise.all(children.map(resolveAsync)) : [await resolveAsync(children)]));
};
async function page(locale = "fr", role = "owner", file = "page") {
  const email = `${role}-${locale}@example.org`;
  const u = (await db.prisma.user.findUnique({ where: { email } })) ?? (await db.prisma.user.create({ data: { email, name: role, role, passwordHash: "x", locale } }));
  globalThis.curiosaTestSession = { user: { id: u.id, sv: 0 } };
  const { default: Page } = await import(`@/app/admin/(panel)/appearance/${file}`);
  return renderToStaticMarkup(await resolveAsync(await Page({ searchParams: Promise.resolve({}) })));
}
const install = async (id, from) => { await cat.publish(id, { from }); assert.equal((await S.installFromCatalogue(id)).ok, true); };

test("page, site existant sans skin : titre « Apparence », trois onglets, skin de base seul dans le tableau, aucune retouche à annuler, couleurs et fond comme avant (onglet Retouches), pas de bouton Revenir au skin", async () => {
  process.env.CURIOSA_SKINS_REPO = "file:///nonexistent/curiosa-skins";
  const html = await page("fr");
  assert.match(html, /<h1[^>]*>Apparence<\/h1>/);
  assert.match(html, /data-testid="appearance-tabs"[\s\S]*aria-current="page"[^>]*data-tab="skins"[\s\S]*data-tab="touches"[\s\S]*data-tab="options"/);
  assert.match(html, /href="\/admin\/appearance\/touches"/);
  assert.match(html, /data-testid="tab-intro"/, "une phrase d'objet par onglet (R1)");
  assert.equal(count(html, /data-live-item="skins"/g), 1, "le skin de base est la seule ligne du tableau");
  assert.match(html, /data-testid="skin-row-basic"[\s\S]*data-testid="in-use"/);
  assert.doesNotMatch(html, /data-testid="undo-banner"|data-testid="active-problem"|data-testid="reset-card"/);
  assert.match(html, /data-testid="add-skin-open"/, "le propriétaire voit UN bouton « Ajouter un skin »");
  assert.doesNotMatch(html, /data-testid="add-skin"|data-testid="personal-repo"|data-testid="catalogue"/, "la fenêtre d'ajout n'est dans la page qu'une fois ouverte");
  assert.doesNotMatch(html, /name="(background|accent|glow|bgPreset|headerLayout)"/, "les retouches ont leur onglet");
  assert.doesNotMatch(html, /\bappearance\.[a-z]+\.?[A-Za-z.]*|settings\.[a-z]+\.[a-z]+/, "aucune clé de traduction affichée telle quelle");
  const touches = await page("fr", "owner", "touches/page");
  for (const f of ["background", "accent", "accent2", "surface", "text", "glow", "bgPreset", "headerLayout"]) assert.match(touches, new RegExp(`name="${f}"`), f);
  assert.match(touches, /data-testid="bg-layers"/);
  assert.match(touches, /<h1[^>]*>Apparence<\/h1>/);
  assert.match(touches, /data-tab="touches"/);
  assert.doesNotMatch(touches, /name="palette" value="both"/, "basic n'a qu'un mode");
  const options = await page("fr", "owner", "options/page");
  assert.match(options, /data-testid="visitor-switch"[^>]*data-switch="off"[\s\S]*(?:Clair|Sombre) seulement[\s\S]*Ce skin n&#x27;a qu&#x27;un seul mode[\s\S]*Changer de skin/);
  assert.match(options, /data-testid="motion-card"/);
});

test("page, avec un skin à deux modes choisi : « Annuler », Personnaliser dans le menu du skin en cours, Revenir au skin, onglets Clair/Sombre (Retouches), bouton Clair/Sombre pour les visiteurs (Options), un seul tableau avec ses actions", async () => {
  process.env.CURIOSA_SKINS_REPO = cat.url;
  await install("duo", "duo");
  await setSetting("theme.accent", "#00aa00");
  await A.chooseSkin("duo");
  await setSetting("theme.dark.accent", "#aaccff");
  await setSetting("theme.palette", "both");
  const html = await page("fr");
  // (R32) no banner at the top of the page: the way back is in the menu of the skin in use, the consequence in its tooltip
  assert.doesNotMatch(html, /data-testid="undo-banner"/);
  assert.doesNotMatch(html, /Annuler remet/);
  assert.match(html, /data-testid="skin-row-duo"[\s\S]*data-testid="undo-menu"[^>]*>Revenir à « Skin de base »<\/button><span[^>]*>Remet « Skin de base » et vos retouches\.<\/span>/);
  assert.doesNotMatch(await page("fr", "owner", "touches/page"), /data-testid="undo-banner"/);
  assert.ok(html.indexOf('data-testid="skin-row-duo"') < html.indexOf('data-testid="skin-row-basic"'), "le skin en cours est la première ligne");
  assert.match(html, /data-testid="skin-row-duo"[\s\S]*data-testid="in-use"/);
  // (0.44.0) the skin's own options moved to the customization page: the menu of the skin in use links to it
  assert.match(html, /<a [^>]*data-testid="customize-link"[^>]*>Personnaliser<\/a>/);
  assert.match(html, /<a [^>]*href="\/admin\/appearance\/customize"[^>]*>Personnaliser<\/a>/);
  assert.doesNotMatch(html, /data-testid="skin-options"/);
  // (R15, R16, R17, R30, R33) UN tableau, recherche en direct dès le départ, origine en pastille écrite, au plus deux actions visibles, le reste dans « ⋯ » et dans des fenêtres
  const mine = html.slice(html.indexOf('data-testid="my-skins"'));
  assert.match(mine, /<h2[^>]*>Mes skins<\/h2>/);
  assert.match(mine, /data-testid="live-search"/, "la recherche est là même pour deux skins");
  assert.equal(count(mine, /data-live-item="skins"/g), 2);
  assert.match(mine, /data-search="[^"]*catalogue/, "la recherche couvre l'origine");
  assert.match(mine, /bg-accent-tint[^>]*>Site<\/span>/, "le type est une pastille colorée ET écrite"); assert.match(mine, /bg-neutral-soft[^>]*>Catalogue<\/span>/, "l'origine, grise et écrite, à côté");
  assert.equal(count(mine, /data-testid="row-menu"/g), 2);
  assert.doesNotMatch(html, /data-manage=|Mises à jour et retrait|Chercher une mise à jour/);

  const touches = await page("fr", "owner", "touches/page");
  assert.match(touches, /role="tablist"/);
  assert.match(touches, /data-testid="reset-card"[\s\S]*Remet les couleurs, la police, le halo, le fond et l&#x27;en-tête de « Duo de test »\./);
  assert.match(touches, /<input type="radio"[^>]*name="glow"[^>]*value="skin"[^>]*\/><span[^>]*>Celui du skin<\/span>/, "halo : « celui du skin », en boutons côte à côte (R19)");
  assert.match(touches, /<input type="radio"[^>]*name="bgPreset"[^>]*value="skin"[^>]*\/><span[^>]*>Celui du skin<\/span>/, "fond : « celui du skin », en boutons côte à côte (R19)");
  assert.doesNotMatch(touches, /<select[^>]*name="(glow|bgPreset)"/, "plus de liste déroulante pour 2 à 4 choix");
  assert.match(touches, /name="light_background"[\s\S]*name="dark_accent"/);
  const options = await page("fr", "owner", "options/page");
  assert.match(options, /data-testid="visitor-switch"[^>]*data-switch="on"[\s\S]*Configuré/);
  // anglais : même structure
  const en = await page("en");
  assert.match(en, /<h1[^>]*>Appearance<\/h1>/);
  assert.match(await page("en", "owner", "options/page"), /data-switch="on"[\s\S]*Configured/);
  const shape = (h) => [...h.matchAll(/data-testid="([a-z-]+)"/g)].map((m) => m[1]).join(",");
  assert.equal(shape(en), shape(html), "mêmes blocs en français et en anglais");
  assert.doesNotMatch(en, /\bappearance\.[a-z]+\.?[A-Za-z.]*/);
});

test("page, un skin cassé : l'encadré le dit, le skin de base s'applique, rien n'est perdu ; les couleurs choisies ne sont pas ajustées, un conseil les accompagne", async () => {
  process.env.CURIOSA_SKINS_REPO = cat.url;
  await install("plain-light", "plain-light");
  await A.chooseSkin("plain-light");
  await setSetting("theme.text", "#f4f4f5");
  await setSetting("theme.background", "#ffffff");
  let html = await page("fr", "owner", "touches/page");
  // couleurs choisies par la personne : jamais ajustées en cachette (pas d'encadré « Nous avons ajusté… »), seulement un conseil sous le champ
  assert.doesNotMatch(html, /data-testid="adjusted-notice"/);
  assert.doesNotMatch(html, /Nous avons ajusté une couleur/);
  assert.match(html, /Conseil : [^<]*le texte serait difficile à lire sur ce fond/);
  fs.rmSync(path.join(SKINS, "plain-light"), { recursive: true });
  S.clearSkinCaches();
  html = await page("fr");
  assert.match(html, /data-testid="active-problem"[^>]*>Le skin choisi n&#x27;est plus utilisable[^<]*\. Le skin de base s&#x27;applique\./);
  assert.match(html, /Inutilisable/);
  assert.match(html, /title="Les fichiers de ce skin sont introuvables/, "la raison est dite sur la pastille de la ligne");
});

test("page, un administrateur (pas propriétaire) : il règle l'apparence et choisit un skin, mais ni barre de mises à jour, ni ajout, ni retrait, ni état (R35)", async () => {
  process.env.CURIOSA_SKINS_REPO = cat.url;
  await install("plain-light", "plain-light");
  const html = await page("fr", "admin");
  assert.doesNotMatch(html, /data-testid="skins-bar"|data-testid="add-skin-open"|Tout mettre à jour|Vérifier maintenant|Retirer ce skin/);
  assert.match(html, /data-testid="skin-row-plain-light"[\s\S]*data-testid="skin-primary"[\s\S]*?>Utiliser</, "il peut choisir");
  assert.doesNotMatch(html, /Seule la personne propriétaire/, "pas de phrase de refus : ce qu'il ne peut pas ouvrir n'est pas affiché");
  assert.doesNotMatch(html, /name="id" value="plain-light"[\s\S]{0,200}Installer/);
});

// ── Réglages : ce qui a bougé

test("Réglages : plus d'onglet Apparence ni de rappel vers Apparence ; le lien / bouton de l'en-tête est dans « Menu du site » ; plus de couleurs, de police, de fond ni de disposition dans ce formulaire ; le menu a l'entrée Apparence", () => {
  const settings = read("src/app/admin/(panel)/settings/page.tsx");
  assert.doesNotMatch(settings, /to-appearance|settings\.appearanceHint/, "le rappel vers Apparence (doublon du menu) a disparu des réglages");
  assert.ok(!/id: "appearance"|data-tab="appearance"/.test(settings), "plus d'onglet Apparence dans Réglages");
  assert.ok(!/headerSecondaryHref|headerButtonHref|headerSocials/.test(settings), "le lien, le bouton et les icônes de l'en-tête ne sont plus dans Réglages");
  const navigation = read("src/app/admin/(panel)/navigation/header/page.tsx");
  assert.match(navigation, /hrefName: "headerSecondaryHref"/);
  assert.match(navigation, /hrefName: "headerButtonHref"/);
  for (const gone of ["ThemePicker", "HeaderLayoutPicker", "bgPreset", "name=\"font\"", "name=\"glow\"", "data-testid=\"bg-layers\""]) assert.ok(!settings.includes(gone), `Réglages ne doit plus contenir ${gone}`);
  const actions = read("src/app/admin/(panel)/settings/actions.ts");
  for (const gone of ["theme.background", "theme.accent", "theme.glow", "theme.bgPreset", "header.layout", "theme.font"]) assert.ok(!actions.includes(gone), `saveSettings ne doit plus écrire ${gone}`);
  assert.ok(!/header\.socials|header\.secondary|header\.button/.test(actions), "saveSettings ne touche plus à l'en-tête");
  assert.match(read("src/app/admin/(panel)/social/actions.ts"), /"header\.socials"/);
  assert.match(read("src/app/admin/(panel)/navigation/actions.ts"), /header\.secondaryHref[\s\S]*header\.buttonHref/);
  const model = read("src/core/adminSidebar.ts");
  assert.match(model, /id: "appearance", label: "nav\.appearance", href: APPEARANCE_HREF/);
  assert.ok(model.indexOf("href: APPEARANCE_HREF") < model.indexOf("href: SETTINGS_HREF"));
  const appearance = read("src/app/admin/(panel)/appearance/touches/page.tsx");
  assert.match(appearance, /<ThemePicker|<ColorSection/);
  assert.match(appearance, /text=\{config\.textColor\}|textColor/);
});

test("administration jamais restylée : aucune page ni composant d'administration n'importe le rendu des skins ni ne pose data-skin", () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  for (const f of [...walk("src/app/admin"), ...walk("src/components/admin")].filter((f) => /\.(ts|tsx)$/.test(f))) {
    const s = read(f);
    assert.ok(!/skins\/render|resolveLook|data-skin=/.test(s) || f.includes("appearance/"), `${f} ne doit pas habiller l'administration`);
  }
  const appearance = walk("src/app/admin/(panel)/appearance").map(read).join("\n");
  assert.ok(!/<html|data-skin=\{|dangerouslySetInnerHTML/.test(appearance), "la page ne pose aucun data-skin ni feuille de skin");
});

// ── aperçu dans l'éditeur d'entrée

test("éditeur d'entrée : l'aperçu porte les jetons EFFECTIFS du skin (retouches comprises) sur UN conteneur ; rien d'autre n'est restylé ; aucune adresse dans les valeurs", async () => {
  await install("duo", "duo");
  await A.chooseSkin("duo");
  await setSetting("theme.palette", "both");
  await setSetting("theme.dark.accent", "#aaccff");
  const { activePreviewTokens } = await import("@/core/skins/appearanceView");
  const p = await activePreviewTokens();
  assert.equal(p.skinId, "duo");
  assert.deepEqual(p.modes.map((m) => m.mode), ["light", "dark"]);
  const dark = p.modes[1].tokens;
  assert.equal(dark["--v-bg"], "#14110d");
  assert.equal(dark["--v-accent"], "#aaccff", "les retouches de la personne comptent");
  for (const m of p.modes) for (const [k, v] of Object.entries(m.tokens)) {
    assert.match(k, /^--(v|sk)-[a-z0-9-]+$/);
    assert.ok(!k.startsWith("--sk-m-") && !/url\s*\(/i.test(v) && v.length <= 300, `${k}`);
  }
  const { EntryPreview } = await import("@/components/admin/EntryPreview");
  const html = render(React.createElement(EntryPreview, { modes: p.modes, href: "/admin/appearance", labels: { title: "Voir avec mon skin", help: "Aide", empty: "Écrivez…", light: "Clair", dark: "Sombre", change: "Changer", modes: "Modes" } }));
  assert.match(html, /<details[^>]*data-testid="entry-preview"/);
  assert.doesNotMatch(html, /<details[^>]*open/, "replié d'office");
  assert.match(html, /data-testid="entry-preview-box"[^>]*style="[^"]*--v-bg:#f4efe4/);
  assert.equal(count(html, /aria-pressed=/g), 2, "clair / sombre");
  for (const m of html.matchAll(/<button[^>]*class="([^"]*)"/g)) assert.match(m[1], /min-h-11/);
  assert.doesNotMatch(html, /<style|data-skin=/, "aucune feuille de skin : l'administration n'est jamais restylée");
  assert.match(html, /Écrivez…/);
  // le formulaire d'entrée l'inclut, et seulement si l'entrée a un texte
  const form = read("src/app/admin/(panel)/entries/EntryForm.tsx");
  assert.match(form, /has\("body"\) && <EntryPreviewBox t=\{t\} locale=\{adminLocale\} pageSkinIds=\{hasSkin \? pageSkins\.map\(\(k\) => k\.id\) : \[\]\} \/>/);   // 0.45.0: the box follows the "Skin for this page" choice when there is one
});

test("actions « Revenir au skin » et « Annuler » : réservées aux administrateurs, rien ne part sans le marqueur du formulaire, le message dit ce qui s'est passé", async () => {
  await install("plain-light", "plain-light");
  const actions = await import("@/app/admin/(panel)/appearance/actions");
  const u = await db.prisma.user.create({ data: { email: "o@example.org", name: "o", role: "owner", passwordHash: "x" } });
  globalThis.curiosaTestSession = { user: { id: u.id, sv: 0 } };
  const f = (o) => { const x = new FormData(); for (const [k, v] of Object.entries(o)) x.set(k, v); return x; };
  assert.ok((await actions.chooseSkinAction(null, f({ id: "plain-light" }))).ok);
  assert.ok((await actions.chooseSkinAction(null, f({ id: "plain-light" }))).ok, "déjà choisi : un message, pas une erreur");
  await setSetting("theme.accent", "#123456");
  assert.ok((await actions.resetSkinAction(null, f({}))).error, "sans le marqueur du formulaire : refusé");
  assert.equal((await db.prisma.setting.findUnique({ where: { key_locale: { key: "theme.accent", locale: "" } } })) !== null, true);
  const r = await actions.resetSkinAction(null, f({ what: "reset" }));
  assert.match(r.ok, /valeurs du skin|skin values/i);
  assert.equal((await db.prisma.setting.findUnique({ where: { key_locale: { key: "theme.accent", locale: "" } } })), null);
  assert.match((await actions.resetSkinAction(null, f({ what: "reset" }))).ok, /Aucune retouche à remettre|No adjustment to put back/);
  assert.ok((await actions.undoSkinAction(null, f({ what: "undo" }))).ok);
  assert.equal((await db.prisma.setting.findUnique({ where: { key_locale: { key: "theme.accent", locale: "" } } })) !== null, true, "annulé : la retouche est revenue");
  assert.ok((await actions.undoSkinAction(null, f({ what: "undo" }))).error, "plus rien à annuler : un message");
  assert.ok((await actions.undoSkinAction(null, f({}))).error);
});

test("documentation : §23 de docs/SKINS.md cite des fichiers qui existent et chaque action de la page y est décrite", () => {
  const doc = read("docs/SKINS.md");
  const section = doc.slice(doc.indexOf("## 23. La page Apparence"));
  assert.ok(section.length > 3000);
  const paths = [...section.matchAll(/`((?:src|docs)\/[A-Za-z0-9_./()\[\]-]+?)`/g)].map((m) => m[1]).filter((p) => !p.endsWith("/") || fs.existsSync(p));
  assert.ok(paths.length >= 8);
  for (const p of paths) assert.ok(fs.existsSync(p), `cité mais absent : ${p}`);
  for (const fn of ["chooseSkin", "resetToSkin", "undoLastChange", "saveSkinOptions", "saveRetouches", "activePreviewTokens"]) assert.ok(section.includes(fn), fn);
  for (const tool of ["maintenance_skin_status", "maintenance_skin_list", "maintenance_skin_install", "maintenance_skin_activate", "maintenance_skin_remove"]) assert.ok(section.includes(tool), tool);
  assert.match(doc.slice(0, 2500), /La page Apparence \(lot S7, §23\) est faite aussi/);
});
