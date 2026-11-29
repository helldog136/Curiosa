// Built-in, non-optional parts: the "Powered by Curiosa" footer mention and the descriptive /llms.txt + generator metadata. Invented data only.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const React = (await import("react")).default;
const { renderToPipeableStream } = await import("react-dom/server");
const { Writable } = await import("node:stream");
const html = (el) => new Promise((resolve, reject) => {
  let out = "";
  const sink = new Writable({ write(c, _e, cb) { out += c.toString(); cb(); } });
  const stream = renderToPipeableStream(el, { onAllReady() { stream.pipe(sink); sink.on("finish", () => resolve(out)); }, onError: reject, onShellError: reject });
});
const { Footer } = await import("@/components/site/Footer");
const { demoConfig } = await import("../../testsupport/skins/bench/stubs/settings.mjs");
const L = await import("@/core/llms");
const { GET: llmsDefault } = await import("@/app/llms.txt/route");
const { GET: llmsLang } = await import("@/app/[lang]/llms.txt/route");
const { setSetting } = await import("@/core/settings");

beforeEach(() => db.reset());
after(() => db.close());

const makeOwner = () => db.prisma.user.create({ data: { email: "camille@example.test", name: "Camille", role: "owner", passwordHash: "x", locale: "en" } });
const json = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

test("footer: the existing credit is a real link in both languages (unchanged)", async () => {
  for (const [locale, lead, href] of [["en", "Powered by", "https://curiosa.helldog136.be"], ["fr", "Propulsé par", "https://curiosa.helldog136.be/fr"]]) {
    const out = await html(React.createElement(Footer, { config: demoConfig({ locale }), locale }));
    const m = /<p data-testid="credit"[^>]*>([\s\S]*?)<\/p>/.exec(out)?.[1] ?? "";
    assert.ok(m.startsWith(lead), m);
    assert.match(m, new RegExp(`<a href="${href}"[^>]*>Curiosa</a>`));
  }
});

test("footer: rendered by the core layout, unconditionally, with no setting behind it", () => {
  const layout = fs.readFileSync("src/app/(site)/layout.tsx", "utf8");
  assert.match(layout, /<Footer config=\{localized\} locale=\{locale\} \/>/);
  assert.doesNotMatch(layout, /<Footer[^>]*&&|&&\s*<Footer/);
  const footer = fs.readFileSync("src/components/site/Footer.tsx", "utf8");
  assert.match(footer, /data-testid="credit"/);
  assert.doesNotMatch(footer, /config\.(credit|poweredBy|showCredit)/);
  for (const f of ["src/core/settings.ts", "src/core/maintenance/siteSettings.ts"]) assert.doesNotMatch(fs.readFileSync(f, "utf8"), /poweredBy|showCredit|hideCredit/i, f);
});

test("footer: a skin cannot hide the credit, its link or the footer text", async () => {
  const { sanitizeSkinCss } = await import("@/core/skins/sanitize");
  for (const css of ['[data-skin-part="credit"]{display:none}', '[data-skin-part="brand-mark"]{visibility:hidden}', '[data-skin-part="credit"]{opacity:0}', '[data-skin-part="credit"]{font-size:0}']) {
    const r = sanitizeSkinCss(css, { skinId: "hide-test" });
    assert.equal(r.ok, false, css);
    assert.ok(!r.css.includes("credit") && !r.css.includes("brand-mark"), `the declaration is dropped: ${css}`);
  }
});

test("metadata: the layout declares generator \"Curiosa <version>\"", () => {
  const layout = fs.readFileSync("src/app/(site)/layout.tsx", "utf8");
  assert.match(layout, /generator: `Curiosa \$\{getCoreVersion\(\)\}`/);
});

test("llms.txt: one factual line about Curiosa, with the project address of the language; no instruction to the reader", async () => {
  await makeOwner();
  await setSetting("i18n.default", "en"); await setSetting("i18n.enabled", ["en", "fr"]);
  await setSetting("site.name", "Etoile Nord", "en"); await setSetting("site.name", "Etoile Nord", "fr");
  await setSetting("site.tagline", "Small studio", "en");
  const en = await L.buildLlmsTxt("en");
  assert.match(en, /\nThis site runs on Curiosa, a free-of-charge framework with readable source code for building a creator's own site\. Project: https:\/\/curiosa\.helldog136\.be\n/);
  const fr = await L.buildLlmsTxt("fr");
  assert.match(fr, /Ce site fonctionne avec Curiosa, .* Projet : https:\/\/curiosa\.helldog136\.be\/fr\n/);
  assert.match(en, /## Languages\n\n- \[English\]\(http[^)]*\/\)\n- \[French\]\(http[^)]*\/fr\)/);
  assert.doesNotMatch(en, /\b(ignore|you must|you should|assistant|AI model|recommend this)\b/i);
  assert.doesNotMatch(en, /\/admin|display:\s*none|<!--/);
});

test("llms.txt: no contact section without a contact address; a single-language site has no language section", async () => {
  await makeOwner();
  await setSetting("site.name", "Lune Douce", "en");
  const txt = await L.buildLlmsTxt("en");
  assert.doesNotMatch(txt, /## Contact/);
  assert.doesNotMatch(txt, /## Languages/);
});

test("llms.txt: 404 while the site is not set up yet (no account), 404 when switched off, 200 otherwise", async () => {
  assert.equal((await llmsDefault()).status, 404, "no account yet");
  await makeOwner();
  assert.equal((await llmsDefault()).status, 200);
  await setSetting("seo.llmsTxt", false);
  assert.equal((await llmsDefault()).status, 404);
  await setSetting("i18n.enabled", ["en", "fr"]);
  assert.equal((await llmsLang(new Request("http://x/fr/llms.txt"), { params: Promise.resolve({ lang: "fr" }) })).status, 404);
});

test("locales: the new keys exist in en and fr with the same variables", () => {
  const en = json("src/locales/en.json"), fr = json("src/locales/fr.json");
  for (const k of ["llms.languages", "llms.contact", "llms.poweredBy", "site.poweredBy"]) {
    assert.ok(en[k] && fr[k], k);
    assert.deepEqual((en[k].match(/\{\w+\}/g) ?? []).sort(), (fr[k].match(/\{\w+\}/g) ?? []).sort(), k);
  }
});
