// Modules in beta (core 0.59.0, docs/adr/0012-modules-in-beta.md): listed in catalogue/beta-index.json of the official catalogue, hidden by default, installed ONLY with
// `confirmBeta: true` (the owner's action on the module page). One test per install path proves the refusal without that confirmation. Invented names, no network.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { createCatalogue, CATALOGUE_HTTPS } from "../helpers/catalogue.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const cat = createCatalogue();
const I = await import("@/core/modules/installer");
const R = await import("@/core/modules/registry");
const Rec = await import("@/core/modules/recognized");
const C = await import("@/core/modules/catalogue");
const B = await import("@/core/modules/betaChannel");
const Plan = await import("@/core/modules/dependencyPlan");
const S = await import("@/core/modules/suggestInstall");
const St = await import("@/core/modules/starter");
const Cat = await import("@/core/maintenance/catalog");
const Ins = await import("@/core/maintenance/install");
const Insp = await import("@/core/maintenance/inspect");
const M = await import("@/core/maintenance/actions");
const D = await import("@/core/maintenance/deps");
const Rs = await import("@/core/backup/restore");
const V = await import("@/core/modules/ficheView");
const { createInstance } = await import("@/core/instanceService");
const { DATA_DIR } = await import("@/core/config");

const SVC = "demo.payment";
const OWNER = { id: "u1", email: "owner@example.test", role: "owner", level: "owner", roles: [], rights: new Set() };
/** A module in beta (catalogue/beta-index.json), with its own folder and tag in the fake catalogue repository. */
const beta = (id, manifest = {}) => cat.add(id, { manifest, beta: true, entry: manifest.offers ? { offers: manifest.offers } : {} });
const stable = (id, manifest = {}) => cat.add(id, { manifest, entry: { ...(manifest.offers ? { offers: manifest.offers } : {}), ...(manifest.requires ? { requires: manifest.requires } : {}) } });
const installed = async (id) => !!(await db.prisma.module.findUnique({ where: { id } }));

beforeEach(async () => { await db.reset(); await cat.clear(); delete process.env.MODULES_INDEX_URL; Rec.clearRecognizedCache(); });
after(() => { cat.close(); return db.close(); });

/* ───────────── Reading ───────────── */

test("reading: no beta file is an empty list without error; the screen data is then exactly the stable catalogue", async () => {
  await stable("lune-douce");
  const all = await C.getCatalogue({ withBeta: true });
  assert.deepEqual(all.map((e) => [e.id, e.channel]), [["lune-douce", "stable"]]);
  assert.deepEqual((await Rec.getRecognizedDetailed()).beta, []);
  assert.deepEqual(await C.getCatalogue(), all, "with or without betas asked: the same list when there is none");
});

test("reading: a beta is marked by the core, hidden from getCatalogue by default, found by findCatalogueEntry; a stable id wins; a damaged file is an empty list", async () => {
  await stable("lune-douce");
  await beta("etoile-nord");
  assert.deepEqual((await C.getCatalogue()).map((e) => e.id), ["lune-douce"], "hidden unless asked");
  assert.deepEqual((await C.getCatalogue({ withBeta: true })).map((e) => [e.id, e.channel]), [["lune-douce", "stable"], ["etoile-nord", "beta"]]);
  const found = await C.findCatalogueEntry("etoile-nord");
  assert.equal(found.channel, "beta");
  assert.equal(found.suggested, false, "a beta is never suggested");
  // The file cannot claim to be stable, and cannot shadow a stable id.
  const entry = { id: "lune-douce", name: "x", description: "d", repo: CATALOGUE_HTTPS, subdir: "modules/lune-douce", ref: "lune-douce-v1.0.0", channel: "stable" };
  assert.deepEqual(Rec.sanitizeBetaEntries({ version: 1, modules: [entry, { ...entry, id: "autre-mod" }] }, [{ id: "lune-douce" }]).map((e) => [e.id, e.channel]), [["autre-mod", "beta"]]);
  await cat.betaFile("{ not json", { raw: true });
  assert.deepEqual((await C.getCatalogue({ withBeta: true })).map((e) => e.id), ["lune-douce"]);
});

test("reading: the copy kept on disk keeps the betas apart (an older core reading `modules` never sees them), and serves them again offline", async () => {
  await stable("lune-douce");
  await beta("etoile-nord");
  await C.getCatalogue();
  const kept = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "cache", "recognized-index.json"), "utf8"));
  assert.deepEqual(kept.modules.map((m) => m.id), ["lune-douce"]);
  assert.deepEqual(kept.beta.map((m) => m.id), ["etoile-nord"]);
  assert.deepEqual(Rec.readRecognizedCacheOffline().map((e) => e.id), ["lune-douce"], "the offline sweep reads stable entries only");
  await cat.down();
  assert.equal((await C.findCatalogueEntry("etoile-nord"))?.channel, "beta", "still a beta from the kept copy");
  await cat.up();
});

/* ───────────── One test per install path ───────────── */

test("path 1, installFromCatalogue: refused without confirmBeta, installed and marked with it", async () => {
  await beta("etoile-nord");
  assert.deepEqual(await I.installFromCatalogue("etoile-nord"), { ok: false, error: "modules.error.betaConfirm" });
  assert.deepEqual(await I.installFromCatalogue("etoile-nord", { confirmExtra: true }), { ok: false, error: "modules.error.betaConfirm" }, "confirmExtra is not confirmBeta");
  assert.equal(await installed("etoile-nord"), false);
  assert.equal((await I.installFromCatalogue("etoile-nord", { confirmBeta: true })).ok, true);
  assert.deepEqual(Object.keys(await B.betaMarks()), ["etoile-nord"]);
});

test("path 2, dependency cascade: a stable module that needs a service only a beta offers never pulls the beta", async () => {
  await beta("pay-beta", { offers: [{ service: SVC }] });
  await stable("boutique", { requires: [{ service: SVC }] });
  const all = await C.getCatalogue({ withBeta: true });
  const plan = await Plan.planDependencies("boutique", [{ service: SVC, min: 1 }], { catalogue: all });
  assert.deepEqual(plan.steps, []);
  assert.equal(plan.problems[0].reason, "none", "even when the list passed holds the beta");
  const r = await I.installFromCatalogue("boutique");
  assert.equal(r.ok, false);
  assert.equal(r.error, "modules.error.requires");
  assert.equal(await installed("pay-beta"), false);
});

test("path 3, seed target: installSeedTarget never installs a beta", async () => {
  await beta("etoile-nord");
  const r = await I.installSeedTarget("etoile-nord", "lune-douce");
  assert.deepEqual([r.ok, r.error], [false, "modules.error.betaConfirm"]);
  assert.equal(await installed("etoile-nord"), false);
});

test("path 4, starter set: a beta is never offered nor provisioned, even when the catalogue suggests it", async () => {
  await stable("lune-douce");
  await beta("etoile-nord");
  await cat.suggest(["lune-douce", "etoile-nord"]);
  assert.deepEqual((await St.setupModules()).modules.map((m) => m.id), ["lune-douce"]);
  assert.equal(await St.provisionModule("etoile-nord"), false);
  assert.equal(await installed("etoile-nord"), false);
});

test("path 5, install suggestion: a beta is never a candidate and installSuggested refuses it", async () => {
  await stable("cons", { requires: [{ service: SVC, optional: true }] });
  assert.equal((await I.installFromCatalogue("cons")).ok, true);
  const inst = await createInstance(db.prisma, { manifest: (await R.getModule("cons")).manifest, names: { fr: "c" } });
  await beta("pay-beta", { offers: [{ service: SVC }] });
  const all = await C.getCatalogue({ withBeta: true });
  assert.deepEqual(S.rankSuggestions(all, SVC, 1, new Set()), []);
  assert.equal((await S.suggestionView(inst.id, SVC, 1, { catalogue: async () => all })).state, "none");
  const r = await S.installSuggested(OWNER, { instanceId: inst.id, service: SVC, moduleId: "pay-beta" });
  assert.equal(r.ok, false);
  assert.equal(await installed("pay-beta"), false);
});

test("path 6, assistant (MCP): a beta is not installable, the request is refused, and the install function it uses refuses it too", async () => {
  await beta("etoile-nord");
  await assert.rejects(Ins.prepareInstall({ module: "etoile-nord" }), /Unknown module "etoile-nord"/);
  const entry = await C.findCatalogueEntry("etoile-nord");
  assert.match(Cat.installability(entry).reason, /beta/);
  assert.deepEqual(await D.deps.installFromCatalogue("etoile-nord"), { ok: false, error: "modules.error.betaConfirm" });
  assert.equal(await installed("etoile-nord"), false);
});

test("path 7, backup restore: a beta is planned as 'custom' (asks first), and the catalogue installer of a restore refuses it", async () => {
  const item = await beta("etoile-nord");
  const claim = { id: "etoile-nord", source: "git", origin: "catalogue", name: "etoile-nord", version: "1.0.0", enabled: true, repoUrl: CATALOGUE_HTTPS, ref: item.ref, subdir: item.subdir, commit: null };
  const plan = (await Rs.planModules([claim]))[0];
  assert.deepEqual([plan.status, plan.needsConfirmation], ["custom", true]);
  const backup = { manifest: { createdAt: "2026-01-01T00:00:00Z", frameworkVersion: "1.0.0", site: { name: "S" }, counts: {}, modules: [claim], files: [], format: "curiosa-backup", formatVersion: 1 },
    data: { users: [{ id: "u1", email: "o@x.org", name: "O", role: "owner", passwordHash: "h", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", advanced: false, locale: null }], settings: [], modules: [claim], instances: [], instanceTranslations: [], entries: [], entryTranslations: [], redirects: [], records: [] }, uploads: [] };
  const calls = [];
  const installers = { fromCatalogue: async (id) => { calls.push(["catalogue", id]); return { ok: true, id }; }, fromRepo: async (url) => { calls.push(["repo", url]); return { ok: true, id: "etoile-nord" }; } };
  await Rs.applyRestore(backup, { confirmCustom: [], actor: "o", installers });
  assert.deepEqual(calls, [], "not ticked: nothing is installed");
  // What the real catalogue installer of a restore passes (see realInstallers in restore.ts):
  assert.deepEqual(await I.installFromCatalogue("etoile-nord", { dependencies: false, restoreKept: false, confirmExtra: true }), { ok: false, error: "modules.error.betaConfirm" });
});

test("path 8, install from an address: unchanged (the owner's explicit path, with its own warning)", async () => {
  const item = await beta("etoile-nord");
  const r = await I.installModule(`${CATALOGUE_HTTPS}#${item.ref}:${item.subdir}`);
  assert.equal(r.ok, true);
  const index = await B.betaIndex();
  assert.equal(index.stateOf("etoile-nord"), "beta", "still counts as beta: the catalogue says so");
});

test("path 9, the screen: the install bar asks for the box for a beta (its own button), never the plain button", () => {
  const ok = { canInstall: true, hasModule: true, failed: false, installed: false, problems: 0 };
  assert.deepEqual(V.installBarState({ ...ok, entry: { compatible: true, origin: "official", channel: "beta" } }), { kind: "ready", confirm: false, beta: true });
  assert.deepEqual(V.installBarState({ ...ok, entry: { compatible: true, origin: "official", channel: "stable" } }), { kind: "ready", confirm: false }, "a stable module: exactly as before");
});

/* ───────────── Updates ───────────── */

test("updates: 'Update all' and the assistant leave a beta alone; leaving the beta is told ('graduated'), then the mark goes with a manual update", async () => {
  await stable("lune-douce");
  await beta("etoile-nord");
  assert.equal((await I.installFromCatalogue("lune-douce")).ok, true);
  assert.equal((await I.installFromCatalogue("etoile-nord", { confirmBeta: true })).ok, true);
  assert.deepEqual(await B.withoutBeta(["etoile-nord", "lune-douce"]), ["lune-douce"]);
  assert.match(Insp.moduleUpdateRefusal({ id: "etoile-nord", ref: "v1.0.0", source: "git", target: "v1.1.0", beta: true }), /beta/);
  D.setMaintenanceDeps({ checkModule: async () => ({ check: { available: true, target: "v1.1.0", level: "minor" }, failed: false }) });
  try { await assert.rejects(M.prepare("module_update", { module: "etoile-nord" }), /beta/); } finally { D.resetMaintenanceDeps(); }
  const reinstall = await M.runLevel2("module_reinstall", { module: "etoile-nord" }, { name: "assistant" });
  assert.equal(reinstall.ok, false);
  assert.match(reinstall.message, /beta/);

  // The catalogue publishes it as stable, with a new version: announced, still out of "Update all", until a person updates it.
  await stable("etoile-nord", { version: "1.1.0" });
  assert.equal((await C.findCatalogueEntry("etoile-nord")).channel, "stable");
  assert.equal((await B.betaIndex()).stateOf("etoile-nord"), "graduated");
  assert.deepEqual(await B.withoutBeta(["etoile-nord"]), []);
  assert.equal((await I.updateModule("etoile-nord")).ok, true);
  assert.equal((await B.betaIndex()).stateOf("etoile-nord"), null, "an ordinary module again");
  assert.deepEqual(await B.betaMarks(), {});
});

test("updates: a stable module that goes back to beta is left out of 'Update all'; uninstalling removes its mark", async () => {
  await stable("lune-douce");
  assert.equal((await I.installFromCatalogue("lune-douce")).ok, true);
  await beta("lune-douce", { version: "1.1.0" });
  assert.deepEqual(await B.withoutBeta(["lune-douce"]), []);
  await beta("etoile-nord");
  await I.installFromCatalogue("etoile-nord", { confirmBeta: true });
  await I.uninstallModule("etoile-nord", { keepData: false });
  assert.deepEqual(await B.betaMarks(), {});
});

test("fail closed: catalogue unreachable (no copy kept): an unmarked beta installed from its address is never updated by 'Update all' nor by an assistant", async () => {
  const item = await beta("etoile-nord");
  assert.equal((await I.installModule(`${CATALOGUE_HTTPS}#${item.ref}:${item.subdir}`)).ok, true);
  assert.deepEqual(await B.betaMarks(), {}, "no mark: only the catalogue says beta");
  // The catalogue configured is the official address, and it does not answer (no network, no kept copy).
  const gitconfig = fs.readFileSync(process.env.GIT_CONFIG_GLOBAL, "utf8");
  const realFetch = globalThis.fetch;
  fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, gitconfig.replace(cat.url, "/nonexistent/curiosa-extras"));
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  process.env.CURIOSA_CATALOGUE_REPO = CATALOGUE_HTTPS;
  fs.rmSync(path.join(DATA_DIR, "cache", "recognized-index.json"), { force: true });
  Rec.clearRecognizedCache();
  try {
    assert.equal(await C.catalogueUnreachable(), true);
    assert.equal((await B.betaIndex()).stateOf("etoile-nord"), "beta", "channel unknown: a module of the official repository counts as beta");
    assert.deepEqual(await B.withoutBeta(["etoile-nord", "autre-mod"]), ["autre-mod"], "a module of another repository is never an official beta");
    D.setMaintenanceDeps({ checkModule: async () => ({ check: { available: true, target: "v1.1.0", level: "minor" }, failed: false }) });
    try { await assert.rejects(M.prepare("module_update", { module: "etoile-nord" }), /beta/); } finally { D.resetMaintenanceDeps(); }
  } finally { globalThis.fetch = realFetch; fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, gitconfig); await cat.up(); }
});

test("fail closed: when the marks cannot be read, every module counts as beta for 'Update all'", async () => {
  const S2 = await import("@/core/settings");
  const real = db.prisma.setting.findMany;
  S2.resetSettingsCache();
  db.prisma.setting.findMany = async () => { throw new Error("database busy"); };
  try {
    assert.equal(await B.betaIndex(), null);
    assert.deepEqual(await B.withoutBeta(["lune-douce"]), []);
  } finally { db.prisma.setting.findMany = real; S2.resetSettingsCache(); }
});
