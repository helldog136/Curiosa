// T-096 lot 5: ONE place for every skin. The table lists the site skins AND the overlay skins (one source of rows for the bar, the badge, the answer of "Check now"
// and the table), "Update all" covers both kinds, the catalogue rows open in place, the overlay page only chooses and links here. Real services, throw-away git repositories.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { createSkinsRepo, TEST_CORE } from "../helpers/skins.mjs";

process.env.AUTH_SECRET = "test-auth-secret-lot5";
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { setCoreVersionForTests } = await import("@/core/modules/compat");
setCoreVersionForTests(TEST_CORE);
const S = await import("@/core/skins/service");
const R = await import("@/core/skins/registry");
const U = await import("@/core/skins/updateStatus");
const M = await import("@/app/admin/(panel)/appearance/skinsModel");
const actions = await import("@/app/admin/(panel)/appearance/actions");
const Store = await import("@/core/overlays/store");
const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const { appearanceLabels } = await import("@/app/admin/(panel)/appearance/labels");
const { AppearanceLabelsProvider } = await import("@/app/admin/(panel)/appearance/AppearanceLabels");
const { HelpTipProvider } = await import("@/components/admin/HelpTip");
const { CatalogueRow } = await import("@/app/admin/(panel)/appearance/CataloguePanel");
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

const as = async (role, email = `${role}@example.org`, locale = "en") => {
  const u = (await db.prisma.user.findUnique({ where: { email } })) ?? (await db.prisma.user.create({ data: { email, name: role, role, passwordHash: "x", locale } }));
  globalThis.curiosaTestSession = { user: { id: u.id, sv: 0 } };
  return u;
};
const versionOf = async (id) => (await R.readRows()).find((r) => r.id === id)?.version;
const f = (o) => { const x = new FormData(); for (const [k, v] of Object.entries(o)) x.set(k, v); return x; };
/** A site skin "plain-light" and a skin "duo" that the register says is an overlay skin, both installed from the catalogue. */
async function twoKinds() {
  for (const id of ["plain-light", "duo"]) { await cat.publish(id, { from: id }); assert.equal((await S.installFromCatalogue(id)).ok, true); }
  await R.writeRows((await R.readRows()).map((r) => (r.id === "duo" ? { ...r, kind: "overlay" } : r)));
}
const L = (over) => ({ id: "a", kind: "site", name: "A", version: "1.0.0", origin: "catalogue", active: false, usable: true, bothModes: true, pictures: 0, ...over });
const upd = (over) => ({ status: "update", target: "1.1.0", level: "minor", stale: false, checkedLabel: "19 Dec", ...over });
const resolveAsync = async (node) => {
  if (Array.isArray(node)) return Promise.all(node.map(resolveAsync));
  if (!node || typeof node !== "object" || !node.type) return node;
  if (typeof node.type === "function" && node.type.constructor.name === "AsyncFunction") return resolveAsync(await node.type(node.props));
  const children = node.props?.children;
  if (children === undefined) return node;
  return React.cloneElement(node, undefined, ...(Array.isArray(children) ? await Promise.all(children.map(resolveAsync)) : [await resolveAsync(children)]));
};
const appearance = async (sp = {}) => { const { default: Page } = await import("@/app/admin/(panel)/appearance/page"); return renderToStaticMarkup(await resolveAsync(await Page({ searchParams: Promise.resolve(sp) }))); };
const count = (html, re) => (html.match(re) ?? []).length;

// ── the pure model

test("model: an overlay skin without an update has no main button (it is chosen on the overlay page); with an update it has one", () => {
  const both = { install: true };
  assert.equal(M.primaryOf(L({ kind: "overlay" }), both), null);
  assert.equal(M.primaryOf(L({ kind: "overlay", update: upd() }), both), "update");
  assert.equal(M.primaryOf(L({ kind: "overlay", update: upd() }), { install: false }), null);
  assert.equal(M.primaryOf(L({ kind: "site" }), both), "use");
});

test("model: the offers are the rows the table marks; \"Update all\" covers both kinds and leaves the major ones to one-by-one validation", () => {
  const lines = [L({ id: "s", update: upd() }), L({ id: "o", kind: "overlay", update: upd({ target: "1.0.1", level: "patch" }) }), L({ id: "om", kind: "overlay", version: "2.0.0", update: upd({ target: "3.0.0", level: "major" }) }), L({ id: "ok", kind: "overlay", update: { status: "up-to-date", stale: false, checkedLabel: "x" } })];
  assert.deepEqual(M.offersOf(lines).map((i) => i.id), ["s", "o", "om"]);
  const p = M.planUpdateAll(lines);
  assert.deepEqual(p.auto.map((i) => [i.id, i.kind]), [["s", "site"], ["o", "overlay"]]);
  assert.deepEqual(p.manual.map((i) => [i.id, i.kind]), [["om", "overlay"]]);
  assert.deepEqual(M.countByKind(lines), { site: 1, overlay: 3 });
  assert.equal(M.offersText(M.offersOf(lines)), "A 1.0.0 → 1.1.0 ; A 1.0.0 → 1.0.1 ; A 2.0.0 → 3.0.0");
  assert.equal(M.offersText(M.offersOf([...lines, L({ id: "z", update: upd() })]), 3).endsWith("; +1"), true);
});

// ── ONE source: bar, badge, answer of "Check now", table

test("a check that finds an update for a site skin AND an overlay skin: the answer, the bar, the menu badge and the table say the same number and name them", async () => {
  await as("owner");
  await twoKinds();
  await cat.publish("plain-light", { from: "plain-light", version: "1.1.0" });
  await cat.publish("duo", { from: "duo", version: "1.1.0" });
  const answer = await actions.checkSkinsNowAction();
  assert.equal(answer.found, 2);
  assert.equal(answer.ok, "2 updates found.");
  assert.ok(!/up to date/i.test(answer.ok), "never \"up to date\" next to a count");
  const rows = (await S.installed()).map((r) => ({ id: r.id, kind: r.kind, name: r.name.en, version: r.version }));
  const { offers, unknown } = U.updateOffers(await U.peekSkinsReport(), rows);
  assert.deepEqual(offers.map((o) => [o.id, o.kind]).sort(), [["duo", "overlay"], ["plain-light", "site"]]);
  assert.deepEqual(unknown, []);
  assert.equal(U.skinUpdatesCount(await U.peekSkinsReport()), 2);
  assert.equal(await U.skinUpdatesBadge(true), 2);
  const html = await appearance();
  assert.match(html, /data-testid="bar-count"[^>]*>[\s\S]*?Updates: 2</);
  assert.equal(count(html, /data-live-item="skins"/g), 3, "the Curiosa skin, the site skin and the overlay skin: ONE table");
  assert.equal(count(html, /aria-label="Update — /g), 2, "the number of rows that carry an update is the number of the bar");
  assert.match(html, /data-testid="kind-duo"[^>]*>Overlay</);
  assert.match(html, /data-testid="kind-plain-light"[^>]*>Site</);
  assert.ok(!/data-testid="bar-count"[^>]*>[\s\S]{0,80}Up to date/.test(html));
  for (const o of offers) assert.ok(html.match(/data-testid="bar-names"[^>]*>([^<]*)</)[1].includes(`${o.name} ${o.from} → ${o.to}`), `the bar names ${o.id} and its versions`);
  assert.equal(count(html, /data-testid="bar-unknown"/g), 0);
});

test("quick filters Site / Overlay carry their numbers, and the search sees the type", async () => {
  await as("owner");
  await twoKinds();
  const html = await appearance();
  const pills = html.match(/<div[^>]*data-live-pills="view"[\s\S]*?<\/div>/)?.[0] ?? "";
  assert.match(pills, /aria-label="Show"/);
  assert.equal(count(html, /data-live-pills=/g), 1, "ONE row of quick filters");
  assert.match(pills, />Site<span[^>]*>2</, "the Curiosa skin and the site skin");
  assert.match(pills, />Overlay<span[^>]*>1</);
  assert.match(html, /data-live-view="overlay"/);
  assert.match(html, /data-live-view="site"/);
  assert.match(html, /data-search="[^"]*overlay[^"]*"/, "the type is part of what the search reads");
  await S.remove("duo");
  assert.ok(!/data-live-pills="view"/.test(await appearance()), "no overlay skin: no filter (a filter that cannot change anything is noise)");
});

test("a report line without an installed skin is named, never counted or hidden in silence", async () => {
  await as("owner");
  await twoKinds();
  const { offers, unknown } = U.updateOffers({ checkedAt: 1, skins: [{ id: "plain-light", kind: "site", status: "update", target: "1.1.0", level: "minor", checkedAt: 1, stale: false, at: { version: "1.0.0", ref: null } }, { id: "ghost", kind: "overlay", status: "update", target: "2.0.0", checkedAt: 1, stale: false, at: { version: "1.0.0", ref: null } }] }, [{ id: "plain-light", kind: "site", name: "Plain", version: "1.0.0" }]);
  assert.deepEqual([offers.length, unknown], [1, ["ghost"]]);
  const { renderToStaticMarkup: r } = await import("react-dom/server");
  const { SkinsTab } = await import("@/app/admin/(panel)/appearance/SkinsTab");
  const html = r(React.createElement(AppearanceLabelsProvider, { labels: appearanceLabels(makeTranslator("en")) }, React.createElement(SkinsTab, { locale: "en", model: { lines: [L({ update: upd() })], rights: { install: true, choose: true }, pages: [], lastCheck: "x", unknown: ["ghost"] } })));
  assert.match(html, /data-testid="bar-unknown"[^>]*>[^<]*ghost/);
});

test("the menu badge and the dashboard task count the same rows as the table: a report line without an installed skin (ghost) is counted by none of them", async () => {
  await as("owner");
  await twoKinds();
  const line = (id, kind) => ({ id, kind, status: "update", target: "1.1.0", level: "minor", checkedAt: 1, stale: false, at: { version: "1.0.0", ref: null } });
  const { prisma } = db;
  const save = (skins) => prisma.setting.upsert({ where: { key_locale: { key: "updates.skinsReport", locale: "" } }, create: { key: "updates.skinsReport", locale: "", value: JSON.stringify({ checkedAt: 1, skins }) }, update: { value: JSON.stringify({ checkedAt: 1, skins }) } });
  const rows = (await R.readRows()).map((r) => ({ id: r.id, version: r.version, ref: r.ref }));
  const at = (id) => { const r = rows.find((x) => x.id === id); return { version: r.version, ref: r.ref }; };
  await save([{ ...line("plain-light", "site"), at: at("plain-light") }, { ...line("ghost", "overlay") }]);
  assert.equal(await U.skinUpdatesBadge(true), 1, "the badge counts the installed skin only");
  assert.equal(await U.skinUpdatesNow(), 1);
  assert.equal(await U.skinUpdatesBadge(false), 0);
  const html = await appearance();
  assert.match(html, /data-testid="bar-count"[^>]*>[\s\S]*?Updates: 1</);
  const todo = fs.readFileSync("src/core/dashboard/todo.ts", "utf8");
  assert.match(todo, /skinUpdatesNow/);
  assert.ok(!/skinUpdatesCount/.test(todo), "the dashboard task reads the same source as the table");
  const layout = fs.readFileSync("src/app/admin/(panel)/layout.tsx", "utf8");
  assert.match(layout, /skinUpdatesBadge/);
});

test("the sample of an overlay skin is drawn from ITS tokens: two skins with different tokens never give the same preview", async () => {
  const { renderSample } = await import("@/core/overlays/sample");
  const tr = makeTranslator("en");
  const a = renderSample({ id: "a", version: "1.0.0", css: `html[data-ov-skin="a"]{--ov-surface:#112233}` }, tr, "en", "n");
  const b = renderSample({ id: "b", version: "1.0.0", css: `html[data-ov-skin="b"]{--ov-surface:#ffeedd}` }, tr, "en", "n");
  assert.notEqual(a, b);
  assert.notEqual(a, renderSample(null, tr, "en", "n"), "and neither is the common style");
});

// ── the same actions for both kinds

test("update, previous version and removal work on an overlay skin by its id; the saved report follows", async () => {
  await as("owner");
  await twoKinds();
  await cat.publish("duo", { from: "duo", version: "1.1.0" });
  await actions.checkSkinsNowAction();
  assert.equal(U.skinUpdatesCount(await U.peekSkinsReport()), 1);
  const r = await actions.updateSkinStepAction("duo");
  assert.deepEqual([r.ok, r.from, r.version], [true, "1.0.0", "1.1.0"]);
  const row = (await R.readRows()).find((x) => x.id === "duo");
  assert.deepEqual([row.version, row.kind], ["1.1.0", "overlay"], "still an overlay skin after the update");
  assert.equal(U.skinUpdatesCount(await U.peekSkinsReport()), 0, "the report no longer offers what is installed");
  assert.ok((await actions.revertSkinAction(null, f({ id: "duo" }))).ok);
  assert.equal(await versionOf("duo"), "1.0.0");
  assert.ok((await actions.removeSkinAction(null, f({ id: "duo" }))).ok);
  assert.equal(await versionOf("duo"), undefined);
  assert.deepEqual((await U.peekSkinsReport())?.skins.map((l) => l.id) ?? [], ["plain-light"], "a removed overlay skin leaves the report");
  assert.ok((await actions.skinCreditsAction("plain-light")).ok);
});

test("\"Update all\" steps go through the same function for both kinds; a major update of an overlay skin is refused there and accepted by its own form", async () => {
  await as("owner");
  await twoKinds();
  await cat.publish("plain-light", { from: "plain-light", version: "1.0.1" });
  await cat.publish("duo", { from: "duo", version: "2.0.0" });
  await actions.checkSkinsNowAction();
  const lines = (await S.installed()).map((r) => L({ id: r.id, kind: r.kind, name: r.name.en, version: r.version, update: upd({ target: r.id === "duo" ? "2.0.0" : "1.0.1", level: r.id === "duo" ? "major" : "patch" }) }));
  const plan = M.planUpdateAll(lines);
  assert.deepEqual(plan.auto.map((i) => i.id), ["plain-light"]);
  assert.deepEqual(plan.manual.map((i) => i.id), ["duo"]);
  for (const i of plan.auto) assert.ok((await actions.updateSkinStepAction(i.id)).ok);
  assert.equal((await actions.updateSkinStepAction("duo")).ok, false);
  assert.equal(await versionOf("duo"), "1.0.0");
  assert.ok((await actions.updateSkinAction(null, f({ id: "duo", acceptMajor: "on" }))).ok);
  assert.equal(await versionOf("duo"), "2.0.0");
});

// ── the catalogue by type, rows that open

test("the catalogue of a type: the overlay catalogue lists overlay skins only; the site catalogue never lists them", async () => {
  await as("owner");
  await cat.publish("plain-light", { from: "plain-light" });
  const idx = JSON.parse(fs.readFileSync(path.join(cat.dir, "catalogue/index.json"), "utf8"));
  fs.writeFileSync(path.join(cat.dir, "catalogue/overlay-skins.json"), JSON.stringify({ version: 1, skins: [{ ...idx.skins[0], id: "lune-douce", name: { fr: "Lune douce", en: "Lune douce" } }] }));
  cat.repo.g("add", "-A"); cat.repo.g("commit", "-q", "--no-verify", "-m", "overlay index");
  await (await import("@/core/skins/catalogue")).clearSkinCatalogueCache();
  assert.deepEqual((await actions.loadCatalogueAction("site")).items.map((i) => i.id), ["plain-light"]);
  assert.deepEqual((await actions.loadCatalogueAction("overlay")).items.map((i) => i.id), ["lune-douce"]);
  assert.deepEqual((await actions.loadCatalogueAction()).items.map((i) => i.id), ["plain-light"], "the site catalogue by default");
  assert.equal((await actions.inspectCatalogueAction("nope")).ok, false, "an unknown skin is said, not guessed");
});

for (const locale of ["fr", "en"]) {
  const t = makeTranslator(locale);
  const wrap = (el) => renderToStaticMarkup(React.createElement(HelpTipProvider, { label: "Help: {name}" }, React.createElement(AppearanceLabelsProvider, { labels: appearanceLabels(t) }, el)));
  const item = { id: "lune-douce", name: "Lune douce", description: "Un skin calme.", modes: ["dark"], version: "1.0.0", compatible: true, origin: "official" };
  const detail = { ok: true, mode: "summary", url: "https://github.com/etoile-nord/x", origin: "official", compatible: true, installable: true, name: { fr: "Lune douce", en: "Lune douce" }, description: { fr: "Un skin calme.", en: "A calm skin." }, version: "1.0.0", author: "Camille", license: "MIT", modes: ["light", "dark"], sizeKb: 40, previews: [{ alt: "Home", dataUrl: "data:image/webp;base64,AAAA", mode: "light" }, { alt: "Home", dataUrl: "data:image/webp;base64,BBBB", mode: "dark" }], issues: [], unreadable: [] };
  const row = (kind, initial) => wrap(React.createElement("ul", null, React.createElement(CatalogueRow, { item, kind, locale, onInstalled() {}, initial })));

  test(`[${locale}] a catalogue row: closed it is a name, a version and a cut line; open it shows the pictures, the licence and ONE Install button (no menu, no "Details", no second card)`, () => {
    const closed = row("site");
    assert.match(closed, /data-testid="catalogue-toggle"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*data-testid="catalogue-toggle"/);
    assert.equal(count(closed, /data-testid="row-menu"/g), 0);
    const open = row("site", { open: true, detail });
    assert.match(open, /aria-expanded="true"/);
    assert.equal(count(open, new RegExp(`>${t("appearance.install")}<`, "g")), 1, "ONE button");
    assert.ok(!open.includes(`>${t("appearance.installAndUse")}<`));
    assert.equal(count(open, /<img /g), 2, "light and dark pictures");
    assert.ok(open.includes("MIT"), "the licence");
    assert.ok(!open.includes(`>${t("appearance.details.short")}<`) || open.includes("<summary"), "no separate Details entry or card (a folded reading inside is fine)");
  });

  test(`[${locale}] after the install the same row says "Use" (site) or "Installed" (overlay), and the pulse is the one of the page (reduced motion respected)`, () => {
    const site = row("site", { installed: true });
    assert.equal(count(site, /data-testid="catalogue-use"/g), 1);
    assert.ok(site.includes(`>${t("appearance.use.short")}<`));
    assert.ok(!site.includes(`>${t("appearance.install")}<`), "no Install once installed");
    assert.match(site, /class="motion-pulse /);
    const overlay = row("overlay", { installed: true });
    assert.equal(count(overlay, /data-testid="catalogue-installed"/g), 1);
    assert.ok(overlay.includes(`>${t("appearance.cat.installed")}<`));
    assert.equal(count(overlay, /data-testid="catalogue-use"/g), 0, "an overlay skin is chosen on the overlay page");
    assert.ok(row("site", { installed: true, chosen: true }).includes(t("appearance.inUse")));
    const css = fs.readFileSync("src/app/globals.css", "utf8");
    assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.motion-pulse\[data-pulse\]/, "the pulse only exists when motion is allowed");
  });

  test(`[${locale}] "Add a skin" starts on the type of the link (overlay) and asks the type first`, async () => {
    const { AddSkin } = await import("@/app/admin/(panel)/appearance/AddSkin");
    const html = wrap(React.createElement(AddSkin, { locale, kind: "overlay", initial: { catalogue: { ok: true, items: [] } } }));
    assert.match(html, /name="skin-kind" checked="" value="overlay"/);
    assert.ok(html.indexOf('data-testid="skin-kind"') < html.indexOf('data-testid="catalogue-empty"'));
  });
}

test("an overlay skin added by an address or a file is not offered \"Use this skin\" (it is chosen on the overlay pages): the added line and one quiet button", async () => {
  const { SkinAdded } = await import("@/app/admin/(panel)/appearance/SkinAdded");
  for (const locale of ["fr", "en"]) {
    const t = makeTranslator(locale);
    const wrap = (el) => renderToStaticMarkup(React.createElement(AppearanceLabelsProvider, { labels: appearanceLabels(t) }, el));
    const site = wrap(React.createElement(SkinAdded, { name: "Lune douce", kind: "site", using: false, onUse() {}, onKeep() {} }));
    assert.equal(count(site, /data-testid="skin-use"/g), 1);
    const overlay = wrap(React.createElement(SkinAdded, { name: "Vitrail", kind: "overlay", using: false, onUse() {}, onKeep() {} }));
    assert.equal(count(overlay, /data-testid="skin-use"/g), 0);
    assert.ok(overlay.includes(`>${t("appearance.file.done")}<`) && !overlay.includes(t("appearance.file.keep")));
  }
});

// ── the overlay page keeps only the choice, and links here

test("the overlay page: no install, no catalogue; the choice of the skin of the page and a link to manage the skins, with the number of updates only when there is one (R25)", async () => {
  await as("owner");
  await twoKinds();
  const page = (await Store.createPage({ name: "Principale", width: 1920, height: 1080 })).page;
  const render = async () => { const { default: P } = await import("@/app/admin/(panel)/overlay-pages/[id]/skin/page"); return renderToStaticMarkup(await resolveAsync(await P({ params: Promise.resolve({ id: page.id }), searchParams: Promise.resolve({}) }))); };
  const none = await render();
  assert.match(none, /data-testid="skin-manage-link"/);
  assert.equal(count(none, /data-testid="skin-manage-updates"/g), 0, "nothing to say, nothing written");
  assert.ok(!/data-testid="skin-get"|data-testid="skin-get-card"/.test(none), "no installation from this tab");
  await cat.publish("duo", { from: "duo", version: "1.1.0" });
  await actions.checkSkinsNowAction();
  const withUpdate = await render();
  assert.match(withUpdate, /data-testid="skin-manage-updates"[^>]*>[\s\S]*?1 update</);
  assert.match(withUpdate, /href="\/admin\/appearance(\?add=overlay)?"/);
  const open = await appearance({ add: "overlay" });
  assert.match(open, /data-testid="add-skin-window"/, "the link of an empty overlay tab opens \"Add a skin\" at once");
  assert.match(open, /value="overlay"[^>]*checked=""|checked=""[^>]*value="overlay"/);
  // R35: the Administration (no right to install) still chooses, but sees no count and no way to add
  await as("admin");
  const admin = await render();
  assert.ok(!/data-testid="skin-manage-updates"/.test(admin));
  assert.match(admin, /data-testid="skin-manage-link"[^>]*>[^<]*Manage the skins/, "the plain link, not the one that adds");
  assert.ok(!/add=overlay/.test(admin));
});

// ── R35: who does what, for both kinds

test("R35: the owner, the Administration, the Editorial role, a role with one right: only the right to install sees the updates, updates or removes a skin of either kind", async () => {
  const owner = await as("owner");
  await twoKinds();
  await cat.publish("duo", { from: "duo", version: "1.1.0" });
  await actions.checkSkinsNowAction();
  for (const role of ["admin", "editor"]) {
    await as(role);
    for (const call of [() => actions.updateSkinStepAction("duo"), () => actions.removeSkinAction(null, f({ id: "duo" })), () => actions.revertSkinAction(null, f({ id: "duo" })), () => actions.checkSkinsNowAction(), () => actions.loadCatalogueAction("overlay"), () => actions.inspectCatalogueAction("duo", "overlay")]) await assert.rejects(call, `${role} is refused`);
    assert.equal(await versionOf("duo"), "1.0.0");
  }
  await as("admin");
  const admin = await appearance();
  assert.match(admin, /data-testid="skin-row-duo"/, "the Administration sees the overlay skin in the table");
  assert.ok(!/data-testid="skins-bar"|Update 1\.1\.0|data-testid="update-all-open"/.test(admin), "but no update, no bar");
  assert.equal(count(admin, /data-testid="skin-primary"/g), 1, "and only \"Use\" of the site skin (nothing for an overlay skin)");
  await as("editor");
  await assert.rejects(appearance, "the Editorial role does not open the page");
  const R2 = await import("@/core/auth/roles");
  await R2.syncSystemAssignments();
  const single = await R2.createRole(owner.id, { name: "Brouillons", description: "", rights: ["core:entries.edit"] });
  const person = await as("editor", "seul@example.org");
  assert.equal((await R2.setUserRoles(owner.id, person.id, [single.id])).ok, true);
  await assert.rejects(appearance, "a role with one editorial right does not open the page");
  await assert.rejects(() => actions.updateSkinStepAction("duo"));
  await as("owner");
  assert.ok((await actions.updateSkinStepAction("duo")).ok, "the owner can");
});
