import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const h = React.createElement;
const G = await import("@/core/glow");
const { ShowWhen } = await import("@/components/admin/ShowWhen");
const { ThemePicker } = await import("@/components/admin/ThemePicker");
const { TextField } = await import("@/components/admin/Field");
const { ui } = await import("@/components/admin/ui");

const spots = (css) => [...css.matchAll(/radial-gradient\((\d+)rem (\d+)rem at (\d+)% (\d+)%,hsla\((\d+),(\d+)%,(\d+)%,([\d.]+)\)/g)].map((m) => ({ w: +m[1], h: +m[2], x: +m[3], y: +m[4], hue: +m[5], alpha: +m[8] }));
const ACCENT = "#e8a23b";
const T = (over = {}) => ({ ...G.GLOW_PRESETS.soft, ...over });

test("halo : rien si désactivé ; préréglages doux et marqué ; valeur inconnue ignorée", () => {
  assert.equal(G.glowCss("none", T(), ACCENT), "");
  const soft = G.glowCss("soft", T(), ACCENT), strong = G.glowCss("strong", T(), ACCENT);
  for (const css of [soft, strong]) assert.match(css, /^body\{background-image:.*;background-repeat:no-repeat;background-attachment:fixed\}$/);
  assert.equal(spots(soft).length, 2);
  assert.equal(spots(strong).length, 3);
  assert.ok(Math.max(...spots(strong).map((s) => s.alpha)) > Math.max(...spots(soft).map((s) => s.alpha)));
  assert.equal(G.isGlowLevel("custom"), true);
  assert.equal(G.isGlowLevel("n'importe quoi"), false);
});

test("halo : nombre de taches réglable, 1 à 8", () => {
  for (const n of [1, 4, 8]) assert.equal(spots(G.glowCss("custom", T({ count: n }), ACCENT)).length, n);
});

test("halo : déterministe — même graine, même résultat ; graine différente, autre disposition", () => {
  const a = G.glowCss("custom", T({ count: 5, seed: 42 }), ACCENT);
  assert.equal(G.glowCss("custom", T({ count: 5, seed: 42 }), ACCENT), a);
  assert.notEqual(G.glowCss("custom", T({ count: 5, seed: 43 }), ACCENT), a);
});

test("halo : variation de taille — nulle = toutes pareilles ; forte = tailles qui varient, dans les bornes ±variation", () => {
  const same = spots(G.glowCss("custom", T({ count: 6, size: 60, variance: 0 }), ACCENT));
  assert.ok(same.every((s) => s.w === 60));
  const varied = spots(G.glowCss("custom", T({ count: 8, size: 60, variance: 50 }), ACCENT));
  assert.ok(new Set(varied.map((s) => s.w)).size > 1);
  assert.ok(varied.every((s) => s.w >= 30 && s.w <= 90), JSON.stringify(varied.map((s) => s.w)));
});

test("halo : décalage de teinte maximal — 0 = toutes l'accent ; sinon chaque tache reste dans ±décalage de l'accent", () => {
  const accentHue = spots(G.glowCss("custom", T({ count: 4, hue: 0 }), ACCENT))[0].hue;
  assert.ok(spots(G.glowCss("custom", T({ count: 8, hue: 0 }), ACCENT)).every((s) => s.hue === accentHue));
  const shifted = spots(G.glowCss("custom", T({ count: 8, hue: 40, seed: 3 }), ACCENT));
  const dist = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  assert.ok(shifted.every((s) => dist(s.hue, accentHue) <= 41), JSON.stringify(shifted.map((s) => s.hue)));
  assert.ok(new Set(shifted.map((s) => s.hue)).size > 1, "les taches ont des teintes différentes");
});

test("halo : intensité réglable, positions dans la page", () => {
  const low = spots(G.glowCss("custom", T({ count: 6, intensity: 10 }), ACCENT)), high = spots(G.glowCss("custom", T({ count: 6, intensity: 40 }), ACCENT));
  assert.ok(Math.max(...low.map((s) => s.alpha)) <= 0.101);
  assert.ok(Math.max(...high.map((s) => s.alpha)) > Math.max(...low.map((s) => s.alpha)));
  assert.ok(high.every((s) => s.x >= 0 && s.x <= 100 && s.y >= 0 && s.y <= 100));
});

test("halo : suit la couleur d'accent (teinte de base) et reste visible même avec un accent très clair ou très sombre", () => {
  const blue = spots(G.glowCss("custom", T({ hue: 0 }), "#3b6fe8"))[0].hue, orange = spots(G.glowCss("custom", T({ hue: 0 }), ACCENT))[0].hue;
  assert.ok(Math.abs(blue - orange) > 60);
  for (const accent of ["#ffffff", "#000000"]) assert.match(G.glowCss("soft", T(), accent), /hsla\(\d+,\d+%,(3[89]|[4-6]\d)%/);
});

test("halo : réglages normalisés — hors limites ramenés aux bornes, texte ou vide ignorés", () => {
  const n = G.normalizeTuning({ count: 99, size: 5, variance: -3, hue: 999, intensity: "abc", seed: 0 });
  assert.deepEqual(n, { count: 8, size: 30, variance: 0, hue: 180, intensity: G.GLOW_PRESETS.soft.intensity, seed: 1, color: "" });
  assert.deepEqual(G.normalizeTuning(undefined), G.GLOW_PRESETS.soft);
  assert.deepEqual(G.normalizeTuning({ count: "", size: "75.4" }).size, 75);
});

test("halo : branché sur le site, choisi dans l'admin (simple : niveaux ; avancé : réglages fins), validé côté serveur", () => {
  assert.match(fs.readFileSync("src/core/skins/render.ts", "utf8"), /glowCss\(glowLevel, localized\.glow\.custom, theme\.accent, scope\)/, "la composition des skins écrit le halo du site");
  assert.match(fs.readFileSync("src/app/(site)/layout.tsx", "utf8"), /resolveLook\(localized,/);
  const page = fs.readFileSync("src/app/admin/(panel)/appearance/touches/page.tsx", "utf8");
  assert.match(page, /name="glow"/);
  for (const k of ["count", "size", "variance", "hue", "intensity", "seed"]) assert.match(page, new RegExp(`name="glow_${k}"`));
  assert.match(page, /advanced \? \[\{ value: "custom"/, "« personnalisé » seulement en mode avancé");
  // l'enregistrement du halo vit dans le cœur des skins (core/skins/appearance.ts), appelé par l'action de la page Apparence
  const actions = fs.readFileSync("src/core/skins/appearance.ts", "utf8");
  assert.match(actions, /normalizeTuning\(input\.glowTuning\)/);
  assert.match(actions, /input\.advanced \|\| input\.glow !== "custom"/, "le mode simple ne peut pas activer le personnalisé");
});

test("admin : « Powered by Curiosa vX.Y.Z » est tout en bas de la page (hors du menu), pour tous les rôles et dans les deux modes", () => {
  const layout = fs.readFileSync("src/app/admin/(panel)/layout.tsx", "utf8");
  const footer = layout.slice(layout.indexOf('<footer'));
  assert.match(footer, /data-testid="app-version"/);
  assert.match(footer, /<CuriosaMark newTab \/> v\{readVersion\(\)\}/, "le nom passe par le composant verrouillé CuriosaMark");
  assert.ok(layout.indexOf("</MobileMenu>") < layout.indexOf('<footer'), "après le menu et le contenu, pas dans la liste des liens");
  const before = layout.slice(0, layout.indexOf('data-testid="app-version"'));
  assert.ok(!/(role|advanced)\s*(===|&&)[^<]{0,40}$/.test(before.slice(-120)), "pas conditionné au rôle ni au mode");
});

test("halo : couleur propre aux taches (sinon l'accent) ; le décalage de teinte part de cette couleur ; valeur invalide ignorée", () => {
  const hue = (css) => spots(css)[0].hue;
  const accent = hue(G.glowCss("custom", T({ hue: 0 }), ACCENT));
  const pink = hue(G.glowCss("custom", T({ hue: 0, color: "#e8337a" }), ACCENT));
  assert.ok(Math.abs(pink - accent) > 100, "les taches prennent la couleur choisie, pas celle de l'accent");
  assert.ok(Math.abs(pink - 337) < 6);
  assert.equal(G.normalizeTuning({ color: "#E8337A" }).color, "#e8337a");
  for (const bad of ["red", "#12", "url(x)", 5, null, "#ggg111"]) assert.equal(G.normalizeTuning({ color: bad }).color, "", String(bad));
  assert.equal(G.GLOW_PRESETS.soft.color, "", "les préréglages suivent l'accent");
  const shifted = spots(G.glowCss("custom", T({ count: 6, hue: 30, color: "#e8337a", seed: 4 }), ACCENT)).map((x) => x.hue);
  assert.ok(shifted.every((h) => Math.min(Math.abs(h - 337), 360 - Math.abs(h - 337)) <= 31), JSON.stringify(shifted));
});

test("admin : un bloc de réglages n'apparaît que lorsque son choix est sélectionné (halo « personnalisé », description du fond « personnalisé »), sans perdre les valeurs", () => {
  const page = fs.readFileSync("src/app/admin/(panel)/appearance/touches/page.tsx", "utf8");
  assert.match(page, /<ShowWhen field="glow" equals="custom" initial=\{glowLevel\}>/);
  assert.match(page, /<ShowWhen field="bgPreset" equals="custom" initial=\{bgPreset\}>/);
  // The real component, rendered: hidden unless the initial choice is the one it waits for; the fields are always in the markup, so they are always sent.
  const fields = h("input", { name: "glow_count", defaultValue: "3" });
  const soft = renderToStaticMarkup(h(ShowWhen, { field: "glow", equals: "custom", initial: "soft" }, fields));
  const custom = renderToStaticMarkup(h(ShowWhen, { field: "glow", equals: "custom", initial: "custom" }, fields));
  assert.match(soft, /^<div hidden="">/, "another choice: the block is hidden");
  assert.ok(!/hidden/.test(custom), "the awaited choice: the block is shown");
  for (const html of [soft, custom]) assert.ok(html.includes('name="glow_count"') && html.includes('value="3"'), "masqué par `hidden` : les champs restent dans le formulaire et sont envoyés");
  assert.match(renderToStaticMarkup(h(ShowWhen, { field: "bgPreset", equals: "custom", initial: "" }, fields)), /^<div hidden="">/, "no choice yet: hidden");
  // This one stays text: reading a radio group (RadioNodeList) happens in an effect, which only runs in a browser DOM.
  assert.match(fs.readFileSync("src/components/admin/ShowWhen.tsx", "utf8"), /RadioNodeList/);
});

test("admin : les sélecteurs de couleur sont de vraies pastilles visibles (pas aplaties par le remplissage des champs texte)", () => {
  assert.match(ui.colorInput, /^block h-11 w-full cursor-pointer[^"]*p-1/);
  // The theme picker: the background and accent pickers use that class (and only them: the optional colours have their own narrower variant).
  const names = { custom: "Custom" };
  const labels = { background: "Background", accent: "Accent", accent2: "Second", surface: "Cards", text: "Text", addSecond: "Add", removeSecond: "Remove", optionalHint: "Empty: automatic", invalid: "Use #rrggbb",
    advice: { tryOne: "a", keep: "b", use: "c", proposal: "d {color}", kept: "e", review: "f" } };
  const picker = renderToStaticMarkup(h(ThemePicker, { background: "#123456", accent: "#e8a23b", accent2: "", surface: "", text: "", advanced: false, names, labels }));
  const esc = (v) => v.replace(/&/g, "&amp;"); // the markup escapes "&" in attribute values
  const colors = [...picker.matchAll(/<input [^>]*type="color"[^>]*>/g)].map((m) => m[0]);
  assert.equal(colors.length, 2, "fond et accent");
  for (const c of colors) assert.ok(c.includes(`class="${esc(ui.colorInput)}"`), "the picker is the colour swatch, not a text field");
  // A colour field of the shared form components too: not the text-field class.
  const field = renderToStaticMarkup(h(TextField, { label: "Colour", name: "tint", type: "color", defaultValue: "#e8a23b" }));
  assert.ok(field.includes(`class="${esc(ui.colorInput)}"`) && !field.includes(esc(ui.input)), "type=color uses ui.colorInput, never ui.input");
  assert.ok(renderToStaticMarkup(h(TextField, { label: "Name", name: "nm" })).includes(`class="${esc(ui.input)}"`), "a text field still uses ui.input");
});
