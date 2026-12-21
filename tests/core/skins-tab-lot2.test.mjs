// T-096 lot 2: the Skins tab. The pure model of the table (state chip, the one button, "Update all" plan), the server actions it calls (real services, real throw-away git
// repositories, no network) and who may do what (R35: the owner, the Administration, the Editorial role, a role with a single right).
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { createSkinsRepo, TEST_CORE } from "../helpers/skins.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { setCoreVersionForTests } = await import("@/core/modules/compat");
setCoreVersionForTests(TEST_CORE);
const S = await import("@/core/skins/service");
const R = await import("@/core/skins/registry");
const U = await import("@/core/skins/updateStatus");
const M = await import("@/app/admin/(panel)/appearance/skinsModel");
const actions = await import("@/app/admin/(panel)/appearance/actions");
const cat = createSkinsRepo();
const SKINS = path.join(db.dir, "skins");

beforeEach(async () => {
  await db.reset();
  fs.rmSync(SKINS, { recursive: true, force: true });
  await cat.clear();
  S.setServiceHooksForTests({});
  S.clearSkinCaches();
  delete process.env.SKINS_INDEX_URL;
  process.env.CURIOSA_ALLOW_LOCAL_MODULES = "1";
  process.env.CURIOSA_SKINS_REPO = cat.url;
  globalThis.curiosaTestSession = null;
});
after(() => { db.close(); cat.close(); });

const as = async (role, email = `${role}@example.org`) => {
  const u = (await db.prisma.user.findUnique({ where: { email } })) ?? (await db.prisma.user.create({ data: { email, name: role, role, passwordHash: "x", locale: "en" } }));
  globalThis.curiosaTestSession = { user: { id: u.id, sv: 0 } };
  return u;
};
async function install(id) { await cat.publish(id, { from: id }); assert.equal((await S.installFromCatalogue(id)).ok, true); }
const versionOf = async (id) => (await R.readRows()).find((r) => r.id === id)?.version;
const L = (over) => ({ id: "a", kind: "site", name: "A", version: "1.0.0", origin: "catalogue", active: false, usable: true, bothModes: true, pictures: 0, ...over });
const upd = (over) => ({ status: "update", target: "1.1.0", level: "minor", stale: false, checkedLabel: "19 Dec", ...over });

// ── the pure model

test("model: the state column says only the exception (R14): nothing for a skin up to date or added from a file", () => {
  assert.equal(M.stateOf(L({ update: { status: "up-to-date", stale: false, checkedLabel: "x" } })), null);
  assert.equal(M.stateOf(L({ update: { status: "file", stale: false, checkedLabel: "x" }, origin: "file" })), null);
  assert.equal(M.stateOf(L({})), null, "no report: nothing to say");
  assert.deepEqual(M.stateOf(L({ update: upd() })), { tone: "warn", key: "appearance.state.update", vars: { version: "1.1.0" } });
  assert.equal(M.stateOf(L({ update: upd({ target: "2.0.0", level: "major" }) })).key, "appearance.state.major");
  assert.deepEqual(M.stateOf(L({ update: { status: "needsCore", needsCore: "0.70.0", stale: false, checkedLabel: "x" } })), { tone: "warn", key: "appearance.state.needsCore", vars: { version: "0.70.0" } });
  assert.deepEqual(M.stateOf(L({ update: { status: "up-to-date", stale: true, checkedLabel: "18 Dec" } })), { tone: "neutral", key: "appearance.state.staleSince", vars: { date: "18 Dec" } });
  assert.equal(M.stateOf(L({ update: { status: "unchecked", stale: true, checkedLabel: "" } })).key, "appearance.state.unchecked");
  assert.equal(M.stateOf(L({ update: { status: "up-to-date", stale: true, checkedLabel: "18 Dec", checkedTitle: "Dec 18, 2026, 2:40 PM" } })).title, "Dec 18, 2026, 2:40 PM", "the short day in the chip, the full moment in the tooltip");
  assert.equal(M.stateOf(L({ update: upd({ stale: true }) })).key, "appearance.state.update", "a failed attempt keeps offering the last good answer");
  assert.equal(M.stateOf(L({ usable: false })).key, "appearance.state.broken");
  assert.equal(M.stateOf(L({ access: { state: "reenter" }, update: upd() })).key, "appearance.state.reenter", "the access to fix comes first");
});

test("model: ONE button per row (Update when a new version is on offer, else Use, nothing for the skin in use); no update button without the right to install", () => {
  const both = { install: true };
  assert.equal(M.primaryOf(L({ update: upd() }), both), "update");
  assert.equal(M.primaryOf(L({ update: upd({ level: "major", target: "2.0.0" }) }), both), "update", "a major update is validated from the same button");
  assert.equal(M.primaryOf(L({}), both), "use");
  assert.equal(M.primaryOf(L({ active: true }), both), null);
  assert.equal(M.primaryOf(L({ active: true, update: upd() }), both), "update", "the skin in use can be updated too");
  assert.equal(M.primaryOf(L({ update: upd() }), { install: false }), "use");
  assert.equal(M.primaryOf(L({ usable: false }), both), null);
  assert.equal(M.primaryOf(L({ update: { status: "needsCore", needsCore: "9", stale: false, checkedLabel: "" } }), both), "use", "an update that cannot be applied is not offered");
});

test("model: \"Update all\" never includes a major update; it needs the update to be on offer and applicable", () => {
  const lines = [L({ id: "a", update: upd() }), L({ id: "b", version: "2.0.0", update: upd({ target: "3.0.0", level: "major" }) }), L({ id: "c", update: { status: "needsCore", needsCore: "9", stale: false, checkedLabel: "" } }), L({ id: "d", update: { status: "up-to-date", stale: false, checkedLabel: "" } }), L({ id: "e", origin: "file", update: upd() }), L({ id: "f" }), L({ id: "g", update: upd({ level: undefined, target: "abc1234" }) })];
  const p = M.planUpdateAll(lines);
  assert.deepEqual(p.auto.map((i) => i.id), ["a", "g"]);
  assert.deepEqual(p.manual.map((i) => [i.id, i.from, i.to]), [["b", "2.0.0", "3.0.0"]]);
  assert.deepEqual(M.orderLines([L({ id: "x" }), L({ id: "y", active: true })]).map((l) => l.id), ["y", "x"], "the skin in use first, the others as they come");
});

// ── the server actions

test("the update step: the same function as the Update button, a minor update goes through and the saved report follows (no « not checked » next to a skin updated a second ago)", async () => {
  await as("owner");
  await install("plain-light");
  await U.runSkinsCheck({ fetchImpl: async () => { throw new Error("offline"); } });
  await cat.publish("plain-light", { version: "1.1.0" });
  const report = await actions.checkSkinsNowAction(null);
  assert.match(report.ok, /1 update found|1 mise à jour trouvée/);
  assert.equal((await U.peekSkinsReport()).skins[0].status, "update");
  const r = await actions.updateSkinStepAction("plain-light");
  assert.deepEqual([r.ok, r.from, r.version], [true, "1.0.0", "1.1.0"]);
  assert.equal(await versionOf("plain-light"), "1.1.0");
  const after = (await U.peekSkinsReport()).skins[0];
  assert.deepEqual([after.status, after.stale], ["up-to-date", false]);
});

test("the update step NEVER accepts a major update (Update all cannot force it); the skin stays as it was; the form of the row, with its tick box, can", async () => {
  await as("owner");
  await install("plain-light");
  await cat.publish("plain-light", { version: "2.0.0" });
  const r = await actions.updateSkinStepAction("plain-light");
  assert.equal(r.ok, false);
  assert.ok(r.error.length > 10);
  assert.equal(await versionOf("plain-light"), "1.0.0", "nothing changed");
  const f = (o) => { const x = new FormData(); for (const [k, v] of Object.entries(o)) x.set(k, v); return x; };
  assert.ok((await actions.updateSkinAction(null, f({ id: "plain-light" }))).error, "without the tick box: refused");
  assert.ok((await actions.updateSkinAction(null, f({ id: "plain-light", acceptMajor: "on" }))).ok);
  assert.equal(await versionOf("plain-light"), "2.0.0");
  const src = fs.readFileSync("src/app/admin/(panel)/appearance/actions.ts", "utf8");
  const step = src.slice(src.indexOf("export async function updateSkinStepAction"), src.indexOf("/** \"Check now\""));
  assert.ok(!/acceptMajor/.test(step.replace(/NEVER with `acceptMajor`/g, "").replace(/\/\*\*[\s\S]*?\*\//g, "")), "the step never passes acceptMajor");
});

test("one skin failing changes nothing for it and does not stop the next ones", async () => {
  await as("owner");
  await install("plain-light");
  await install("duo");
  await cat.publish("plain-light", { version: "1.1.0" });
  await cat.publish("duo", { version: "1.1.0" });
  const results = [];
  for (const id of ["plain-light", "duo"]) {
    if (id === "plain-light") await cat.down({ wipe: true });
    else await cat.up();
    S.clearSkinCaches();
    results.push(await actions.updateSkinStepAction(id));
  }
  assert.deepEqual(results.map((r) => r.ok), [false, true]);
  assert.equal(await versionOf("plain-light"), "1.0.0");
  assert.equal(await versionOf("duo"), "1.1.0");
});

test("check now: found / none / the catalogue does not answer", async () => {
  await as("owner");
  await install("plain-light");
  assert.match((await actions.checkSkinsNowAction(null)).ok, /All skins are up to date|Tous les skins sont à jour/);
  await cat.publish("plain-light", { version: "1.0.1" });
  assert.match((await actions.checkSkinsNowAction(null)).ok, /found|trouvée/);
  await cat.down({ wipe: true });
  S.clearSkinCaches();
  const down = await actions.checkSkinsNowAction(null);
  assert.ok(down.error && !down.ok, "a problem is said with a way out, not a success");
  assert.equal((await actions.checkSkinsNowAction(null)).error, down.error);
  assert.equal(await versionOf("plain-light"), "1.0.0", "checking never installs");
});

test("the catalogue of the window does not repeat the skins already installed", async () => {
  await as("owner");
  await cat.publish("plain-light"); await cat.publish("duo");
  await S.installFromCatalogue("duo");
  const r = await actions.loadCatalogueAction();
  assert.ok(r.ok);
  assert.deepEqual(r.items.map((i) => i.id), ["plain-light"]);
  assert.equal(r.saved, false, "read from the repository");
  await cat.down();
  S.clearSkinCaches();
  const copy = await actions.loadCatalogueAction();
  assert.deepEqual([copy.ok, copy.saved], [true, true], "the repository does not answer: the last copy received is used and said to be a copy");
  await cat.down({ wipe: true });
  S.clearSkinCaches();
  const down = await actions.loadCatalogueAction();
  assert.equal(down.ok, false);
  assert.ok(down.error.length > 10);
});

test("credits: the fonts and images of a skin, nothing for the basic skin", async () => {
  await as("owner");
  await install("duo");
  const c = await actions.skinCreditsAction("duo");
  assert.ok(c.ok && Array.isArray(c.credits));
  assert.deepEqual(await actions.skinCreditsAction("basic"), { ok: true, credits: [] });
  assert.equal((await actions.skinCreditsAction("nope")).ok, false);
});

// ── R35: who sees and does what

test("R35: only a person with the right to install can check, update, add or read the catalogue; each action keeps its own server check", async () => {
  await as("owner");
  await install("plain-light");
  await cat.publish("plain-light", { version: "1.1.0" });
  for (const role of ["admin", "editor"]) {
    await as(role);
    for (const call of [() => actions.updateSkinStepAction("plain-light"), () => actions.checkSkinsNowAction(null), () => actions.loadCatalogueAction()]) {
      await assert.rejects(call, `${role} is refused`);
    }
    assert.equal(await versionOf("plain-light"), "1.0.0", `${role}: nothing changed`);
  }
  await as("owner");
  assert.ok((await actions.updateSkinStepAction("plain-light")).ok, "the owner can");
});

test("R35: the page for each person: the owner has the bar, the add button and the states; the Administration only chooses; the Editorial role does not open it; a role with the single right to install is not enough to open the page", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const resolveAsync = async (node) => {
    const React = (await import("react")).default;
    if (Array.isArray(node)) return Promise.all(node.map(resolveAsync));
    if (!node || typeof node !== "object" || !node.type) return node;
    if (typeof node.type === "function" && node.type.constructor.name === "AsyncFunction") return resolveAsync(await node.type(node.props));
    const children = node.props?.children;
    if (children === undefined) return node;
    return React.cloneElement(node, undefined, ...(Array.isArray(children) ? await Promise.all(children.map(resolveAsync)) : [await resolveAsync(children)]));
  };
  await as("owner");
  await install("plain-light");
  await cat.publish("plain-light", { version: "1.1.0" });
  await actions.checkSkinsNowAction(null);
  const render = async () => { const { default: Page } = await import("@/app/admin/(panel)/appearance/page"); return renderToStaticMarkup(await resolveAsync(await Page({ searchParams: Promise.resolve({}) }))); };
  const owner = await render();
  for (const needle of ['data-testid="skins-bar"', 'data-testid="add-skin-open"', "Update 1.1.0", 'data-testid="update-all-open"', 'data-testid="check-now"']) assert.ok(owner.includes(needle), `owner sees ${needle}`);
  await as("admin");
  const admin = await render();
  for (const needle of ['data-testid="skins-bar"', 'data-testid="add-skin-open"', "Update 1.1.0", "Update all", "Check now", "Remove this skin"]) assert.ok(!admin.includes(needle), `the Administration does not see ${needle}`);
  assert.ok(admin.includes('data-testid="skin-row-plain-light"'));
  await as("editor");
  await assert.rejects(render, "the Editorial role does not open the page");
  // a custom role with a single right (an editorial one): the page asks for the administration level
  const owner2 = await as("owner");
  const R2 = await import("@/core/auth/roles");
  await R2.syncSystemAssignments();
  const single = await R2.createRole(owner2.id, { name: "Brouillons", description: "", rights: ["core:entries.edit"] });
  assert.equal(single.ok, true);
  const person = await as("editor", "seul@example.org");
  assert.equal((await R2.setUserRoles(owner2.id, person.id, [single.id])).ok, true);
  await assert.rejects(render, "a role with one editorial right does not open the page");
  // the technical coordinator holds the right to install (a reserved right, never delegated by a custom role): same page as the owner's
  const coordRole = await db.prisma.role.findUnique({ where: { key: "coordinator" } });
  const coord = await as("admin", "coord@example.org");
  assert.equal((await R2.setUserRoles(owner2.id, coord.id, [coordRole.id])).ok, true);
  const technical = await render();
  for (const needle of ['data-testid="skins-bar"', 'data-testid="add-skin-open"', "Update 1.1.0"]) assert.ok(technical.includes(needle), `the coordinator sees ${needle}`);
});
