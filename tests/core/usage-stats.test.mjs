// Usage statistics, part A (opt-in): the id, the message, the switch. Nothing is sent by this code; these tests prove what WOULD be sent.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const S = await import("@/core/usageStats");
const { getSetting } = await import("@/core/settings");
const { createCatalogue } = await import("../helpers/catalogue.mjs");
const cat = createCatalogue();

beforeEach(async () => { await db.reset(); });
after(() => db.close());

const rows = () => db.prisma.auditLog.findMany({ orderBy: { createdAt: "asc" } });

test("by default nothing is on and nothing is decided", async () => {
  assert.deepEqual(await S.getStatsState(), { enabled: false, decided: false });
  assert.equal(await getSetting(S.STATS_ID_KEY), undefined);
});

test("yes: a random 24-character code is saved; the message holds exactly v, id, core, modules", async () => {
  const p = await S.enableStats("o@example.org");
  assert.match(p.id, S.STATS_ID_RE);
  assert.deepEqual(Object.keys(p).sort(), ["core", "id", "modules", "v"]);
  assert.equal(p.v, 1);
  assert.equal(await getSetting(S.STATS_ID_KEY), p.id);
  assert.deepEqual(await S.getStatsState(), { enabled: true, decided: true });
  assert.deepEqual((await rows()).map((r) => r.action), ["stats.on"]);
});

test("the preview is the message: buildPayload gives the same object that enabling returns", async () => {
  const p = await S.enableStats("o@example.org");
  assert.deepEqual(await S.buildPayload(), p);
});

test("the code does not depend on the host, the site name or the address: two sites get unrelated codes", async () => {
  const a = await S.enableStats("o@example.org");
  await S.disableStats("o@example.org");
  const b = await S.enableStats("o@example.org");
  assert.notEqual(a.id, b.id);
  assert.ok(!JSON.stringify(a).includes("example"), "no address or name in the message");
});

test("off: stops and ERASES the code; a later yes makes a new one", async () => {
  const a = await S.enableStats("o@example.org");
  await S.disableStats("o@example.org");
  assert.equal(await getSetting(S.STATS_ID_KEY), undefined);
  assert.deepEqual(await S.getStatsState(), { enabled: false, decided: true });
  assert.notEqual((await S.enableStats("o@example.org")).id, a.id);
  assert.deepEqual((await rows()).map((r) => r.action), ["stats.on", "stats.off", "stats.on"]);
});

test("no: answering no at the start records the answer, with no code", async () => {
  await S.disableStats("o@example.org");
  assert.equal(await getSetting(S.STATS_ID_KEY), undefined);
  assert.deepEqual(await S.getStatsState(), { enabled: false, decided: true });
});

test("modules: only the ones from the public catalogue are listed; a custom module never is", async () => {
  const item = await cat.add("blog", { manifest: { version: "1.4.0" } });
  await db.prisma.module.createMany({ data: [
    { id: "blog", source: "git", repoUrl: item.repo, subdir: item.subdir, version: "1.4.0" },
    { id: "etoile-nord", source: "git", repoUrl: "https://example.test/lune-douce/mods", subdir: null, version: "0.2.0" },
  ] });
  const mods = await S.publicCatalogueModules();
  assert.deepEqual(mods, [{ id: "blog", version: "1.4.0" }]);
});

test("texts: the bubble stays short and calm; the IP fact is in the Details fold (FR and EN)", async () => {
  const fs = await import("node:fs");
  for (const lang of ["fr", "en"]) {
    const d = JSON.parse(fs.readFileSync(`src/locales/${lang}.json`, "utf8"));
    const words = (s) => s.trim().split(/\s+/).length;
    assert.ok(words(d["stats.help"]) <= 20, `${lang}: bubble of 20 words at most`);
    assert.ok(!/\bIP\b|journal|log/i.test(d["stats.help"]), `${lang}: the bubble does not carry the IP sentence`);
    assert.ok(/\bIP\b/.test(d["stats.details.ip"]) && /journal|log/i.test(d["stats.details.ip"]), `${lang}: the IP fact is kept, in the fold`);
    assert.ok(!/!/.test(d["stats.help"] + d["stats.details.ip"] + d["stats.details.keep"]), `${lang}: no alarm tone`);
    assert.ok(/Curiosa/.test(d["stats.details.ip"]), `${lang}: the recipient is named`);
    assert.ok(!/Comme pour toute|As with any/.test(d["stats.details.ip"]), `${lang}: no normalising opener`);
    assert.ok(/12/.test(d["stats.details.keep"]), `${lang}: the 12 weeks are written where they are true (the receiver expires a line)`);
    // "code" alone reads as "source code" ("my site will be erased"): the visible texts say "anonymous number"
    for (const [k, v] of Object.entries(d)) if (/^(stats\.|dash\.setup\.(act\.)?stats)/.test(k)) assert.ok(!/\bcode\b/i.test(v), `${lang} ${k}: never "code" alone`);
    assert.ok(/numéro anonyme|anonymous number/.test(d["stats.preview.code"]), `${lang}: the preview says "anonymous number"`);
    assert.ok(/effacement|erased/.test(d["stats.help"]) && !/efface ce|erases what/.test(d["stats.help"]), `${lang}: no promise stronger than the best-effort request`);
  }
});
