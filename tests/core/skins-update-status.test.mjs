// T-096 lot 1: the saved report of skin updates (detection only). Real throw-away git repositories, a fake clock, no network.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { makeRepo } from "../helpers/repo.mjs";
import { copySkin, createSkinsRepo, TEST_CORE } from "../helpers/skins.mjs";
import { makeTempDir } from "../helpers/tmp.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { setCoreVersionForTests } = await import("@/core/modules/compat");
setCoreVersionForTests(TEST_CORE);
const S = await import("@/core/skins/service");
const R = await import("@/core/skins/registry");
const U = await import("@/core/skins/updateStatus");
const { runTick } = await import("@/core/updates/scheduler");
const cat = createSkinsRepo();
const SKINS = path.join(db.dir, "skins");

let clock = 1_800_000_000_000;
const now = () => clock;
const noFetch = async () => { throw new Error("no network in this test"); };
const check = (extra = {}) => U.runSkinsCheck({ now, fetchImpl: noFetch, ...extra });
const line = (report, id) => report.skins.find((l) => l.id === id);

beforeEach(async () => {
  await db.reset();
  fs.rmSync(SKINS, { recursive: true, force: true });
  await cat.clear();
  S.setServiceHooksForTests({});
  S.clearSkinCaches();
  delete process.env.SKINS_INDEX_URL;
  process.env.CURIOSA_ALLOW_LOCAL_MODULES = "1";
  clock += 60_000;
});
after(() => { db.close(); cat.close(); });

async function install(id = "plain-light") {
  await cat.publish(id);
  assert.equal((await S.installFromCatalogue(id)).ok, true);
}

test("no check yet: nothing saved, the count is zero", async () => {
  assert.equal(await U.peekSkinsReport(), null);
  assert.equal(U.skinUpdatesCount(null), 0);
  assert.equal(await U.skinUpdatesBadge(true), 0);
});

test("up to date, then a minor and a major update of a catalogue skin", async () => {
  await install();
  let r = await check();
  assert.deepEqual([line(r, "plain-light").status, line(r, "plain-light").stale, line(r, "plain-light").checkedAt], ["up-to-date", false, clock]);
  assert.equal(U.skinUpdatesCount(r), 0);
  await cat.publish("plain-light", { version: "1.1.0" });
  clock += 1000;
  r = await check();
  assert.deepEqual([line(r, "plain-light").status, line(r, "plain-light").target, line(r, "plain-light").level], ["update", "1.1.0", "minor"]);
  assert.equal(U.skinUpdatesCount(await U.peekSkinsReport()), 1);
  await cat.publish("plain-light", { version: "2.0.0" });
  r = await check();
  assert.deepEqual([line(r, "plain-light").status, line(r, "plain-light").target, line(r, "plain-light").level], ["update", "2.0.0", "major"]);
  // The saved copy is what the dashboard and the menu read.
  assert.deepEqual(await U.readSavedSkinsReport(), r);
});

test("an update that needs a newer core is reported as such and is not counted", async () => {
  await install();
  await cat.publish("plain-light", { version: "1.1.0", entry: { requires: { core: "9.0.0" } } });
  const r = await check();
  const l = line(r, "plain-light");
  assert.deepEqual([l.status, l.target, l.needsCore], ["needsCore", "1.1.0", "9.0.0"]);
  assert.equal(U.skinUpdatesCount(r), 0);
});

test("unreachable catalogue keeps the last good state and only marks it stale; nothing is installed", async () => {
  await install();
  await cat.publish("plain-light", { version: "1.0.1" });
  await check();
  const goodAt = clock;
  await cat.down({ wipe: true });
  clock += 6 * 3600_000;
  const r = await check();
  const l = line(r, "plain-light");
  assert.deepEqual([l.status, l.target, l.stale, l.checkedAt], ["update", "1.0.1", true, goodAt], "kept, with the date of the last good check");
  assert.equal(U.skinUpdatesCount(r), 1, "the update is still offered");
  assert.equal((await R.readRows())[0].version, "1.0.0", "detection only: still the old version");
  await cat.up();
  clock += 1000;
  assert.equal(line(await check(), "plain-light").stale, false, "back to normal once the catalogue answers");
});

test("a skin never checked while the catalogue is down is unchecked", async () => {
  await install();
  await cat.down({ wipe: true });
  const r = await check();
  assert.deepEqual([line(r, "plain-light").status, line(r, "plain-light").checkedAt, line(r, "plain-light").stale], ["unchecked", null, true]);
});

test("a skin updated since the check is no longer offered the version it already has", async () => {
  await install();
  await cat.publish("plain-light", { version: "1.0.1" });
  await check();
  assert.equal(U.skinUpdatesCount(await U.peekSkinsReport()), 1);
  assert.equal((await S.update("plain-light")).ok, true);
  const p = await U.peekSkinsReport();
  assert.equal(U.skinUpdatesCount(p), 0);
  assert.equal(line(p, "plain-light").status, "unchecked");
  await S.remove("plain-light");
  assert.deepEqual((await U.peekSkinsReport()).skins, [], "a removed skin leaves the report");
});

test("a personal skin goes through checkUpdate (git tags), a skin from a file is 'file'", async () => {
  const dir = makeTempDir("curiosa-perso-");
  copySkin("plain-light", dir, { id: "perso", version: "1.0.0" });
  const repo = makeRepo({ "skin.json": fs.readFileSync(path.join(dir, "skin.json"), "utf8"), "tokens.json": fs.readFileSync(path.join(dir, "tokens.json"), "utf8"), "skin.css": fs.readFileSync(path.join(dir, "skin.css"), "utf8") });
  fs.mkdirSync(path.join(repo.dir, "previews"));
  fs.copyFileSync(path.join(dir, "previews/home.webp"), path.join(repo.dir, "previews/home.webp"));
  repo.g("add", "-A"); repo.g("commit", "-qm", "preview"); repo.g("tag", "v1.0.0");
  assert.equal((await S.install(`${repo.url}#v1.0.0`, { confirmPersonal: true })).ok, true);
  // A skin added from a file: a registry row with its provenance and no address.
  const rows = await R.readRows();
  await R.writeRows([...rows, { ...rows[0], id: "fichier", repo: "", ref: null, upload: { sha256: "a".repeat(64), bytes: 10 } }]);
  let r = await check();
  assert.equal(line(r, "perso").status, "up-to-date");
  assert.equal(line(r, "fichier").status, "file");
  const m = JSON.parse(fs.readFileSync(path.join(dir, "skin.json"), "utf8")); m.version = "1.2.0";
  fs.writeFileSync(path.join(repo.dir, "skin.json"), JSON.stringify(m)); repo.g("add", "-A"); repo.g("commit", "-qm", "1.2.0"); repo.g("tag", "v1.2.0");
  r = await check();
  assert.deepEqual([line(r, "perso").status, line(r, "perso").target, line(r, "perso").level], ["update", "v1.2.0", "minor"]);
  assert.equal(U.skinUpdatesCount(r), 1, "the skin from a file is never counted");
  repo.close?.();
});

test("a failing git check keeps the last good state; a skin whose access must be entered again is not asked", async () => {
  await install();
  const rows = await R.readRows();
  const personalRow = { ...rows[0], id: "perso", source: "personal", repo: "https://github.com/test/ailleurs", subdir: null, ref: "v1.0.0" };
  await R.writeRows([...rows, personalRow]);
  const calls = [];
  const checkOne = async (id) => { calls.push(id); return { available: true, target: "v1.1.0", level: "minor" }; };
  let r = await check({ checkOne, accessOf: async () => ({ state: "configured" }) });
  assert.deepEqual(calls, ["perso"], "catalogue skins are not asked one by one");
  assert.equal(line(r, "perso").status, "update");
  clock += 1000;
  r = await check({ checkOne: async () => ({ available: false, failed: true }), accessOf: async () => ({ state: "configured" }) });
  assert.deepEqual([line(r, "perso").status, line(r, "perso").target, line(r, "perso").stale], ["update", "v1.1.0", true]);
  calls.length = 0;
  r = await check({ checkOne, accessOf: async () => ({ state: "reenter" }) });
  assert.deepEqual(calls, [], "no request with a code that cannot be read");
  assert.equal(line(r, "perso").stale, true);
  r = await check({ checkOne: async () => ({ available: false, failed: true, access: true }), accessOf: async () => ({ state: "configured" }) });
  assert.equal(line(r, "perso").stale, true, "a refused access is a failed check");
  r = await check({ checkOne: async () => { throw new Error("boom"); }, accessOf: async () => ({ state: "configured" }) });
  assert.equal(line(r, "perso").status, "update", "even an exception keeps the last good state");
});

test("at most 12 personal skins are asked per run, the least recently checked first", async () => {
  await install();
  const rows = await R.readRows();
  const extra = Array.from({ length: 15 }, (_, i) => ({ ...rows[0], id: `perso-${String(i).padStart(2, "0")}`, source: "personal", repo: "https://github.com/test/ailleurs", subdir: null, ref: "v1.0.0" }));
  await R.writeRows([...rows, ...extra]);
  const calls = [];
  const checkOne = async (id) => { calls.push(id); return { available: false }; };
  const opts = { checkOne, accessOf: async () => ({ state: "none" }) };
  let r = await check(opts);
  assert.equal(calls.length, U.MAX_REPO_CHECKS);
  assert.equal(U.MAX_REPO_CHECKS, 12);
  assert.equal(r.skins.filter((l) => l.status === "unchecked").length, 3);
  calls.length = 0;
  clock += 1000;
  r = await check(opts);
  assert.equal(calls.length, 12);
  assert.deepEqual(calls.slice(0, 3).sort(), r.skins.filter((l) => l.status === "up-to-date" && l.checkedAt === clock).map((l) => l.id).filter((id) => calls.slice(0, 3).includes(id)).sort(), "the ones left out last time come first");
  assert.equal(r.skins.filter((l) => l.status === "unchecked").length, 0, "every skin was reached after two runs");
});

test("an overlay skin is checked like a site skin", async () => {
  await install();
  const [row] = await R.readRows();
  await R.writeRows([{ ...row, kind: "overlay" }]);
  // The same skin listed in the overlay catalogue file instead of the site one.
  const idx = JSON.parse(fs.readFileSync(path.join(cat.dir, "catalogue/index.json"), "utf8"));
  const entry = idx.skins[0];
  fs.writeFileSync(path.join(cat.dir, "catalogue/index.json"), JSON.stringify({ version: 1, skins: [] }));
  fs.writeFileSync(path.join(cat.dir, "catalogue/overlay-skins.json"), JSON.stringify({ version: 1, skins: [{ ...entry, version: "1.3.0" }] }));
  cat.repo.g("add", "-A"); cat.repo.g("commit", "-q", "--no-verify", "-m", "overlay index");
  await (await import("@/core/skins/catalogue")).clearSkinCatalogueCache();
  const r = await check();
  const l = line(r, "plain-light");
  assert.deepEqual([l.kind, l.status, l.target, l.level], ["overlay", "update", "1.3.0", "minor"]);
  assert.equal(U.skinUpdatesCount(r), 1, "overlay skins count too");
});

test("the menu badge needs the right to install (R35); without it, no number and no read", async () => {
  await install();
  await cat.publish("plain-light", { version: "1.0.1" });
  await check();
  assert.equal(await U.skinUpdatesBadge(true), 1);
  assert.equal(await U.skinUpdatesBadge(false), 0);
  const layout = fs.readFileSync("src/app/admin/(panel)/layout.tsx", "utf8");
  assert.match(layout, /skinUpdatesBadge\(can\(user, "core:modules\.install"\)\)/);
  assert.match(layout, /appearance: \{ count: skinsBehind/);
  // The layout passes `can(user, "core:modules.install")`: the owner has it, an administrator, an editor and a custom role with one other right do not.
  const { can } = await import("@/core/auth/access");
  const who = { owner: { level: "owner" }, admin: { level: "admin", rights: new Set() }, editor: { level: "editor", rights: new Set() }, custom: { level: "none", rights: new Set(["core:entries.edit"]) }, installer: { level: "none", rights: new Set(["core:modules.install"]) } };
  const seen = Object.fromEntries(await Promise.all(Object.entries(who).map(async ([k, u]) => [k, await U.skinUpdatesBadge(can(u, "core:modules.install"))])));
  assert.deepEqual(seen, { owner: 1, admin: 0, editor: 0, custom: 0, installer: 1 });
});

test("the dashboard reads the saved report, never the network", () => {
  const todo = fs.readFileSync("src/core/dashboard/todo.ts", "utf8");
  assert.ok(!/listCatalogue/.test(todo), "no catalogue read at render time");
  assert.match(todo, /skinUpdatesNow/, "the same rows as the table (it reads the saved report through peekSkinsReport)");
  const page = ["page", "touches/page", "options/page"].map((f) => fs.readFileSync(`src/app/admin/(panel)/appearance/${f}.tsx`, "utf8")).join("\n");
  assert.ok(!/sweepStagedFiles/.test(page), "no write during the render of the page");
});

test("the existing timer runs the skin check and the sweep, and a failing step never stops the next", async () => {
  const seen = [];
  const errors = [];
  const orig = console.error;
  console.error = (...a) => errors.push(a.join(" "));
  try {
    await runTick({ core: async () => { seen.push("core"); throw new Error("down"); }, skins: async () => { seen.push("skins"); }, sweep: async () => { seen.push("sweep"); } });
  } finally { console.error = orig; }
  assert.deepEqual(seen, ["core", "skins", "sweep"]);
  assert.equal(errors.length, 1);
  const src = fs.readFileSync("src/core/updates/scheduler.ts", "utf8");
  assert.equal((src.match(/setInterval/g) ?? []).length, 1, "one timer only");
  assert.match(src, /runSkinsCheck/);
  assert.match(src, /sweepStagedFiles/);
});
