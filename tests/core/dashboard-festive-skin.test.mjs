// Dashboard, December: the card that invites to turn on the "Christmas mode" of the site's skin (T-094). Period in the site time zone, presence of a `noel`
// toggle in the ACTIVE skin's customization, resolved value, "Later" per browser, the right of Appearance › Customize (card AND action), the save going through
// the same function as the Customize page, texts in both languages, and the place of the card under "To do".
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { createSkinsRepo, TEST_CORE } from "../helpers/skins.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const { setCoreVersionForTests } = await import("@/core/modules/compat");
setCoreVersionForTests(TEST_CORE);
const F = await import("@/core/dashboard/festiveSkin");
const S = await import("@/core/skins/service");
const A = await import("@/core/skins/appearance");
const C = await import("@/core/skins/customizeStore");
const { definitionOf } = await import("@/core/skins/appearanceView");
const { setSetting, getSetting } = await import("@/core/settings");
const R = await import("@/core/auth/roles");
const Acc = await import("@/core/auth/access");
const { RedirectError } = await import("next/navigation");
const { state: headerState } = await import("next/headers");
const Actions = await import("@/app/admin/(panel)/dashboardActions");
const Blocks = await import("@/components/admin/dashboard/Blocks");
const { getAdminTranslator } = await import("@/core/i18n/request");
const E = await import("../../testsupport/ergonomics.mjs");
const { renderToStaticMarkup } = await import("react-dom/server");
const cat = createSkinsRepo();
const SKINS = path.join(db.dir, "skins");
const read = (p) => fs.readFileSync(p, "utf8");

after(() => { db.close(); cat.close(); });

// A wall-clock time in a zone with a fixed offset from 30 November to 1 January.
const ZONES = { "Pacific/Kiritimati": 14, "Pacific/Pago_Pago": -11, "Europe/Brussels": 1 };
const at = (zone, y, mo, d, h, mi) => new Date(Date.UTC(y, mo - 1, d, h, mi) - ZONES[zone] * 3_600_000);

const L = (fr, en) => ({ fr, en });
const NOEL = { id: "noel", type: "toggle", featured: false, label: L("Mode Noël", "Christmas mode"), default: false, on: { "--sk-radius-button": "0" }, off: {} };
const NOEL_CHOICE = { id: "noel", type: "choice", featured: false, label: L("Mode Noël", "Christmas mode"), default: "off", values: [{ id: "off", label: L("Non", "No"), tokens: { "--sk-radius-button": "8px" } }, { id: "on", label: L("Oui", "Yes"), tokens: { "--sk-radius-button": "0" } }] };
/** A `customize` section with a "fete" group holding this control (the skin's other groups stay). */
const withFete = (ctl) => (m) => { m.customize.groups.push({ id: "fete", label: L("Fêtes", "Holidays"), folded: false, controls: [ctl] }); };
const decl = (controls) => ({ version: 1, looks: [], groups: [{ id: "fete", label: L("Fêtes", "Holidays"), folded: false, controls }] });
const PURE_NOEL = { ...NOEL, hint: undefined, was: [] };

async function install(id, patch) {
  await cat.publish(id, { from: "customizable", patch });
  const r = await S.installFromCatalogue(id);
  assert.equal(r.ok, true, JSON.stringify(r));
}
const declared = async (id) => { const d = await definitionOf(id); return { id: d.id, version: d.version, customize: d.customize }; };

let T;
beforeEach(async () => {
  await db.reset();
  fs.rmSync(SKINS, { recursive: true, force: true });
  await cat.clear();
  S.clearSkinCaches();
  globalThis.curiosaTestSession = null;
  headerState.cookies.clear();
  await setSetting("i18n.default", "en"); await setSetting("i18n.enabled", ["en", "fr"]); await setSetting("setup.completed", true);
  await setSetting("site.timezone", "Europe/Brussels");
  const mk = (name, role, extra = {}) => prisma.user.create({ data: { email: `${name}@example.org`, name, role, passwordHash: "x", locale: "en", ...extra } });
  T = { owner: await mk("camille", "owner"), admin: await mk("etoile_nord", "admin"), coord: await mk("lune_douce", "admin", { coordinator: true }), editor: await mk("sam", "editor") };
  await R.syncSystemAssignments();
});
const as = (u) => { globalThis.curiosaTestSession = u ? { user: { id: u.id, sv: u.sessionVersion ?? 0 } } : null; };
const load = async (u) => Acc.loadAdminUser(u.id, (await prisma.user.findUnique({ where: { id: u.id } })).sessionVersion);
const DEC = at("Europe/Brussels", 2026, 12, 14, 10, 0);

/* ───────────── pure decision ───────────── */

test("period: 30 Nov 23:59 no, 1 Dec 00:00 yes, 31 Dec 23:59 yes, 1 Jan 00:00 no, 14 h ahead and 11 h behind UTC (site day decides)", () => {
  for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
    const ask = (now) => F.festiveSkinInvite({ now, timeZone: zone, decl: decl([PURE_NOEL]), values: { noel: false }, cookie: undefined, allowed: true });
    assert.equal(ask(at(zone, 2026, 11, 30, 23, 59)), null, `${zone}: 30 Nov 23:59`);
    assert.equal(ask(at(zone, 2026, 12, 1, 0, 0)), "christmas", `${zone}: 1 Dec 00:00`);
    assert.equal(ask(at(zone, 2026, 12, 31, 23, 59)), "christmas", `${zone}: 31 Dec 23:59`);
    assert.equal(ask(at(zone, 2027, 1, 1, 0, 0)), null, `${zone}: 1 Jan 00:00`);
  }
  // the same instant: already 1 December in Kiritimati, still 30 November in Pago Pago
  const instant = at("Pacific/Kiritimati", 2026, 12, 1, 0, 30);
  const ask = (zone) => F.festiveSkinInvite({ now: instant, timeZone: zone, decl: decl([PURE_NOEL]), values: {}, cookie: undefined, allowed: true });
  assert.equal(ask("Pacific/Kiritimati"), "christmas");
  assert.equal(ask("Pacific/Pago_Pago"), null);
});

test("pure: no `noel` control, a `noel` that is not a toggle, a value already on, a default on, Later this year, no right = no card", () => {
  const base = { now: DEC, timeZone: "Europe/Brussels", decl: decl([PURE_NOEL]), values: { noel: false }, cookie: undefined, allowed: true };
  assert.equal(F.festiveSkinInvite(base), "christmas");
  assert.equal(F.festiveSkinInvite({ ...base, decl: decl([{ ...PURE_NOEL, id: "snow" }]) }), null, "another id");
  assert.equal(F.festiveSkinInvite({ ...base, decl: null }), null, "no customization (basic)");
  assert.equal(F.festiveSkinInvite({ ...base, decl: decl([{ ...NOEL_CHOICE, hint: undefined, was: [] }]) }), null, "a choice named noel");
  assert.equal(F.festiveSkinInvite({ ...base, values: { noel: true } }), null, "already on");
  assert.equal(F.festiveSkinInvite({ ...base, decl: decl([{ ...PURE_NOEL, default: true }]), values: {} }), null, "on by the skin's default");
  assert.equal(F.festiveSkinInvite({ ...base, cookie: "2026" }), null, "Later, this year");
  assert.equal(F.festiveSkinInvite({ ...base, cookie: "2025" }), "christmas", "Later of a former year does not count");
  assert.equal(F.festiveSkinInvite({ ...base, cookie: "off" }), "christmas");
  assert.equal(F.festiveSkinInvite({ ...base, allowed: false }), null, "no right");
});

test("Later: the cookie holds the site year and lasts until 1 January 00:00 on the site's clocks", () => {
  const a = F.laterCookie(at("Pacific/Kiritimati", 2026, 12, 31, 23, 0), "Pacific/Kiritimati");
  assert.deepEqual(a, { value: "2026", maxAge: 3600 });
  const b = F.laterCookie(at("Pacific/Pago_Pago", 2026, 12, 31, 23, 0), "Pacific/Pago_Pago");
  assert.deepEqual(b, { value: "2026", maxAge: 3600 });
  const c = F.laterCookie(at("Europe/Brussels", 2026, 12, 1, 0, 0), "Europe/Brussels");
  assert.equal(c.maxAge, 31 * 24 * 3600);
  assert.equal(F.FESTIVE_INVITE_COOKIE, "curiosa_admin_festive_invite");
});

/* ───────────── with a database: the active skin ───────────── */

test("the ACTIVE skin decides: with the `noel` toggle off the card shows; without it, as a choice, or on, it does not; after Jan 1 it does not", async () => {
  await install("winter", withFete(NOEL));
  await install("plainer");
  await install("chooser", withFete(NOEL_CHOICE));
  const show = (now = DEC, cookie) => F.loadFestiveSkinInvite({ allowed: true, cookie, now });
  await A.chooseSkin("winter");
  assert.deepEqual(await show(), { skinId: "winter", festive: "christmas" });
  assert.equal(await show(at("Europe/Brussels", 2027, 1, 1, 0, 0)), null, "1 January");
  assert.equal(await show(at("Europe/Brussels", 2026, 11, 30, 23, 59)), null, "30 November");
  assert.equal(await show(DEC, "2026"), null, "Later");
  assert.equal(await F.loadFestiveSkinInvite({ allowed: false, cookie: undefined, now: DEC }), null, "no right");
  await A.chooseSkin("plainer");
  assert.equal(await show(), null, "a skin without the control");
  await A.chooseSkin("chooser");
  assert.equal(await show(), null, "a control of another type");
  await A.chooseSkin("winter");
  await C.saveCustom(await declared("winter"), { values: { noel: true } });
  assert.equal(await show(), null, "already on");
});

test("enable: saves noel=true through the Customize save, keeps the other values and the look, never touches another skin", async () => {
  await install("winter", withFete(NOEL));
  await install("autumn", withFete(NOEL));
  await A.chooseSkin("winter");
  await C.saveCustom(await declared("winter"), { values: { banner: "crimson" }, look: "crimson" });
  const autumnBefore = await getSetting("skin.custom.autumn");
  const r = await F.enableFestiveSkin("camille@example.org");
  assert.deepEqual(r, { ok: true, skinId: "winter", changed: true });
  const stored = await getSetting("skin.custom.winter");
  assert.equal(stored.values.noel, true);
  assert.equal(stored.values.banner, "crimson", "other values kept");
  assert.equal(stored.look, "crimson", "look kept");
  assert.equal(await getSetting("skin.custom.autumn"), autumnBefore, "the other skin is untouched");
  assert.ok((await prisma.auditLog.findMany()).some((a) => a.action === "skin.custom" && a.target.startsWith("winter:") && a.target.includes("noel")), "journalled like the page");
  assert.equal(await F.loadFestiveSkinInvite({ allowed: true, cookie: undefined, now: DEC }), null, "the card is gone");
  await A.chooseSkin("autumn");
  assert.deepEqual(await F.loadFestiveSkinInvite({ allowed: true, cookie: undefined, now: DEC }), { skinId: "autumn", festive: "christmas" }, "the other skin still has it off");
  // no control on the active skin: nothing written
  await install("plainer");
  await A.chooseSkin("plainer");
  assert.deepEqual(await F.enableFestiveSkin("camille@example.org"), { ok: false, reason: "no-control" });
  assert.equal(await getSetting("skin.custom.plainer"), undefined);
});

test("action: refused on the server without the right of Appearance (R35), done with it; the coordinator level passes adminCtx(\"admin\")", async () => {
  await install("winter", withFete(NOEL));
  await A.chooseSkin("winter");
  as(T.editor);
  await assert.rejects(() => Actions.enableFestiveSkinAction(), (e) => e instanceof RedirectError, "an editor is refused");
  assert.equal(await getSetting("skin.custom.winter"), undefined, "nothing written");
  as(null);
  await assert.rejects(() => Actions.enableFestiveSkinAction(), (e) => e instanceof RedirectError);
  as(T.coord);
  await Actions.enableFestiveSkinAction();
  assert.equal((await getSetting("skin.custom.winter")).values.noel, true);
  // no control: the person is sent to the Customize page
  await install("plainer");
  await A.chooseSkin("plainer");
  as(T.admin);
  await assert.rejects(() => Actions.enableFestiveSkinAction(), (e) => e instanceof RedirectError && e.url === "/admin/appearance/customize");
});

test("Later action: writes the cookie of this browser (year, until 1 January), then the card is gone", async () => {
  await install("winter", withFete(NOEL));
  await A.chooseSkin("winter");
  as(T.admin);
  await assert.rejects(() => Actions.laterFestiveSkinInvite(), (e) => e instanceof RedirectError && e.url === "/admin", "back to the dashboard, without the card");
  const value = headerState.cookies.get(F.FESTIVE_INVITE_COOKIE);
  assert.match(value, /^\d{4}$/);
  const opts = headerState.cookieOptions.get(F.FESTIVE_INVITE_COOKIE);
  assert.equal(opts.path, "/");
  assert.ok(opts.maxAge >= 60 && opts.maxAge <= 32 * 24 * 3600, `bounded: ${opts.maxAge}`);
  headerState.cookies.clear();
  for (const u of [null, T.editor]) {
    as(u);
    await assert.rejects(() => Actions.laterFestiveSkinInvite(), (e) => e instanceof RedirectError, "refused to whoever cannot see the card");
  }
  assert.equal(headerState.cookies.get(F.FESTIVE_INVITE_COOKIE), undefined);
});

test("card: drawn for the Administration and the owner, never for an editor; one primary button, Later discreet, info tone, no alert", async () => {
  await install("winter", withFete(NOEL));
  await A.chooseSkin("winter");
  const { t } = await getAdminTranslator("en");
  const ctx = async (u) => ({ t, locale: "en", defaultLocale: "en", advanced: false, user: await load(u), nav: [], contentIds: [], newPageHref: "/admin", owners: {} });
  for (const u of [T.owner, T.admin, T.coord]) {
    const el = await Blocks.FestiveSkinBlock({ c: await ctx(u), now: DEC });
    const html = renderToStaticMarkup(el);
    assert.match(html, /data-testid="festive-skin"/);
    assert.match(html, /data-tone="info"/);
    assert.doesNotMatch(html, /role="alert"/);
    assert.match(html, /Christmas mode for the public site/);
    assert.match(html, /Turn on Christmas mode/);
    assert.match(html, /Later/);
    assert.equal((html.match(/<form/g) ?? []).length, 2, "two forms: turn on, later");
    assert.equal((html.match(/bg-accent px-5 font-semibold/g) ?? []).length, 1, "one primary button");
  }
  assert.equal(await Blocks.FestiveSkinBlock({ c: await ctx(T.editor), now: DEC }), null, "an editor sees nothing");
  assert.equal(await Blocks.FestiveSkinBlock({ c: await ctx(T.owner), now: at("Europe/Brussels", 2027, 1, 1, 0, 0) }), null, "1 January");
});

test("place: under To do, with the statistics question; the first screen never holds more than six action cards", () => {
  assert.equal(Blocks.ATTENTION_VISIBLE_MAX, 6);
  assert.ok(Blocks.TODO_VISIBLE + 1 <= Blocks.ATTENTION_VISIBLE_MAX, "To do lines + this card");
  const page = read("src/app/admin/(panel)/page.tsx");
  const todo = page.slice(page.indexOf("todo: ("), page.indexOf("drafts: draftsBlock"));
  assert.match(todo, /<FestiveSkinBlock c=\{c\} \/>/, "inside the To do block, so every profile with To do gets it");
  assert.ok(!/"use client"/.test(read("src/components/admin/dashboard/Blocks.tsx").slice(0, 40)), "rendered on the server");
  const actions = read("src/app/admin/(panel)/dashboardActions.ts");
  assert.match(actions, /enableFestiveSkinAction\(\): Promise<void> \{\n\s+const \{ user \} = await adminCtx\("admin"\);/, "the action checks the right first");
  const core = read("src/core/dashboard/festiveSkin.ts");
  assert.match(core, /festiveFor/, "the period of the admin decoration, not a copy");
  assert.doesNotMatch(core, /getMonth\(\)|getUTCMonth\(\)/);
});

test("texts: EN and FR at parity, short labels, no forbidden word, no filler, no exclamation; the card says « Mode Noël » like the skin's setting", () => {
  const en = JSON.parse(read("src/locales/en.json")), fr = JSON.parse(read("src/locales/fr.json"));
  const keys = ["dash.festiveSkin.title", "dash.festiveSkin.reason", "dash.festiveSkin.enable", "dash.festiveSkin.enabling", "dash.festiveSkin.later"];
  for (const k of keys) {
    for (const [lang, d] of [["en", en], ["fr", fr]]) {
      const v = d[k];
      assert.equal(typeof v, "string", `${lang} ${k}`);
      assert.ok(v.length <= E.LABEL_MAX, `${lang} ${k} length`);
      assert.ok(!/[!:]\s*$/.test(v) && !v.includes("!"), `${lang} ${k}: no colon at the end, no exclamation`);
      assert.deepEqual(E.forbiddenWords(v), [], `${lang} ${k}: forbidden word`);
      assert.deepEqual(E.fillerPhrases(v), [], `${lang} ${k}: filler`);
      assert.deepEqual(E.conditionalWording(v), [], `${lang} ${k}: conditional`);
    }
  }
  assert.equal(fr["dash.festiveSkin.enable"], "Activer le mode Noël");
  assert.equal(en["dash.festiveSkin.enable"], "Turn on Christmas mode");
  assert.match(fr["dash.festiveSkin.title"], /Mode Noël/);
  assert.match(en["dash.festiveSkin.title"], /Christmas mode/);
  assert.equal(fr["dash.festiveSkin.later"], "Plus tard");
  assert.equal(en["dash.festiveSkin.later"], "Later");
});
