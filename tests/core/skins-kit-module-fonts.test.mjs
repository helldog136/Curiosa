// `kit-font-not-used` and module parts (`skin:check --visual`): a font that only a module part rule cites (`[data-skin-part="<module>.<part>"]`) is not "unused",
// even though the demonstration site installs no module. Pure helper tests: no browser (the browser runs are in skins-kit-visual.test.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { copySkin } from "../helpers/skins.mjs";
import { makeTempDir } from "../helpers/tmp.mjs";
import { familyKey, fontVerdict, moduleFontFamilies, shorthandFamilies, sheetRules } from "../../testsupport/skins/visual/fonts.mjs";

const { MODULE_PART_RE } = await import("../../src/core/skins/allowlist.ts");
const { staticCheck } = await import("../../testsupport/skins/static.mjs");
const { prepareSite } = await import("../../testsupport/skins/bench/site.mjs");
const tmp = makeTempDir("curiosa-kit-module-fonts-");
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const families = (sheet) => [...moduleFontFamilies(sheet, MODULE_PART_RE)].sort();

test("a family cited only by a module part rule is found, in font-family and in the font shorthand, inside @media too", () => {
  const sheet = '@font-face{font-family:"Cards Face";src:url("/skins/x/1.0.0/fonts/c.woff2") format("woff2")}'
    + ':root[data-skin="x"] [data-skin-part="blog-cards.title"]{font-family:"Cards Face", Georgia, serif}'
    + '@media (min-width: 40rem){:root[data-skin="x"] [data-skin-part="blog-cards.card"] h3{font:italic 600 1rem/1.2 Other Face, serif}}'
    + ':root[data-skin="x"] [data-skin-part="list"]{font-family:"Core Only", serif}';
  assert.deepEqual(families(sheet), ["cards face", "georgia", "other face", "serif"]);
});

test("a core part, a region or the root token do not count as a module part", () => {
  const sheet = ':root[data-skin="x"]{--v-font:"Body Face", serif}'
    + ':root[data-skin="x"] [data-skin-part="nav-link"]{font-family:"Nav Face"}'
    + ':root[data-skin="x"] [data-skin-region="footer"]{font:700 1rem "Footer Face"}';
  assert.deepEqual(families(sheet), []);
});

test("var() is followed one step to a custom property declared in the sheet", () => {
  const sheet = ':root[data-skin="x"]{--sk-cards-face:"Cards Face", serif}:root[data-skin="x"] [data-skin-part="blog-cards.title"]{font-family:var(--sk-cards-face)}';
  assert.ok(moduleFontFamilies(sheet, MODULE_PART_RE).has(familyKey("Cards Face")));
});

test("font shorthand: the families follow the size and the line height", () => {
  assert.deepEqual(shorthandFamilies('italic 600 1rem/1.2 "Cards Face", serif'), ["cards face", "serif"]);
  assert.deepEqual(shorthandFamilies("700 clamp(1rem, 2vw, 2rem)/var(--lh) Cards Face, serif"), ["cards face", "serif"]);
  assert.deepEqual(shorthandFamilies("caption"), []);
  assert.equal(sheetRules("@layer a, b;a{color:red}").length, 1);
});

test("verdict (a): a font cited only by a module part rule, never drawn, gets no warning", () => {
  assert.equal(fontVerdict(undefined, { modulePart: true }), null);
  assert.equal(fontVerdict(new Set(["unloaded"]), { modulePart: true }), null);
  assert.equal(fontVerdict(new Set(["loaded"]), { modulePart: true }), null);
});

test("verdict (b, c): a font cited nowhere, or cited by --v-font but never loaded, still gets kit-font-not-used", () => {
  assert.equal(fontVerdict(undefined), "kit-font-not-used");
  assert.equal(fontVerdict(new Set(["unloaded"])), "kit-font-not-used");
  assert.equal(fontVerdict(new Set(["loaded"])), null);
});

test("verdict: an unreadable file stays an error, module part or not", () => {
  assert.equal(fontVerdict(new Set(["error"]), { modulePart: true }), "kit-font-not-loaded");
  assert.equal(fontVerdict(new Set(["error"])), "kit-font-not-loaded");
  assert.equal(fontVerdict(new Set(["error", "loaded"])), null);
});

test("on the real sanitized sheet (static check, then the demonstration site), a blog-cards rule keeps its family", async () => {
  const dir = path.join(tmp, "kit-module-font");
  copySkin("plain-light", dir, {
    id: "kit-module-font",
    patch: (m) => { m.assets = [{ file: "fonts/cards.woff2", kind: "font", license: "OFL-1.1", licenseFile: "LICENSES/cards-OFL.txt", author: "Auteur", source: "https://example.org/font", family: "Cards Face", weight: "600", style: "italic" }]; },
    files: {
      "fonts/cards.woff2": fs.readFileSync("src/components/brand/curiosa-wordmark.woff2"), "LICENSES/cards-OFL.txt": "SIL Open Font License 1.1 (texte de démonstration)\n",
      "skin.css": '@font-face { font-family: "Cards Face"; src: url(skin:fonts/cards.woff2) format("woff2"); font-weight: 600; font-style: italic; }\n[data-skin-part="blog-cards.title"] { font-family: \'Cards Face\', Georgia, serif; }\n',
    },
  });
  const st = await staticCheck(dir, { coreVersion: "0.4.0" });
  const site = await prepareSite(st);
  assert.ok(moduleFontFamilies(site.sheet, MODULE_PART_RE).has(familyKey("Cards Face")), "the sanitized sheet keeps the blog-cards rule and its family");
});
