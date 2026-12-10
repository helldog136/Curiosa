// Modules in beta on the "Add a module" screen (core 0.59.0): hidden by default behind a switch drawn only when there is one; with no beta the screen is unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const { betaListing } = await import("@/core/modules/betaView");
const { BETA_TEXT } = await import("@/core/modules/betaTexts");
const { StatusPill } = await import("@/components/admin/StatusPill");
const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const en = JSON.parse(read("src/locales/en.json")), fr = JSON.parse(read("src/locales/fr.json"));
const PANEL = "src/app/admin/(panel)";

const stableOnly = [{ id: "lune-douce", channel: "stable" }, { id: "etoile-nord", channel: "stable" }];
const withBeta = [...stableOnly, { id: "aube-claire", channel: "beta" }];

test("no beta: the same entries, in the same order, and no switch, whatever the address says", () => {
  for (const raw of [undefined, "1", "0"]) {
    const v = betaListing(stableOnly, raw);
    assert.equal(v.entries, stableOnly, "the very same list");
    assert.deepEqual([v.betaCount, v.showBeta, v.switchShown], [0, false, false]);
  }
});

test("betas: hidden by default, counted on the switch, shown with ?beta=1", () => {
  const off = betaListing(withBeta, undefined);
  assert.deepEqual(off.entries.map((e) => e.id), ["lune-douce", "etoile-nord"]);
  assert.deepEqual([off.betaCount, off.showBeta, off.switchShown], [1, false, true]);
  const on = betaListing(withBeta, "1");
  assert.deepEqual(on.entries.map((e) => e.id), ["lune-douce", "etoile-nord", "aube-claire"]);
  assert.equal(on.showBeta, true);
});

test("page: the switch is drawn only with a beta; the old switch line is kept as it was when there is none", () => {
  const page = read(`${PANEL}/extensions/add/page.tsx`);
  assert.match(page, /\{betaCount === 0 \? hasInstalledEntries && \(\s*<ShowInstalledSwitch /, "no beta: exactly the line of 0.58.0");
  assert.match(page, /<ShowBetaSwitch on=\{showBeta\}/);
  assert.match(page, /getCatalogue\(\{ withBeta: isOwner \}\)/, "only who may install sees betas (R35)");
  assert.match(page, /e\.channel === "beta" && <StatusPill tone="warn"/, "the pill only on a beta (R14)");
  const sw = read("src/components/admin/ShowBetaSwitch.tsx");
  assert.match(sw, /router\.replace\(next \? onHref : offHref/);
  assert.match(sw, /quiet/, "R37: no state word beside the switch");
});

test("fiche: one box and ONE main button for a beta; the server action is the only place that passes confirmBeta", () => {
  const view = read(`${PANEL}/extensions/add/details/DetailsView.tsx`);
  assert.match(view, /<ActionForm action=\{installBetaAction\} submitLabel=\{t\(BETA_TEXT\.install\)\}/);
  assert.match(view, /<Checkbox name="confirmBeta" label=\{t\(BETA_TEXT\.confirm\)\} required \/>/);
  const actions = read(`${PANEL}/extensions/add/actions.ts`);
  assert.equal((actions.match(/confirmBeta: true/g) ?? []).length, 1);
  assert.match(actions, /confirmBeta: true, confirmExtra: trust/, "a beta of an unverified catalogue also needs the trust box");
  assert.match(view, /\{bar\.confirm && <Checkbox name="trust"/);
  assert.match(actions, /formData\.get\("confirmBeta"\) !== "on"/);
  const all = fs.readdirSync("src", { recursive: true }).filter((f) => /\.(ts|tsx)$/.test(f)).filter((f) => /confirmBeta: true/.test(fs.readFileSync(`src/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*(\/\/|\*).*$/gm, "")));
  assert.deepEqual(all.map((f) => f.replace(/\\/g, "/")), ["app/admin/(panel)/extensions/add/actions.ts"], "no other code passes the confirmation");
});

test("texts: every beta key exists in FR and EN, same variables, short, no exclamation, the pill has a shape and a word", () => {
  for (const key of Object.values(BETA_TEXT).concat("modules.error.betaConfirm")) {
    assert.ok(en[key] && fr[key], key);
    assert.deepEqual((en[key].match(/\{\w+\}/g) ?? []).sort(), (fr[key].match(/\{\w+\}/g) ?? []).sort(), key);
    for (const v of [en[key], fr[key]]) { assert.ok(v.length <= 80, key); assert.ok(!v.includes("!"), key); }
  }
  assert.ok(!/plugin|extension|fonctionnalit/i.test(Object.values(BETA_TEXT).map((k) => en[k] + fr[k]).join(" ")), "R34: « module »");
  assert.match(read("src/core/modules/betaTexts.ts"), /TO CONFIRM/);
  assert.ok(!/risque|risk|responsab|liabil|garanti|warrant/i.test(Object.values(BETA_TEXT).map((k) => en[k] + fr[k]).join(" ")), "factual texts, no disclaimer");
  const html = renderToStaticMarkup(React.createElement(StatusPill, { tone: "warn" }, fr[BETA_TEXT.pill]));
  assert.match(html, /data-pill-glyph="warn"/);
  assert.match(html, /Bêta/);
});
