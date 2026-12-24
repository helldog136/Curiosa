// The 404 page offers the most visited pages (anonymous visit counters, VisitDaily "page"): at most 3, at least 3 views, only pages that answer NOW,
// nothing at all (the usual 404) when the statistics are off or nothing qualifies; no write anywhere.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { createInstance } = await import("@/core/instanceService");
const { createEntry } = await import("@/core/content/service");
const { setSetting } = await import("@/core/settings");
const { FIXTURE_MODULES } = await import("../helpers/fixtureModules.mjs");
const { popularPages, rankPages } = await import("@/core/content/popularPages");
const { dayOf } = await import("@/core/stats");
const { resetModuleRegistry } = await import("@/core/modules/registry");

after(() => db.close());
const manifest = (id) => FIXTURE_MODULES.find((m) => m.manifest.id === id).manifest;
const NOW = new Date();
let n = 0;
const fresh = () => { n += 1; return new Date(NOW.getTime() + n * 11 * 60_000); }; // past the 10-minute memory cache of the previous test

beforeEach(async () => {
  await db.reset();
  globalThis.curiosaPopularRanking = undefined;
  resetModuleRegistry();
  await setSetting("i18n.default", "fr");
  await setSetting("i18n.enabled", ["fr", "en"]);
});

const views = (path, count, day = dayOf(NOW)) => db.prisma.visitDaily.upsert({ where: { day_kind_key: { day, kind: "page", key: path } }, create: { day, kind: "page", key: path, views: count, visitors: 1 }, update: { views: count } });
async function site() {
  await db.fixture("links");
  const inst = await createInstance(db.prisma, { manifest: manifest("links"), basePath: "sponsoring", names: { fr: "Partenaires", en: "Sponsors" } });
  const mk = async (slug, title, status = "published") => {
    const e = await createEntry(db.prisma, { instanceId: inst.id, locale: "fr", status, title, slug, url: "https://etoile.example.org/" });
    await db.prisma.entry.update({ where: { id: e.id }, data: { publishedAt: new Date(Date.now() - 1000), status } });
  };
  await mk("etoile-nord", "Etoile nord");
  await mk("lune-douce", "Lune douce");
  await mk("brouillon", "Brouillon", "draft");
  return inst;
}

test("rankPages: languages merged, home and low counts dropped, ties by path", () => {
  const r = rankPages([{ key: "/", views: 50 }, { key: "/a", views: 5 }, { key: "/en/a", views: 4 }, { key: "/b", views: 9 }, { key: "/c", views: 2 }, { key: "/d", views: 9 }], ["fr", "en"], "fr");
  assert.deepEqual(r.map((x) => [x.path, x.views]), [["/a", 9], ["/b", 9], ["/d", 9]].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])));
  assert.deepEqual(rankPages([{ key: "/a", views: 2 }], ["fr"], "fr"), [], "below the threshold");
});

test("the three most visited pages that answer, most viewed first, in the visitor's language", async () => {
  await site();
  await views("/sponsoring", 30); await views("/sponsoring/etoile-nord", 20); await views("/sponsoring/lune-douce", 10); await views("/sponsoring/brouillon", 99);
  const list = await popularPages("fr", fresh());
  assert.deepEqual(list.map((p) => p.href), ["/sponsoring", "/sponsoring/etoile-nord", "/sponsoring/lune-douce"]);
  assert.equal(list[0].title, "Partenaires");
  assert.equal(list[1].title, "Etoile nord");
  const en = await popularPages("en", fresh());
  assert.equal(en[0].href, "/en/sponsoring");
  assert.equal(en[0].title, "Sponsors");
});

test("a page that does not exist, an unpublished entry, a short link and the home page are never offered", async () => {
  await site();
  await db.prisma.redirect.create({ data: { path: "promo", targetUrl: "https://example.org/", active: true } });
  await views("/sponsoring/brouillon", 99); await views("/inconnue", 80); await views("/promo", 70); await views("/", 60); await views("/sponsoring/etoile-nord", 5);
  assert.deepEqual((await popularPages("fr", fresh())).map((p) => p.href), ["/sponsoring/etoile-nord"]);
});

test("statistics off or nothing qualifying: nothing (the usual 404)", async () => {
  await site();
  await views("/sponsoring", 30);
  await setSetting("stats.enabled", false);
  assert.deepEqual(await popularPages("fr", fresh()), []);
  await setSetting("stats.enabled", true);
  await db.prisma.visitDaily.deleteMany({});
  assert.deepEqual(await popularPages("fr", fresh()), []);
  await views("/sponsoring", 2);
  assert.deepEqual(await popularPages("fr", fresh()), [], "under the threshold");
});

test("reads only; the 404 page draws a titled list only when there is something, with FR/EN parity", async () => {
  await site();
  await views("/sponsoring", 30);
  const before = await db.prisma.visitDaily.findMany({ orderBy: [{ day: "asc" }, { key: "asc" }] });
  await popularPages("fr", fresh());
  assert.deepEqual(await db.prisma.visitDaily.findMany({ orderBy: [{ day: "asc" }, { key: "asc" }] }), before, "no visit written");
  const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8")), en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
  assert.ok(fr["site.notFound.popular"] && en["site.notFound.popular"]);
  const src = fs.readFileSync("src/app/(site)/not-found.tsx", "utf8");
  assert.match(src, /popular\.length > 0/, "nothing drawn without pages");
});

test("an entry unpublished after the ranking was computed is not offered on the next display (only the ranking is kept)", async () => {
  await site();
  await views("/sponsoring/etoile-nord", 20); await views("/sponsoring/lune-douce", 10);
  const at = fresh();
  assert.equal((await popularPages("fr", at)).length, 2);
  const gone = (await db.prisma.entryTranslation.findFirst({ where: { slug: "etoile-nord" } })).entryId;
  await db.prisma.entry.update({ where: { id: gone }, data: { status: "draft" } });
  assert.deepEqual((await popularPages("fr", new Date(at.getTime() + 60_000))).map((p) => p.href), ["/sponsoring/lune-douce"], "a minute later, still the cached ranking, but the page is checked again");
});
