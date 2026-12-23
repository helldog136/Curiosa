import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// Behaviour of the menu editor, read from the markup the real component renders (react-dom/server), not from its source text.
const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const { NavEditor } = await import("@/components/admin/NavEditor");

const FR = { code: "fr", name: "Français" };
const EN = { code: "en", name: "English" };
const strings = {
  label: "Label", href: "Address", hrefHelp: "A page of your site (/contact) or a full address", hrefPlaceholder: "https://…", groupName: "Submenu name",
  up: "Move up", down: "Move down", remove: "Remove from menu", "kind.link": "Free link", "kind.group": "Submenu", group: "Submenu", add: "Add to the menu", addLink: "Add a link", addGroup: "Create a submenu",
  notInMenu: "Pages that are not in the menu", notInMenuHelp: "Help", notInMenuNone: "None", tree: "Menu items", empty: "Empty menu",
};
const link = (label = { fr: "Contact" }) => ({ uid: "n1", kind: "link", href: "/contact", label });
const render = (locales, initial) => renderToStaticMarkup(React.createElement(NavEditor, { locales, initial, notInMenu: [], advanced: false, limits: { total: 20, children: 8 }, strings }));
/** The text of a rendered element, tags removed. */
const text = (html) => html.replace(/<[^>]*>/g, "");

test("éditeur de menu : le libellé (ce qu'on lit) est demandé avant l'adresse (où ça mène)", () => {
  const html = render([FR], [link()]);
  const labelAt = html.indexOf(">Label<"), hrefAt = html.indexOf(">Address<");
  assert.ok(labelAt > -1 && hrefAt > -1, "both fields are rendered");
  assert.ok(labelAt < hrefAt, "libellé avant adresse");
  // The short help sits under the address field, inside the same label element.
  const addressField = html.slice(html.lastIndexOf("<label", hrefAt), html.indexOf("</label>", hrefAt));
  assert.ok(addressField.includes(strings.hrefHelp), "aide courte sous le champ adresse");
  assert.ok(addressField.indexOf("<input") < addressField.indexOf(strings.hrefHelp), "…après le champ, pas avant");
  // Same order with several languages.
  const multi = render([FR, EN], [link()]);
  assert.ok(multi.indexOf(">Label<") < multi.indexOf(">Address<"));
});

test("éditeur de menu : pas de « — Langue » quand le site n'a qu'une langue ; un titre commun sinon", () => {
  const single = render([FR], [link(), { uid: "g1", kind: "group", label: { fr: "Blog" } }]);
  assert.ok(!single.includes("<fieldset"), "one language: plain labelled fields, no language group");
  assert.ok(!single.includes("Français"), "one language: the language is never written");
  assert.equal((single.match(/>Label</g) ?? []).length, 1);
  assert.equal((single.match(/>Submenu name</g) ?? []).length, 1);

  const multi = render([FR, EN], [link(), { uid: "g1", kind: "group", label: { fr: "Blog" } }]);
  assert.equal((multi.match(/<fieldset/g) ?? []).length, 2, "one group per field (link label, submenu name)");
  assert.equal((multi.match(/<legend[^>]*>Label<\/legend>/g) ?? []).length, 1, "a common title for the link label");
  assert.equal((multi.match(/<legend[^>]*>Submenu name<\/legend>/g) ?? []).length, 1, "a common title for the submenu name");
  // The language is a small caption above each input, never glued to the title.
  assert.equal((multi.match(/<span class="[^"]*text-xs text-muted">Français<\/span>/g) ?? []).length, 2);
  assert.equal((multi.match(/<span class="[^"]*text-xs text-muted">English<\/span>/g) ?? []).length, 2);
  for (const html of [single, multi]) assert.ok(!text(html).includes(" — "), "jamais de « — Langue » accolé au titre");
});

test("éditeur de menu : boutons de déplacement et de retrait avec texte, sous les champs", () => {
  const html = render([FR], [link()]);
  assert.ok(html.includes("↑ Move up") && html.includes("↓ Move down"), "arrows come with their words");
  assert.match(html, /data-action="remove"[^>]*>Remove from menu</);
  for (const [, action, label] of html.matchAll(/<button[^>]*data-action="(\w+)"[^>]*>([^<]*)</g)) assert.ok(label.replace(/[↑↓→←\s]/g, "").length > 0, `${action} has a text`);
  assert.ok(!html.includes("absolute right-3 top-3"), "the buttons are not pinned in a corner of the card");
  // « sous les champs » : the controls come after every field of the card.
  const controlsAt = html.indexOf("data-controls");
  assert.ok(controlsAt > html.lastIndexOf("<input autoComplete"), "controls after the last field");
  assert.equal(html.indexOf("data-controls"), html.lastIndexOf("data-controls"), "one controls block for one item");
  const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
  assert.ok(fr["navigation.hrefHelp"] && en["navigation.hrefHelp"]);
  assert.ok(!/raccourci/i.test(fr["navigation.hrefHelp"] + fr["navigation.href"] + fr["navigation.hrefPlaceholder"]));
});
