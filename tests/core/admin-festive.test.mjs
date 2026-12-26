// Festive decoration of the admin (T-091): period in the site time zone, two switches (site setting, browser cookie), accent tokens only,
// contrast and hue distance from the state colours, a garland that covers nothing, and the preference shown only during the period.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const F = await import("@/core/adminFestive");
const T = await import("@/core/adminTheme");
const { contrast, mix } = await import("@/core/color");
const E = await import("../../testsupport/ergonomics.mjs");
const { renderToStaticMarkup } = await import("react-dom/server");
const React = (await import("react")).default;
const { setSetting, getSetting } = await import("@/core/settings");

const read = (p) => fs.readFileSync(p, "utf8");
after(() => db.close());
let owner;
before(async () => {
  await db.reset();
  await setSetting("i18n.default", "en"); await setSetting("i18n.enabled", ["en"]); await setSetting("setup.completed", true);
  owner = await prisma.user.create({ data: { email: "camille@example.org", name: "Camille", role: "owner", passwordHash: "x", locale: "en" } });
  const { syncSystemAssignments } = await import("@/core/auth/roles");
  await syncSystemAssignments();
});

/* ───────────── period ───────────── */

// A wall-clock time in a zone with a fixed offset in December (no change of hour between 30 November and 1 January).
const ZONES = {
  UTC: 0, "Europe/Brussels": 1, "America/Los_Angeles": -8,
  "Pacific/Auckland": 13, // summer time in December: 13 h ahead of UTC
  "Pacific/Kiritimati": 14,
  "Pacific/Pago_Pago": -11, // 11 h behind UTC
  "Pacific/Honolulu": -10,
};
const at = (zone, y, mo, d, h, mi) => new Date(Date.UTC(y, mo - 1, d, h, mi) - ZONES[zone] * 3_600_000);

test("festiveFor: 30 November 23:59 no, 1 December 00:00 yes, 31 December 23:59 yes, 1 January 00:00 no, in every zone", () => {
  for (const zone of Object.keys(ZONES)) {
    assert.equal(F.festiveFor(at(zone, 2026, 11, 30, 23, 59), zone), null, `${zone}: 30 Nov 23:59`);
    assert.equal(F.festiveFor(at(zone, 2026, 12, 1, 0, 0), zone), "christmas", `${zone}: 1 Dec 00:00`);
    assert.equal(F.festiveFor(at(zone, 2026, 12, 15, 12, 0), zone), "christmas", `${zone}: 15 Dec`);
    assert.equal(F.festiveFor(at(zone, 2026, 12, 31, 23, 59), zone), "christmas", `${zone}: 31 Dec 23:59`);
    assert.equal(F.festiveFor(at(zone, 2027, 1, 1, 0, 0), zone), null, `${zone}: 1 Jan 00:00`);
    for (const [m, d] of [[1, 15], [6, 1], [11, 1]]) assert.equal(F.festiveFor(at(zone, 2027, m, d, 12, 0), zone), null, `${zone}: ${m}/${d}`);
  }
});

test("festiveFor: the SITE day decides, 13 h ahead and 11 h behind UTC give different answers for the same instant", () => {
  const start = new Date(Date.UTC(2026, 11, 1, 0, 30)); // 1 Dec 00:30 UTC
  assert.equal(F.festiveFor(start, "Pacific/Auckland"), "christmas", "1 Dec 13:30 in Auckland");
  assert.equal(F.festiveFor(start, "Pacific/Pago_Pago"), null, "30 Nov 13:30 in Pago Pago");
  const end = new Date(Date.UTC(2027, 0, 1, 5, 0)); // 1 Jan 05:00 UTC
  assert.equal(F.festiveFor(end, "Pacific/Auckland"), null, "1 Jan 18:00 in Auckland");
  assert.equal(F.festiveFor(end, "Pacific/Pago_Pago"), "christmas", "31 Dec 18:00 in Pago Pago");
  assert.equal(F.festiveFor(end, "Not/AZone"), null, "an unknown zone falls back to UTC and never throws");
});

test("the period is a named constant read with the admin kit's period logic (not a copy)", () => {
  assert.deepEqual(F.FESTIVE_PERIODS, { christmas: "12-01/12-31" });
  const src = read("src/core/adminFestive.ts");
  assert.match(src, /import \{ parsePeriod, periodContains[^}]*\} from "\.\/adminkit\/values"/);
  assert.ok(!/getMonth\(\)|getUTCMonth\(\)/.test(src), "no hand-made month test");
  assert.match(src, /export const FESTIVE_PERIODS = \{ christmas: "12-01\/12-31" \} as const;/, "a named constant, not a setting");
});

/* ───────────── switches ───────────── */

test("festiveActive: site setting off or cookie off = no attribute; out of the period = no attribute; anything else = default auto", () => {
  const dec = at("Europe/Brussels", 2026, 12, 15, 10, 0), nov = at("Europe/Brussels", 2026, 11, 15, 10, 0);
  const on = (o) => F.festiveActive({ now: dec, timeZone: "Europe/Brussels", site: undefined, cookie: undefined, ...o });
  assert.equal(on({}), "christmas");
  assert.equal(on({ cookie: "off" }), null, "cookie off");
  assert.equal(on({ site: "off" }), null, "site off");
  assert.equal(on({ site: "auto", cookie: "auto" }), "christmas");
  assert.equal(on({ cookie: "nonsense" }), "christmas", "unknown cookie value = auto");
  assert.equal(on({ now: nov }), null, "November");
  assert.equal(F.parseFestivePreference("off"), "off");
  for (const v of [undefined, null, "", "on", "OFF", 1]) assert.equal(F.parseFestivePreference(v), "auto");
  assert.equal(F.FESTIVE_COOKIE, "curiosa_admin_festive");
  assert.equal(F.FESTIVE_SETTING, "admin.festive");
});

test("layout: the attribute comes from festiveActive with the site time zone, the setting and the cookie; the CSS carries the festive accents", () => {
  const layout = read("src/app/admin/layout.tsx");
  assert.match(layout, /festiveActive\(\{ now: new Date\(\), timeZone: await siteTimezone\(\), site: await getSetting\(FESTIVE_SETTING\)[^}]*cookie: jar\.get\(FESTIVE_COOKIE\)\?\.value \}\)/);
  assert.match(layout, /data-admin-festive=\{festive \?\? undefined\}/, "no attribute at all when null");
  assert.match(layout, /adminThemeCss\(\) \+ adminFestiveCss\(\)/);
  const actions = read("src/app/admin/(panel)/mode/actions.ts");
  assert.match(actions, /export async function setAdminFestive/);
  assert.match(actions, /jar\.set\(FESTIVE_COOKIE, "off", \{ path: "\/", maxAge: 60 \* 60 \* 24 \* 365, sameSite: "lax" \}\)/);
  assert.match(actions, /jar\.delete\(FESTIVE_COOKIE\)/);
});

/* ───────────── tokens ───────────── */

const SURFACES = ["--cur-bg", "--cur-surface"];
const hover = (t) => mix(t["--cur-bg"], t["--cur-line"], 0.6); // the hover of list rows (see admin-theme-tokens.test.mjs)
// OKLCH hue (perceptual), from sRGB through OKLab (Björn Ottosson's matrices).
const hueOf = (hex) => {
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16)));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return (Math.atan2(B, A) * 180 / Math.PI + 360) % 360;
};
const hueGap = (a, b) => { const x = Math.abs(hueOf(a) - hueOf(b)) % 360; return Math.min(x, 360 - x); };

test("festive tokens: only the accent family changes, names unchanged, state tokens keep their values (light and dark)", () => {
  assert.ok(F.FESTIVE_TOKENS.every((n) => T.ADMIN_TOKENS.includes(n)), "existing tokens only");
  for (const scheme of ["light", "dark"]) {
    const base = T.adminTokens(scheme), fest = T.adminTokens(scheme, "christmas");
    assert.deepEqual(Object.keys(fest).sort(), [...T.ADMIN_TOKENS].sort(), `${scheme}: same names`);
    const changed = Object.keys(base).filter((k) => base[k] !== fest[k]).sort();
    assert.ok(changed.every((k) => F.FESTIVE_TOKENS.includes(k)), `${scheme}: only accent tokens change (${changed})`);
    for (const k of ["--cur-accent", "--cur-accent-text", "--cur-accent-tint", "--cur-focus"]) assert.ok(changed.includes(k), `${scheme}: ${k} follows the decoration`);
    for (const k of Object.keys(fest)) if (!F.FESTIVE_TOKENS.includes(k)) assert.equal(fest[k], base[k], `${scheme}: ${k} unchanged`);
    for (const v of Object.values(F.FESTIVE_ACCENTS.christmas[scheme])) assert.match(v, /^#[0-9a-f]{6}$/);
  }
  assert.deepEqual(T.adminTokens("light", null), T.adminTokens("light"), "no period: the usual values");
});

test("festive tokens: WCAG contrast on every background where the accent paints text or a control (light and dark, high contrast included)", () => {
  const report = [];
  for (const scheme of ["light", "dark"]) {
    const t = T.adminTokens(scheme, "christmas");
    const grounds = { bg: t["--cur-bg"], surface: t["--cur-surface"], tint: t["--cur-accent-tint"], hover: hover(t) };
    // Links, the active menu item (tint behind it) and accent-coloured text: 4.5:1; with "more contrast" the same values must reach 7:1 (they stay on).
    for (const [name, g] of Object.entries(grounds)) {
      const r = contrast(t["--cur-accent-text"], g);
      report.push(`${scheme} accent-text/${name} ${r.toFixed(2)}`);
      assert.ok(r >= 7, `${scheme}: --cur-accent-text on ${name} = ${r.toFixed(2)} (7 expected, 4.5 at least)`);
    }
    // `text-accent` / `hover:text-accent` on the page, the cards, the row hover and the light accent wash (`hover:bg-accent/10`).
    for (const g of [...SURFACES.map((s) => t[s]), hover(t), mix(t["--cur-surface"], t["--cur-accent"], 0.1), mix(t["--cur-bg"], t["--cur-accent"], 0.1)]) {
      const r = contrast(t["--cur-accent"], g);
      assert.ok(r >= 4.5, `${scheme}: --cur-accent as text on ${g} = ${r.toFixed(2)}`);
    }
    // Buttons, focus ring, pressed segment: 3:1 against the page and the cards.
    assert.ok(contrast(t["--cur-focus"], t["--cur-accent-tint"]) >= 3, `${scheme}: focus ring around the active menu item`);
    for (const ui of ["--cur-accent", "--cur-focus"]) for (const s of SURFACES) {
      const r = contrast(t[ui], t[s]);
      report.push(`${scheme} ${ui.slice(6)}/${s.slice(6)} ${r.toFixed(2)}`);
      assert.ok(r >= 3, `${scheme}: ${ui} on ${s} = ${r.toFixed(2)}`);
    }
    const onAccent = contrast(t["--cur-accent-fg"], t["--cur-accent"]);
    report.push(`${scheme} accent-fg/accent ${onAccent.toFixed(2)}`);
    assert.ok(onAccent >= 4.5, `${scheme}: --cur-accent-fg on --cur-accent = ${onAccent.toFixed(2)}`);
    // The secondary text keeps reading on the active item's tint.
    assert.ok(contrast(t["--cur-muted"], t["--cur-accent-tint"]) >= 4.5, `${scheme}: muted on tint`);
  }
  if (process.env.FESTIVE_REPORT) console.log(report.join("\n"));
});

test("festive tokens: the accent never reads as a state, at least 30° of OKLCH hue from success, warning and error (light and dark)", () => {
  const MIN = 30;
  for (const scheme of ["light", "dark"]) {
    const t = T.adminTokens(scheme, "christmas");
    for (const a of ["--cur-accent", "--cur-accent-text"]) for (const s of ["--cur-ok", "--cur-ok-text", "--cur-warn", "--cur-warn-text", "--cur-danger", "--cur-danger-text"]) {
      const gap = hueGap(t[a], t[s]);
      if (process.env.FESTIVE_REPORT) console.log(`${scheme} ${a} ${hueOf(t[a]).toFixed(0)}° vs ${s} ${hueOf(t[s]).toFixed(0)}° = ${gap.toFixed(0)}°`);
      assert.ok(gap >= MIN, `${scheme}: ${a} (${t[a]}) vs ${s} (${t[s]}) = ${gap.toFixed(0)}° (${MIN} expected)`);
    }
  }
});

test("festive CSS: three scopes (light, dark, auto on a dark system), accent tokens only, no address", () => {
  const css = T.adminFestiveCss();
  assert.match(css, /^:root\[data-admin-festive="christmas"\]\{--cur-accent:#0a5878;/);
  assert.match(css, /:root\[data-admin-festive="christmas"\]\[data-admin-theme="dark"\]\{--cur-accent:#63bbdb;/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)\{:root\[data-admin-festive="christmas"\]\[data-admin-theme="auto"\]\{--cur-accent:#63bbdb;/);
  const decls = [...css.matchAll(/(--[a-z-]+):/g)].map((m) => m[1]);
  assert.equal(decls.length, F.FESTIVE_TOKENS.length * 3);
  assert.ok(decls.every((d) => F.FESTIVE_TOKENS.includes(d)), decls.join(","));
  assert.ok(!/url\(|@import|https?:/.test(css));
  // The theme CSS itself is unchanged by the festive mode (it comes after, scoped by the attribute).
  assert.ok(!T.adminThemeCss().includes("data-admin-festive"));
});

test("module secret pages: ctx.api.adminTheme can follow the decoration; token names unchanged, contrasts held, unknown value = usual accents", () => {
  for (const scheme of ["light", "dark", "auto"]) {
    const plain = T.moduleAdminTheme({ scheme }), fest = T.moduleAdminTheme({ scheme, festive: "christmas" });
    assert.equal(T.moduleAdminTheme({ scheme, festive: "noel" }).css, plain.css, "unknown festive value");
    assert.equal(T.moduleAdminTheme({ scheme, festive: null }).css, plain.css);
    assert.ok(!/url\(|https?:|\/\/|@import|@font-face|</i.test(fest.css));
    const names = (css) => [...css.matchAll(/(--cur-[a-z0-9-]+):/g)].map((m) => m[1]);
    assert.deepEqual(names(fest.css), names(plain.css), `${scheme}: same declarations, in the same order`);
    // Read back the declared values of each block and check the contrasts a module page needs.
    for (const block of fest.css.match(/:root\{[^}]*\}/g)) {
      const v = Object.fromEntries([...block.matchAll(/(--cur-[a-z0-9-]+):([^;}]+)/g)].map((m) => [m[1], m[2]]));
      for (const s of SURFACES) {
        assert.ok(contrast(v["--cur-accent-text"], v[s]) >= 4.5);
        assert.ok(contrast(v["--cur-accent"], v[s]) >= 3);
      }
      assert.ok(contrast(v["--cur-accent-fg"], v["--cur-accent"]) >= 4.5);
    }
  }
  assert.match(T.moduleAdminTheme({ scheme: "light", festive: "christmas" }).css, /--cur-accent:#0a5878;/);
  assert.match(read("src/core/modules/types.ts"), /adminTheme\(opts\?: \{ scheme\?: "light" \| "dark" \| "auto"; festive\?: "christmas" \| null \}\)/);
});

/* ───────────── garland ───────────── */

test("garland: pure CSS laid over the first 8 px (absolute: no room taken, no scrollbar), no pointer events, no animation or image, gone on a phone, in print, in high contrast and forced colours", () => {
  const css = read("src/app/globals.css");
  const rule = /:root\[data-admin-festive="christmas"\] body::before \{([^}]*)\}/.exec(css);
  assert.ok(rule, "the garland rule");
  const body = rule[1];
  assert.match(body, /content: "";/, "no text on the decoration");
  assert.match(body, /pointer-events: none/);
  assert.match(body, /animation: none/);
  assert.ok(!/url\(/.test(body), "no image");
  assert.match(body, /position: absolute; inset: 0 0 auto 0/, "out of the flow: it adds no height to a short page");
  assert.ok(!/position:\s*fixed/.test(body), "it scrolls away with the page, never follows it");
  assert.match(body, /height: 8px/);
  assert.match(css, /@media \(max-width: 47\.99rem\), print, \(prefers-contrast: more\), \(forced-colors: active\) \{\s*:root\[data-admin-festive\] body::before \{ content: none; display: none; \}/);
  assert.ok(!/@keyframes[^{]*festive|fx-/.test(css.replace(/--fx-[a-z]+/g, "")), "no festive animation");
  assert.ok(!/data-admin-festive/.test(read("src/app/(site)/layout.tsx")), "the public site never gets it");
});

/* ───────────── preferences and site setting ───────────── */

const en = JSON.parse(read("src/locales/en.json")), fr = JSON.parse(read("src/locales/fr.json"));
const t = (k) => en[k] ?? k;
const NEW_KEYS = ["account.prefs.festive", "account.prefs.festiveHelp", "account.prefs.festive.auto", "account.prefs.festive.off",
  "settings.adminFestive", "settings.adminFestive.auto", "settings.adminFestive.autoTip", "settings.adminFestive.off"];

test("texts: FR and EN for every new key, short labels without colon, no forbidden word, no filler, formal and neutral", () => {
  for (const k of NEW_KEYS) for (const [lang, d] of [["en", en], ["fr", fr]]) {
    const v = d[k];
    assert.ok(typeof v === "string" && v.length > 0, `${lang} ${k}`);
    assert.ok(v.length <= E.LABEL_MAX, `${lang} ${k}: ${v.length} characters`);
    assert.ok(!/:\s*$/.test(v) && !v.includes("!"), `${lang} ${k}`);
    assert.deepEqual(E.forbiddenWords(v), [], `${lang} ${k}: forbidden word`);
    assert.deepEqual(E.fillerPhrases(v), [], `${lang} ${k}: filler`);
    assert.deepEqual(E.conditionalWording(v), [], `${lang} ${k}: conditional`);
    assert.deepEqual(E.toneProblems(v, lang), [], `${lang} ${k}: tone`);
  }
  assert.equal(fr["account.prefs.festive"], "Décor de fête");
  assert.equal(fr["settings.adminFestive"], "Décor de fête de l'administration");
});

test("Preferences: the festive group is NOT rendered out of the period; during it, Automatic / Off with the current choice pressed", async () => {
  const { AdminPreferences } = await import("@/components/admin/AdminPreferences");
  const render = (festive) => renderToStaticMarkup(React.createElement(AdminPreferences, { t, advanced: false, theme: "auto", festive }));
  for (const none of [null, undefined]) {
    const html = render(none);
    assert.ok(!html.includes("pref-festive") && !html.includes("Festive decoration"), "hidden out of the period");
    assert.match(html, /data-testid="pref-theme"/, "the rest stays");
  }
  const pressed = (html) => [...html.slice(html.indexOf('data-testid="pref-festive"')).matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>([^<]+)<\/button>/g)].map((m) => [m[2], m[1]]);
  assert.deepEqual(pressed(render("auto")), [["Automatic", "true"], ["Off", "false"]]);
  assert.deepEqual(pressed(render("off")), [["Automatic", "false"], ["Off", "true"]]);
  assert.match(render("auto"), /role="group" aria-labelledby="pref-festive"/);
  const page = read("src/app/admin/(panel)/account/page.tsx");
  assert.match(page, /festiveFor\(new Date\(\), await siteTimezone\(\)\) && parseFestivePreference\(await getSetting\(FESTIVE_SETTING\)\) !== "off" \? parseFestivePreference\(jar\.get\(FESTIVE_COOKIE\)\?\.value\) : null/);
});

test("site setting: one control, advanced mode only, saved as 'off' or removed (default auto)", async () => {
  const page = read("src/app/admin/(panel)/settings/IdentitySection.tsx"); // the tab's fields moved there (language switch, I5)
  assert.match(page, /\{advanced && \(\s*<div className=\{ui\.card\} data-testid="settings-admin-festive">\s*<Segmented name="adminFestive"/);
  assert.equal((page.match(/name="adminFestive"/g) ?? []).length, 1);
  globalThis.curiosaTestSession = { user: { id: owner.id, sv: 0, role: "owner" } };
  const { saveSettings } = await import("@/app/admin/(panel)/settings/actions");
  const send = async (entries) => { const fd = new FormData(); fd.set("defaultLocale", "en"); for (const [k, v] of entries) fd.set(k, v); return saveSettings(null, fd); };
  assert.ok((await send([["__adv", "1"], ["adminFestive", "off"]])).ok);
  assert.equal(await getSetting("admin.festive"), "off");
  assert.ok((await send([["adminFestive", "auto"]])).ok, "simple mode");
  assert.equal(await getSetting("admin.festive"), "off", "simple mode never touches it");
  assert.ok((await send([["__adv", "1"], ["adminFestive", "auto"]])).ok);
  assert.equal(await getSetting("admin.festive"), undefined, "auto = default, nothing stored");
});
