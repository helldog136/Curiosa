// "Gone link" page: /go/<instance>/<slug> and /<basePath>/<slug> of a content instance whose entry is not there (deleted, unpublished, never existed,
// unsafe /go address) answer a 404 with ONE page for every case: « This link doesn't exist, or no longer does », a button to the instance's list.
// The usual 404 stays for an unknown instance, an instance without /go links, a path no instance owns, and a root-mounted instance.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { createInstance } = await import("@/core/instanceService");
const { createEntry } = await import("@/core/content/service");
const { setSetting } = await import("@/core/settings");
const { FIXTURE_MODULES } = await import("../helpers/fixtureModules.mjs");
const { goOutcome, entryIsGone, lookupEntry, resolveSitePath } = await import("@/core/content/sitePath");
const { goneInstanceFor, goneLinkView } = await import("@/core/content/goneLink");
const { GoneLinkPage } = await import("@/components/site/GoneLinkPage");
const React = (await import("react")).default;
const { resetModuleRegistry } = await import("@/core/modules/registry");
const { renderToStaticMarkup } = await import("react-dom/server");

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const manifest = (id) => FIXTURE_MODULES.find((m) => m.manifest.id === id).manifest;

beforeEach(async () => {
  await db.reset();
  await setSetting("i18n.default", "fr");
  await setSetting("i18n.enabled", ["fr", "en"]);
});
after(() => db.close());

async function sponsors(extra = {}) {
  await db.fixture("links");
  return createInstance(db.prisma, { manifest: manifest("links"), basePath: "sponsoring", names: { fr: "Partenaires", en: "Sponsors" }, ...extra });
}
const publish = async (instance, input, locale = "fr") => {
  const e = await createEntry(db.prisma, { instanceId: instance.id, locale, status: "published", ...input });
  await db.prisma.entry.update({ where: { id: e.id }, data: { publishedAt: new Date(Date.now() - 1000) } });
  return e;
};
const draft = async (instance, input) => {
  const e = await publish(instance, input);
  await db.prisma.entry.update({ where: { id: e.id }, data: { status: "draft" } });
  return e;
};
const page = (view) => renderToStaticMarkup(React.createElement(GoneLinkPage, { view }));
const bodyFor = async (segs, locale = "fr") => {
  const inst = await goneInstanceFor(segs, locale);
  return inst ? page(goneLinkView(inst, locale, "fr")) : null;
};

test("/go: a published entry still redirects; unknown, unpublished and unsafe entries are gone; unknown instance or no /go links = the usual 404", async () => {
  const s = await sponsors();
  await publish(s, { title: "Etoile nord", slug: "etoile-nord", url: "https://etoile.example.org/" });
  await draft(s, { title: "Lune douce", slug: "lune-douce", url: "https://lune.example.org/" });
  await publish(s, { title: "Script", slug: "script", url: "javascript:alert(1)" });
  assert.deepEqual(await goOutcome(s.key, "etoile-nord", "fr"), { kind: "redirect", url: "https://etoile.example.org/" });
  for (const slug of ["nope", "lune-douce", "script"]) {
    const o = await goOutcome(s.key, slug, "fr");
    assert.equal(o.kind, "gone", slug);
    assert.equal(o.instance.id, s.id);
  }
  assert.deepEqual(await goOutcome("unknown", "nope", "fr"), { kind: "unknown" });
  await db.prisma.moduleInstance.update({ where: { id: s.id }, data: { allowGoLinks: false } });
  assert.deepEqual(await goOutcome(s.key, "nope", "fr"), { kind: "unknown" }, "no /go links: the usual 404, unchanged");
  assert.deepEqual(await goOutcome(s.key, "etoile-nord", "fr"), { kind: "unknown" });
});

test("same body for an unknown, an unpublished and an unsafe entry (/go and the entry page): nothing tells a draft apart, no destination shown", async () => {
  const s = await sponsors();
  await draft(s, { title: "Lune douce", slug: "lune-douce", url: "https://lune.example.org/secret" });
  await publish(s, { title: "Script", slug: "script", url: "javascript:alert(1)" });
  const unknown = await bodyFor(["go", s.key, "nope"]);
  assert.ok(unknown);
  assert.equal(await bodyFor(["go", s.key, "lune-douce"]), unknown);
  assert.equal(await bodyFor(["go", s.key, "script"]), unknown);
  assert.equal(await bodyFor(["sponsoring", "nope"]), unknown, "the entry page shows the very same page");
  assert.equal(await bodyFor(["sponsoring", "lune-douce"]), unknown);
  assert.doesNotMatch(unknown, /lune|secret|example\.org|javascript/i);
  assert.equal((unknown.match(/<h1/g) ?? []).length, 1, "one heading");
  assert.match(unknown, /<h1[^>]*>Ce lien n&#x27;existe pas ou plus<\/h1>/);
  assert.match(unknown, /<p[^>]*>Ce lien n&#x27;est pas ou plus disponible\. Découvrez les autres liens du site\.<\/p>/);
  assert.match(unknown, /<a href="\/sponsoring"[^>]*class="[^"]*min-h-target[^"]*"[^>]*>Voir Partenaires<\/a>/, "one button, 44 px, to the list");
});

test("entry pages: published and other-language entries unchanged; a path no instance owns, a sub-path, the list and a root-mounted instance keep the usual answer", async () => {
  const s = await sponsors();
  await publish(s, { title: "Etoile nord", slug: "etoile-nord", url: "https://etoile.example.org/" });
  await db.fixture("pages");
  const p = await createInstance(db.prisma, { manifest: manifest("pages"), basePath: "", names: { fr: "Pages", en: "Pages" } });
  assert.equal(await goneInstanceFor(["sponsoring", "etoile-nord"], "fr"), null, "published: the entry page");
  // The French slug asked in English: the existing redirect to the right language stays.
  assert.equal((await lookupEntry(s, "en", "etoile-nord")).kind, "other-locale");
  assert.equal(await goneInstanceFor(["sponsoring", "etoile-nord"], "en"), null, "other language: redirect unchanged");
  assert.equal(await goneInstanceFor(["sponsoring"], "fr"), null, "the list itself");
  assert.equal((await resolveSitePath(["sponsoring"])).kind, "list");
  assert.equal(await goneInstanceFor(["sponsoring", "a", "b"], "fr"), null, "sub-path: usual 404");
  assert.equal(await goneInstanceFor(["nobase", "x"], "fr"), null, "no instance there: usual 404");
  assert.equal(await goneInstanceFor(["go", "unknown", "x"], "fr"), null);
  // A root-mounted instance claims every one-segment address: a missing entry there must never hide a real 404.
  assert.equal((await resolveSitePath(["missing-page"])).kind, "entry");
  assert.equal(await goneInstanceFor(["missing-page"], "fr"), null);
  assert.equal(entryIsGone(p, { kind: "missing" }), false);
  assert.equal(entryIsGone(s, { kind: "missing" }), true);
  assert.equal(entryIsGone(s, { kind: "other-locale", locale: "fr", slug: "x" }), false);
});

const view = (s) => ({ key: s.key, basePath: s.basePath, names: { fr: "Partenaires", en: "Sponsors" } });

test("language: texts and button in the visitor's language; list address with the language prefix only outside the default language", async () => {
  const s = view(await sponsors());
  assert.deepEqual(goneLinkView(s, "fr", "fr"), { title: "Ce lien n'existe pas ou plus", message: "Ce lien n'est pas ou plus disponible. Découvrez les autres liens du site.", button: "Voir Partenaires", href: "/sponsoring" });
  assert.deepEqual(goneLinkView(s, "en", "fr"), { title: "This link doesn't exist, or no longer does", message: "This link isn't available, or no longer is. See the other links on this site.", button: "See Sponsors", href: "/en/sponsoring" });
  assert.equal(goneLinkView(s, "fr", "en").href, "/fr/sponsoring");
  assert.equal(goneLinkView(s, "en", "en").href, "/sponsoring");
  // Name: visitor's language, else the default language, else the instance's key.
  assert.equal(goneLinkView({ ...s, names: { fr: "Partenaires" } }, "en", "fr").button, "See Partenaires");
  assert.equal(goneLinkView({ ...s, names: {} }, "en", "fr").button, `See ${s.key}`);
  assert.equal(goneLinkView({ ...s, basePath: null }, "en", "fr").href, "/en", "root-mounted: its root");
});

test("the instance's name is text, never markup", async () => {
  const s = view(await sponsors());
  const html = page(goneLinkView({ ...s, names: { fr: '<img src=x onerror="alert(1)">' } }, "fr", "fr"));
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /Voir &lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

test("wiring: the catch-all page sends both cases to notFound(), its not-found UI draws the page; title, robots and referrer of the page", () => {
  const nf = read("src/app/(site)/[...path]/not-found.tsx");
  assert.match(nf, /goneLinkForRequest\(\)/);
  assert.match(nf, /<GoneLinkPage view=\{view\} \/> : <SiteNotFound \/>/, "anything else: the site's usual 404");
  const pg = read("src/app/(site)/[...path]/page.tsx");
  assert.match(pg, /const go = await goOutcome\(resolved\.instanceKey, resolved\.slug, locale\);\n\s*if \(go\.kind !== "redirect"\) notFound\(\);\n\s*return redirect\(go\.url\);/);
  assert.match(pg, /if \(found\.kind === "missing"\) notFound\(\);/);
  assert.match(pg, /if \(gone\) return \{ title: goneLinkView\(gone, locale, site\.defaultLocale\)\.title, robots: \{ index: false, follow: false \}, referrer: "no-referrer" \};/);
  const gl = read("src/core/content/goneLink.ts");
  assert.match(gl, /headers\(\)\)\.get\(PATH_HEADER\)/, "the address comes from the header the proxy sets (it strips the visitor's own)");
  for (const loc of ["en", "fr"]) {
    const d = JSON.parse(read(`src/locales/${loc}.json`));
    for (const k of ["title", "message", "button"]) assert.ok(d[`site.goGone.${k}`], `${loc} site.goGone.${k}`);
    assert.match(d["site.goGone.button"], /\{name\}/);
    for (const k of ["title", "message"]) assert.ok(d[`site.goGone.${k}`].split(/\s+/).length <= 20, "20 words at most");
  }
});

test("no public list page (page setting off): the page has no button, never a link to a 404; root-mounted keeps its home button", async () => {
  const s = await sponsors();
  // The module gets an optional page, switched off: the list address answers a 404, so the page must not point to it.
  const file = path.join(db.dir, "modules", "links", "module.json");
  const m = JSON.parse(fs.readFileSync(file, "utf8"));
  m.settings = [...(m.settings ?? []), { key: "publicPage", type: "boolean", label: "Public page", default: false }];
  m.pageSetting = "publicPage";
  fs.writeFileSync(file, JSON.stringify(m));
  resetModuleRegistry();
  const inst = await goneInstanceFor(["go", s.key, "nope"], "fr");
  assert.ok(inst, "still gone: the /go answer does not depend on the list page");
  assert.equal(inst.hasList, false);
  const view = goneLinkView(inst, "fr", "fr");
  assert.equal(view.button, null);
  const html = page(view);
  assert.match(html, /Ce lien n&#x27;existe pas ou plus|Ce lien n'existe pas ou plus/);
  assert.doesNotMatch(html, /<a\b/, "no button");
  assert.equal(page(goneLinkView({ ...view, key: "x", names: {}, basePath: "sponsoring", hasList: false }, "fr", "fr")).includes("<a"), false);
  // Page switched on: the button is back.
  await setSetting(`instance.${s.id}.publicPage`, true);
  assert.equal((await goneInstanceFor(["go", s.key, "nope"], "fr")).hasList, true);
});
