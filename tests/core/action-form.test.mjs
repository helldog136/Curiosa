import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const h = React.createElement;
const { ActionForm } = await import("@/components/admin/ActionForm");
const { Tabs } = await import("@/components/admin/Tabs");
const { clearSecrets } = await import("@/components/admin/keepValues");

const src = fs.readFileSync("src/components/admin/ActionForm.tsx", "utf8");
const formHtml = (props = {}) => renderToStaticMarkup(h(ActionForm, { action: async () => null, submitLabel: "Save the role", ...props }, h("input", { name: "name" })));

test("formulaires admin : après « Enregistrer », les champs gardent la valeur enregistrée (pas de remise à zéro automatique de React)", () => {
  const html = formHtml();
  const tag = html.match(/<form[^>]*>/)[0];
  assert.ok(!/\baction=/.test(tag), "pas de <form action> : React remettrait les champs à leur ancienne valeur");
  assert.match(tag, /method="post"/);
  assert.ok(!/\baction=/.test(html), "no action attribute anywhere in the rendered form");
  // The handlers below only exist in a browser (no DOM here): they stay text checks.
  assert.match(src, /onSubmit=\{onSubmit\}/);
  assert.match(src, /e\.preventDefault\(\)/);
  assert.match(src, /startTransition\(\(\) => formAction\(data\)\)/);
  assert.match(src, /new FormData\(form, submitter/, "le bouton qui a envoyé le formulaire est pris en compte");
});

test("formulaires admin : la confirmation reste demandée, les mots de passe sont vidés, seuls les formulaires de création se vident", () => {
  assert.match(src, /askConfirm\(confirmMessage, \{ focusCancel: !!danger \}\)\)\) return/);
  assert.match(src, /clearSecrets\(ref\.current\)/);
  // clearSecrets, run on a minimal form: password and secret fields are emptied, the others keep their value.
  const field = (attrs, value) => ({ attrs, value });
  const fields = [field({ type: "password" }, "pw"), field({ "data-secret": "" }, "tok"), field({ type: "text" }, "camille"), field({ type: "email" }, "camille@example.org")];
  const matches = (sel, f) => {
    const m = sel.trim().match(/^input\[([a-z-]+)(?:=([a-z]+))?\]$/);
    if (!m) assert.fail(`unsupported selector ${sel}`);
    return m[2] === undefined ? m[1] in f.attrs : f.attrs[m[1]] === m[2];
  };
  const form = { querySelectorAll: (selector) => fields.filter((f) => selector.split(",").some((part) => matches(part, f))) };
  clearSecrets(form);
  assert.deepEqual(fields.map((f) => f.value), ["", "", "camille", "camille@example.org"]);
  assert.doesNotThrow(() => clearSecrets(null));
  assert.match(src, /if \(state\.ok && reset\) ref\.current\.reset\(\)/);
  for (const f of ["users/page.tsx", "redirects/page.tsx"]) {
    const page = fs.readFileSync(`src/app/admin/(panel)/${f}`, "utf8");
    assert.match(page, /<ActionForm action=\{create\w+\}[^>]*\breset\b/, f);
  }
  // Création d'un jeton : le formulaire est remonté (donc vidé) après chaque création, le jeton affiché reste à l'écran.
  assert.match(fs.readFileSync("src/components/admin/McpTokenCreator.tsx", "utf8"), /<form onSubmit=\{submitKeepingValues\(submit\)\} key=\{created\?\.token/);
  for (const f of ["settings/page.tsx", "navigation/page.tsx", "home/page.tsx", "instances/[id]/page.tsx"])
    assert.ok(!/<ActionForm[^>]*\breset\b/.test(fs.readFileSync(`src/app/admin/(panel)/${f}`, "utf8")), `${f} : un formulaire de réglages ne se vide jamais`);
});

test("réglages : une page à onglets (site, langues, confidentialité, e-mail) au lieu d'une page interminable ; un seul formulaire, onglets mémorisés dans l'adresse", () => {
  // The "site" tab's fields live in IdentitySection.tsx (moved out of the page by the language switch, I5): the two files together are the page.
  const page = fs.readFileSync("src/app/admin/(panel)/settings/page.tsx", "utf8") + fs.readFileSync("src/app/admin/(panel)/settings/IdentitySection.tsx", "utf8");
  for (const id of ["site", "languages", "privacy", "mail"]) assert.match(page, new RegExp(`data-tab="${id}"`));
  assert.match(page, /submitTabs="site languages privacy"/, "pas de bouton « Enregistrer » sur l'onglet e-mail (autre formulaire)");
  // What that prop does: the send button of the form is only in the tabs listed (data-tab), so it is absent from the mail tab.
  const withTabs = formHtml({ submitTabs: "site languages privacy" });
  assert.match(withTabs, /<div data-tab="site languages privacy"><div[^>]*><button type="submit"[^>]*>[\s\S]*Save the role/);
  const defs = ["site", "languages", "privacy", "mail"].map((id) => ({ id, label: id }));
  const html = renderToStaticMarkup(h(Tabs, { tabs: defs, initial: "mail" }, h("section", { "data-tab": "site" }, h("input", { name: "title", required: true })), h("section", { "data-tab": "mail" }, "mail")));
  assert.match(html, /data-active="mail"/);
  for (const id of defs.map((d) => d.id)) assert.ok(html.includes(`[data-tabs-root][data-active="${id}"] [data-tab]:not([data-tab~="${id}"]){display:none}`), `${id}: the other tabs are hidden by a CSS rule`);
  assert.match(html, /<section data-tab="site"><input (?=[^>]*name="title")(?=[^>]*required)[^>]*\/><\/section>/, "masquage par CSS : les champs masqués restent dans le formulaire");
  assert.ok(!/<[a-z]+[^>]*\shidden[=\s>]/.test(html), "no panel is hidden by the markup itself");
  // Browser-only behaviour (address fragment, invalid-field listener): no DOM in the tests, so these stay text checks.
  const tabs = fs.readFileSync("src/components/admin/Tabs.tsx", "utf8");
  assert.match(tabs, /window\.location\.hash/);
  assert.match(tabs, /addEventListener\("invalid"/, "un champ obligatoire invalide dans un onglet caché fait basculer sur cet onglet");
});
