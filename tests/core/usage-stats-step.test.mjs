// The "Getting started" statistics step shows WHAT would be sent before the yes (version, catalogue modules, random number), read from the same source as the
// Settings preview, plus the IP line; the answer buttons have no preselection. (Consent: the person must read the data before choosing.)
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const { renderToPipeableStream } = await import("react-dom/server");
const { Writable } = await import("node:stream");
function renderAll(el) {
  return new Promise((resolve, reject) => {
    let out = "";
    const sink = new Writable({ write(chunk, _e, cb) { out += chunk.toString(); cb(); } });
    const stream = renderToPipeableStream(el, { onAllReady() { stream.pipe(sink); sink.on("finish", () => resolve(out)); }, onError: reject, onShellError: reject });
  });
}
const { setSetting } = await import("@/core/settings");
const { previewLines } = await import("@/core/usageStatsPreview");
const { buildPayload } = await import("@/core/usageStats");

after(() => db.close());
let owner;
before(async () => {
  await db.reset();
  await setSetting("i18n.default", "fr"); await setSetting("i18n.enabled", ["fr"]); await setSetting("setup.completed", true);
  owner = await prisma.user.create({ data: { email: "emma@example.org", name: "Emma", role: "owner", passwordHash: "x", locale: "fr" } });
  const { syncSystemAssignments } = await import("@/core/auth/roles");
  await syncSystemAssignments();
});
async function resetSite() {
  await db.reset();
  await setSetting("i18n.default", "fr"); await setSetting("i18n.enabled", ["fr"]); await setSetting("setup.completed", true);
  owner = await prisma.user.create({ data: { email: "emma@example.org", name: "Emma", role: "owner", passwordHash: "x", locale: "fr" } });
  const { syncSystemAssignments } = await import("@/core/auth/roles");
  await syncSystemAssignments();
}
const as = (u) => { globalThis.curiosaTestSession = u ? { user: { id: u.id, sv: u.sessionVersion ?? 0, role: u.role } } : null; };
const dashboard = async () => {
  as(owner);
  const mod = await import("../../src/app/admin/(panel)/page.tsx");
  return renderAll(await mod.default({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }));
};
const text = (html) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "|").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
const items = (html) => { const list = html.slice(html.indexOf('data-testid="stats-question-preview"')); return [...list.slice(0, list.indexOf("</ul>")).matchAll(/<li>(.*?)<\/li>/g)].map((m) => text(m[1]).replace(/\|/g, "")); };

test("the question is a card of its own on the dashboard: it lists what is sent, then the IP line, then Yes / No (no answer preselected)", async () => {
  const html = await dashboard();
  assert.match(html, /data-testid="stats-question"/, "the card is shown on a new site");
  const lines = items(html);
  assert.equal(lines.length, 3, "the three elements of the message");
  const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  assert.ok(lines[0].startsWith("Version de Curiosa"), lines[0]);
  assert.ok(lines[1].startsWith("Aucun module du catalogue installé") || lines[1].startsWith("Modules du catalogue"), lines[1]);
  assert.equal(lines[2], fr["stats.preview.code"]);
  // same source as the Settings preview: the very function, the very object that the weekly send uses
  const t = (k, v = {}) => fr[k].replace(/\{(\w+)\}/g, (_m, n) => String(v[n]));
  assert.deepEqual(lines, previewLines(await buildPayload(), t));
  const iUl = html.indexOf('data-testid="stats-question-preview"'), iIp = html.indexOf('data-testid="stats-question-ip"'), iYes = html.indexOf('value="yes"'), iNo = html.indexOf('value="no"');
  assert.ok(iUl > 0 && iUl < iIp && iIp < iYes && iYes < iNo, "list, then IP line, then Yes, then No");
  assert.ok(html.includes(fr["stats.details.ip"].replace(/'/g, "&#x27;")), "the IP line is there");
  assert.ok(html.includes(fr["stats.step.edit"]), "where to change one's mind is there");
  assert.ok(!/<button[^>]*(checked|autofocus|aria-pressed="true")[^>]*value="(yes|no)"/.test(html), "no answer is preselected");
});

test("the card is not tied to the \"Getting started\" list: it is there when the list is hidden, and the list no longer carries a statistics step", async () => {
  await setSetting("dashboard.setup.hidden", true);
  try {
    const html = await dashboard();
    assert.doesNotMatch(html, /data-testid="dash-setup"/, "the list is hidden");
    assert.match(html, /data-testid="stats-question"/, "the question is still asked");
  } finally { const { deleteSetting } = await import("@/core/settings"); await deleteSetting("dashboard.setup.hidden"); }
  const Su = await import("@/core/dashboard/setup");
  assert.ok(!Su.SETUP_STEPS.includes("stats"), "no statistics step in the list (its action could never be drawn)");
});

test("an answer ends it: after yes or no the card is gone (and stays gone)", async () => {
  const S = await import("@/core/usageStats");
  await S.disableStats("emma@example.org");
  assert.doesNotMatch(await dashboard(), /data-testid="stats-question"/, "after no");
  await db.reset();
  await setSetting("i18n.default", "fr"); await setSetting("i18n.enabled", ["fr"]); await setSetting("setup.completed", true);
  owner = await prisma.user.create({ data: { email: "emma@example.org", name: "Emma", role: "owner", passwordHash: "x", locale: "fr" } });
  const { syncSystemAssignments } = await import("@/core/auth/roles");
  await syncSystemAssignments();
  assert.match(await dashboard(), /data-testid="stats-question"/, "a fresh state asks again");
  await S.enableStats("emma@example.org");
  assert.doesNotMatch(await dashboard(), /data-testid="stats-question"/, "after yes");
});

test("a site whose visit statistics are on is not affected: the card is there, and answering leaves the visit switch as it was", async () => {
  await resetSite();
  const S = await import("@/core/usageStats");
  const { getSetting: get } = await import("@/core/settings");
  await setSetting("stats.enabled", true);
  assert.match(await dashboard(), /data-testid="stats-question"/, "visit statistics on: the question is still asked");
  await S.disableStats("emma@example.org");
  assert.equal(await get("stats.enabled"), true, "the visit switch is untouched by the answer");
  assert.doesNotMatch(await dashboard(), /data-testid="stats-question"/, "answered");
});

test("two buttons of the same size: Yes in the accent colour, No a secondary button with a visible border (not an underlined link)", async () => {
  await resetSite();
  const html = await dashboard();
  const btn = (value) => html.slice(html.lastIndexOf("<button", html.indexOf(`value="${value}"`)), html.indexOf("</button>", html.indexOf(`value="${value}"`)));
  const yes = btn("yes"), no = btn("no");
  assert.match(yes, /Oui, compter ce site/);
  assert.match(no, /Non merci/);
  const cls = (b) => /class="([^"]*)"/.exec(b)[1];
  const minH = (c) => c.split(/\s+/).find((x) => /^(max-sm:)?min-h-11$/.test(x));
  assert.ok(cls(yes).includes("min-h-11") && cls(no).includes("min-h-11"), "both are at least 44 px high");
  assert.equal(/py-2\.5/.test(cls(yes)), /py-2\.5/.test(cls(no)), "the same vertical padding");
  assert.ok(/border/.test(cls(no)) && !/underline/.test(cls(no)), "No has a visible border and is not an underlined link");
  assert.ok(/bg-accent|btnPrimary|text-white|bg-ink/.test(cls(yes)) || !cls(yes).includes("bg-surface"), "Yes is the accent button, not the plain one");
  void minH;
});

test("the card comes BELOW \"À régler\" (what needs fixing first) and above \"Mise en route\"", async () => {
  await resetSite();
  const html = await dashboard();
  const iTodo = html.indexOf('data-testid="todo"'), iCard = html.indexOf('data-testid="stats-question"'), iSetup = html.indexOf('data-testid="dash-setup"');
  assert.ok(iTodo > 0 && iCard > iTodo, "the card is after the \"To do\" block");
  assert.ok(iSetup < 0 || iCard < iSetup, "and before the \"Getting started\" list");
});

test("only the Administration is asked: an editor's dashboard has no question", async () => {
  await db.reset();
  await setSetting("i18n.default", "fr"); await setSetting("i18n.enabled", ["fr"]); await setSetting("setup.completed", true);
  owner = await prisma.user.create({ data: { email: "emma@example.org", name: "Emma", role: "owner", passwordHash: "x", locale: "fr" } });
  const editor = await prisma.user.create({ data: { email: "luc@example.org", name: "Luc", role: "editor", passwordHash: "x", locale: "fr" } });
  const { syncSystemAssignments } = await import("@/core/auth/roles");
  await syncSystemAssignments();
  as(editor);
  const mod = await import("../../src/app/admin/(panel)/page.tsx");
  const html = await renderAll(await mod.default({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }));
  assert.doesNotMatch(html, /data-testid="stats-question"/);
  assert.match(await dashboard(), /data-testid="stats-question"/, "the owner is asked");
});

test("who and how often are visible on the card, not hidden in the bubble: the title names Curiosa, the heading says every week, the bubble is only about stopping (FR and EN)", async () => {
  await resetSite();
  const html = await dashboard();
  const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  assert.ok(html.includes(fr["stats.card.title"]) && /Curiosa/.test(fr["stats.card.title"]), "the title names the recipient");
  const heading = html.slice(html.indexOf('data-testid="stats-question-heading"'));
  assert.ok(text(heading.slice(0, heading.indexOf("</h3>"))).includes("chaque semaine"), "the heading says it is weekly");
  for (const lang of ["fr", "en"]) {
    const d = JSON.parse(fs.readFileSync(`src/locales/${lang}.json`, "utf8"));
    assert.match(d["stats.card.title"], /Curiosa/, `${lang}: title names Curiosa`);
    assert.match(d["stats.preview.titleOff"] + d["stats.preview.titleOn"], lang === "fr" ? /chaque semaine.*chaque semaine/ : /every week.*every week/, `${lang}: both headings say weekly`);
    const help = d["stats.help"];
    assert.match(help, /12/, `${lang}: the 12 weeks`);
    assert.match(help, lang === "fr" ? /Désactiver arrête les envois et demande l'effacement/ : /Turning off stops sending and asks for erasure/, `${lang}: how to stop`);
    for (const sentence of help.split(/(?<=[.;])\s+/)) assert.ok(sentence.trim().split(/\s+/).length <= 20, `${lang}: "${sentence}" is short`);
    assert.ok(!/\bIP\b/.test(help) && !/\bcode\b/i.test(help) && !/anonym/i.test(help), `${lang}: no IP sentence, no "code" alone, never "anonymous"`);
    // the list of the data is on the card and in Settings, not repeated in the bubble (R33c)
    assert.ok(!/numéro|number|modules du catalogue|catalogue modules/i.test(help), `${lang}: the data list is not repeated in the bubble`);
  }
});

test("Settings › Statistics: the \"?\" bubble (about stopping and erasure) sits next to the switch, not next to the list of what is sent", async () => {
  await resetSite();
  as(owner);
  const mod = await import("../../src/app/admin/(panel)/settings/page.tsx");
  const html = await renderAll(await mod.default({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }));
  const row = html.slice(html.indexOf('data-testid="stats-switch-row"'));
  const rowEnd = row.indexOf('data-testid="stats-preview"');
  assert.ok(row.slice(0, rowEnd).includes("data-helptip"), "the bubble is in the switch row");
  const h3 = html.slice(html.indexOf("<h3", html.indexOf('data-testid="stats-card"')));
  assert.ok(!h3.slice(0, h3.indexOf("</h3>")).includes("data-helptip"), "the heading of the list has no bubble");
});

test("Settings › Statistics: the switch applies at once (no \"Save\" button) and its action turns sending on and off", async () => {
  await resetSite();
  as(owner);
  const mod = await import("../../src/app/admin/(panel)/settings/page.tsx");
  const html = await renderAll(await mod.default({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }));
  const card = html.slice(html.indexOf('data-testid="stats-card"'), html.indexOf('data-testid="stats-json"'));
  assert.ok(card.includes('data-testid="stats-switch"'), "immediate switch");
  assert.ok(!card.includes('type="submit"'), "no Save button in the card");
  const actions = await import("../../src/app/admin/(panel)/settings/stats-actions.ts");
  const on = await actions.setUsageStats(true);
  assert.ok(!on.ok && !on.error, "turning on adds no sentence");
  assert.equal((await (await import("../../src/core/usageStats.ts")).getStatsState()).enabled, true);
  const off = await actions.setUsageStats(false);
  assert.ok(off.ok);
  assert.equal((await (await import("../../src/core/usageStats.ts")).getStatsState()).enabled, false);
});
