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
    for (const sentence of d["stats.help"].split(/(?<=[.;])\s+/)) assert.ok(words(sentence) <= 20, `${lang}: "${sentence}" is 20 words at most (R13)`);
    assert.ok(!/\bIP\b|journal d|access log/i.test(d["stats.help"]), `${lang}: the bubble does not carry the IP sentence`);
    assert.ok(/\bIP\b/.test(d["stats.details.ip"]) && /journal|log/i.test(d["stats.details.ip"]), `${lang}: the IP fact is kept, in the fold`);
    assert.ok(!/!/.test(d["stats.help"] + d["stats.details.ip"]), `${lang}: no alarm tone`);
    assert.ok(/Curiosa/.test(d["stats.card.title"]), `${lang}: the recipient is named in the card title`);
    assert.ok(!/Comme pour toute|As with any/.test(d["stats.details.ip"]), `${lang}: no normalising opener`);
    assert.ok(/12/.test(d["stats.help"]) && !("stats.details.keep" in d), `${lang}: the 12 weeks are in the bubble only (the receiver expires a line), not repeated in Details`);
    // "code" alone reads as "source code" ("my site will be erased"): the visible texts say "random number specific to this site"
    for (const [k, v] of Object.entries(d)) if (/^(stats\.|dash\.setup\.(act\.)?stats)/.test(k)) assert.ok(!/\bcode\b/i.test(v), `${lang} ${k}: never "code" alone`);
    assert.ok(/numéro tiré au hasard, propre à ce site|random number, specific to this site/.test(d["stats.preview.code"]) && !/anonym/i.test(JSON.stringify(Object.entries(d).filter(([k]) => k.startsWith("stats.")))), `${lang}: "random number specific to this site", never "anonymous" (a number that never changes, plus a visible IP, is a pseudonym)`);
    assert.ok(/effacement|erased/.test(d["stats.help"]) && !/efface ce|erases what/.test(d["stats.help"]), `${lang}: no promise stronger than the best-effort request`);
  }
});

// REGRESSION (found at the 0.53.0 release prep): the usage statistics first used the key `stats.enabled`, which already holds the site's VISIT statistics
// (audience measure, on by default; saved by the Privacy tab). A saved Privacy tab would have turned the weekly send on without any consent.
test("the visit statistics and the usage statistics never share a key: the Privacy tab cannot turn the weekly send on, and the send cannot turn the visit counting off", async () => {
  const { setSetting, getSetting: get } = await import("@/core/settings");
  const X = await import("@/core/usageStatsSender");
  const K = await import("@/core/usageStatsKeys");
  for (const k of Object.values(K)) assert.match(k, /^usageStats\./, `${k}: its own prefix, never "stats."`);
  // 1) the Privacy tab saves the visit-statistics switch on: nothing about usage statistics changes, nothing is sent
  await setSetting("stats.enabled", true);
  assert.deepEqual(await S.getStatsState(), { enabled: false, decided: false });
  const calls = [];
  const f = async (url, init) => { calls.push(init.method); return { ok: true }; };
  const keep = process.env.CURIOSA_STATS_URL; process.env.CURIOSA_STATS_URL = "https://receiver.example.test/m/pulse/ping";
  try { assert.equal(await X.sendStatsIfDue({ fetchImpl: f, now: Date.now() + 1e10 }), "off"); } finally { process.env.CURIOSA_STATS_URL = keep; }
  assert.deepEqual(calls, [], "nothing leaves while the person has not said yes");
  // 2) saying yes then no to the usage statistics leaves the visit-statistics switch exactly as it was
  await S.enableStats("o@example.org");
  assert.equal(await get("stats.enabled"), true, "yes: the visit switch is untouched");
  await S.disableStats("o@example.org");
  assert.equal(await get("stats.enabled"), true, "no: the visit switch is untouched (visits are still counted)");
  await setSetting("stats.enabled", false);
  await S.enableStats("o@example.org");
  assert.equal(await get("stats.enabled"), false, "visit counting off stays off");
});

test("an existing site (visit counting already saved on, with its daily salt): the usage statistics start off, undecided, with no number, and the question is still asked", async () => {
  const { setSetting } = await import("@/core/settings");
  const { getSetting: get } = await import("@/core/settings");
  // what a real site that saved its Privacy tab holds
  await setSetting("stats.enabled", true);
  await setSetting("stats.salt", { day: "2026-11-30", salt: "x" });
  assert.deepEqual(await S.getStatsState(), { enabled: false, decided: false });
  assert.equal(await get(S.STATS_ID_KEY), undefined, "no number was made");
  const owner = await db.prisma.user.create({ data: { email: "o@example.org", name: "Olive", role: "owner", passwordHash: "x" } });
  assert.equal(await S.statsQuestionVisible({ id: owner.id, email: owner.email, name: owner.name, level: "owner", roles: [], rights: new Set() }), true, "the question card is still to answer");
  // the message the preview would show is built without saving anything
  const p = await S.buildPayload();
  assert.match(p.id, S.STATS_ID_RE);
  assert.equal(await get(S.STATS_ID_KEY), undefined, "showing the preview saves nothing");
});

test("no other file of the core writes or reads one of the usage statistics keys as its own literal (a second owner of a key is how the first collision happened)", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const K = await import("@/core/usageStatsKeys");
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.(tsx?|mjs)$/.test(e.name)) files.push(f); } };
  walk("src");
  for (const [name, key] of Object.entries(K)) {
    const owners = files.filter((f) => new RegExp(`["'\`]${key.replace(".", "\\.")}["'\`]`).test(fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")));
    assert.deepEqual(owners, [path.join("src", "core", "usageStatsKeys.ts")], `${name}: written as a literal in one file only`);
  }
  // and none of them is a key that the rest of the core also uses: the whole list of literal keys passed to getSetting / setSetting / deleteSetting
  const used = new Set();
  for (const f of files) for (const m of fs.readFileSync(f, "utf8").matchAll(/(?:getSetting|setSetting|deleteSetting|getSettingByLocale)(?:<[^>]*>)?\(\s*["'`]([A-Za-z0-9_.:-]+)["'`]/g)) used.add(m[1]);
  for (const key of Object.values(K)) assert.ok(!used.has(key), `${key}: no direct call elsewhere with the same literal`);
  assert.ok(used.has("stats.enabled") && !Object.values(K).includes("stats.enabled"), "the visit statistics key is still its own");
});
