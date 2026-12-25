// Catalogue (Extensions > Add), visual hierarchy audit item I1: a card's "Discover" link is a secondary button (outline); the primary button
// belongs to the details page ("Install on my site"). Nothing is removed: same link, same label, same address, same pending label.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const page = read("src/app/admin/(panel)/extensions/add/page.tsx");
const ui = read("src/components/admin/ui.ts");

/** The card of one catalogue entry (the function that draws one <li>), up to its closing tag. */
const card = (() => {
  const i = page.indexOf("<CatalogueDetailsLink");
  assert.ok(i > 0, "the card still has its Discover link");
  const start = page.lastIndexOf("<li", i), end = page.indexOf("</li>", i);
  return page.slice(start, end);
})();

test("a card of the grid has no primary button: its Discover link is the plain (secondary) button", () => {
  assert.doesNotMatch(card, /btnPrimary/, "no primary button on a card");
  assert.match(card, /<CatalogueDetailsLink [^>]*className=\{ui\.btn\} /, "Discover is the secondary button");
  assert.match(ui, /^\s*btn: "[^"]*border border-line bg-surface/m, "the secondary button is an outline on the surface colour");
});

test("nothing lost: the Discover link keeps its address, its labels (simple and advanced) and its pending label", () => {
  assert.match(card, /href=\{withQuery\(EXTENSIONS_ADD_DETAILS_HREF, \{ id: e\.id \}\)\}/);
  assert.match(card, /query=\{`id=\$\{encodeURIComponent\(e\.id\)\}`\}/);
  assert.match(card, /pendingLabel=\{t\("progress\.opening"\)\}/);
  assert.match(card, /advanced \? t\("catalogue\.details"\) : t\("catalogue\.details\.simple"\)/);
});

test("the primary button of the flow is the install button of the details page", () => {
  const details = read("src/app/admin/(panel)/extensions/add/details/DetailsView.tsx");
  assert.match(details, /t\("catalogue\.install"\)/, "the details page keeps \"Install on my site\"");
  assert.match(details, /<ActionForm /, "drawn by the form component, whose submit button is the primary button");
});
