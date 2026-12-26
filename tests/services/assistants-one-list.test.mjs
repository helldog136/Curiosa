// ADR 0013, plan "one page", part 2: the people who manage the assistants have ONE list (it replaces "By person" and "Who decides for each Maintenance assistant?") and each
// view of the area has its own address. NOTHING IS LOST AND NOBODY GETS MORE: the inventory of the four old tabs, person by person, was written on dev before the change
// (tests/fixtures/assistants-inventory.json) and is compared here with today's pages. Real pages, real gate, real server actions, real database.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";
import { signedIn } from "../helpers/approvalTable.mjs";
import { assistantsInventory, inventoryOf, NEW_VIEWS, OLD_TABS, open, WHO } from "../helpers/assistantsInventory.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const L = await import("@/core/services/mcp/assistantsLinks");
const { canOpen } = await import("@/core/adminAccess");
const { foldText, queryWords } = await import("@/core/adminkit/search");
const fixture = JSON.parse(fs.readFileSync("tests/fixtures/assistants-inventory.json", "utf8"));
const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
const MANAGERS = ["empty", "owner", "ownerAdvanced", "coordinator"];
const KINDS = ["headings", "links", "buttons", "fields", "columns", "texts", "tips"];

let now, ids, people;
before(async () => {
  now = await assistantsInventory(db);
  ids = Object.fromEntries((await db.prisma.apiToken.findMany()).map((r) => [r.name, r.id]));
  people = Object.fromEntries((await db.prisma.user.findMany()).map((u) => [u.name, u]));
});
after(() => { signedIn(null); return db.close(); });

const union = (views, kind) => new Set(Object.values(views).flatMap((v) => v[kind] ?? []));
const minus = (a, b) => [...a].filter((x) => !b.has(x)).sort();
/** What the page of an access draws, for the person who opens it. */
const sheet = async (id) => (await open("[id]/page.tsx", {}, { id })).html;
const as = async (name) => signedIn(await db.prisma.user.findUnique({ where: { id: people[name].id } }));
const rowsOf = (html) => html.split("<tr").slice(1).map((r) => `<tr${r.split("</tr>")[0]}</tr>`).filter((r) => r.includes('data-testid="assistant-row"'));
const rowOf = (html, name) => rowsOf(html).find((r) => r.includes(`font-medium">${name}<`));

test("who may not manage the assistants is sent away from every view, as before: same refusal at every address, no text of the page", () => {
  for (const who of ["admin", "editor", "oneRight", "holder"]) {
    for (const tab of OLD_TABS) assert.deepEqual(fixture[who][tab], { refused: "/admin?denied=1" });
    for (const view of Object.keys(NEW_VIEWS)) assert.deepEqual(now[who][view], { refused: "/admin?denied=1" }, `${who} ${view}`);
  }
  assert.deepEqual(Object.keys(fixture).sort(), ["empty", ...WHO].sort());
});

// Every difference of the inventory is written here, with where the thing is now. Anything else that disappears or appears fails.
const MOVED = {
  // the tabs have their own address, and the button of the banner says what it does (it promised a choice that the page never had)
  links: ["By person -> /admin/assistants?tab=owners", "Choose the owners -> /admin/assistants?tab=owners", "History -> /admin/assistants?tab=history", "Settings -> /admin/assistants",
    "Requests to approve 1 AI request waiting -> /admin/assistants?tab=requests", "Requests to approve -> /admin/assistants?tab=requests",
    "Open the Team page → -> /admin/users" /* the list itself is here; « Add an AI assistant » opens the same page */],
  // the choice is drawn on the page of each assistant (tested below); the counts of the pills follow the merged list; "Active 8" counted an ended connection
  buttons: ["Active 8", "Help: Changes to the site settings, menu and home page", "Help: Who decides for each Maintenance assistant?", "✓ Act without asking", "✓ Ask me first (recommended)", "✓ Let the AI act without asking",
    "Pause Connexion finie progress.working" /* an ended connection: the pause did nothing */, "Help: Asks first, Pause", "Help: Asks first, Veille" /* now "Help: No risky action, …": one message per row */],
  fields: ["Search an assistant" /* one search for the one list */],
  columns: ["Access" /* now "Assistant" */, "Level" /* written under the name */],
  headings: ["AI accesses by person", "All assistants" /* with its state */, "Your AI assistants are on the Team page",
    "Who decides for each Maintenance assistant? ? For each assistant that looks after the site, choose what happens when it wants to do something risky."],
  tips: ["This assistant has no risky action: this setting only matters if you allow one." /* now in the "?" of the pill, with the setting that would apply */],
  texts: ["AI accesses by person", "Access", "By person", "Choose the owners", "Level", "Open the Team page →", "Who decides for each Maintenance assistant?", "Your AI assistants are on the Team page",
    "No Maintenance assistant. Connect one: it will first only be able to look and diagnose.", "For each assistant that looks after the site, choose what happens when it wants to do something risky."],
};
const ADDED = {
  links: ["Add an AI assistant -> /admin/users#add-assistant", "Assistants -> /admin/assistants", "See which assistants ask first → -> /admin/assistants", "History -> /admin/assistants/history",
    "Requests to approve 1 AI request waiting -> /admin/assistants/requests", "Requests to approve -> /admin/assistants/requests", "See these accesses -> /admin/assistants?state=none", "Settings -> /admin/assistants/settings",
    // two accesses that the second list left out: their page already opened from the Team page, for the same people
    "View and adjust Connexion finie -> /admin/assistants/<fini>", "View and adjust Contenu seul -> /admin/assistants/<contenu>"],
};

test("inventory before / after: every link, button, field, column and text of the four tabs is still there or written as moved, for each person who manages the assistants", async () => {
  // the words of the choice itself are on the pages of the assistants, for the same person
  const sheets = {};
  for (const [who, name] of [["owner", "etoile_nord"], ["coordinator", "lune_douce"]]) {
    await as(name);
    sheets[who] = new Set();
    for (const { id } of await db.prisma.apiToken.findMany({ where: { revokedAt: null } })) for (const x of inventoryOf(await sheet(id)).texts) sheets[who].add(x);
  }
  for (const who of MANAGERS) for (const kind of KINDS) {
    const lost = minus(union(fixture[who], kind), union(now[who], kind)).filter((x) => !MOVED[kind].includes(x));
    assert.deepEqual(kind === "texts" ? lost.filter((x) => !sheets[who === "coordinator" ? who : "owner"].has(x) && ![...union(now[who], kind)].some((y) => y.endsWith(` ${x}`)) /* or at the end of a longer "?" */) : lost, [], `${who}: ${kind} lost`);
  }
  for (const who of MANAGERS) assert.deepEqual(minus(union(now[who], "links"), union(fixture[who], "links")).filter((x) => !ADDED.links.includes(x)), [], `${who}: a new link`);
});

test("inventory: what only the owner of the site had, only the owner has; no button that acts was gained", () => {
  const acts = (who) => [...union(now[who], "buttons")].filter((b) => !/^(Help: |More actions for |All|Everyone|Active|Paused|Stopped|Expired|No owner|Asks first|Acts without)/.test(b));
  for (const who of MANAGERS) assert.deepEqual(acts(who).filter((b) => !union(fixture[who], "buttons").has(b)), [], who);
  const reserved = ["Let personal accesses act without asking", "Lift the limits Lifting…", "Turn off Pouvoirs progress.working"];
  for (const b of reserved) { assert.ok(union(now.owner, "buttons").has(b), b); assert.ok(!union(now.coordinator, "buttons").has(b), `${b}: not for the coordinator`); }
});

test("the master switch is on every view, and so are the banners", () => {
  for (const view of Object.keys(NEW_VIEWS)) for (const who of ["owner", "coordinator"]) {
    assert.ok(now[who][view].buttons.includes("Pause all assistants progress.working"), `${who} ${view}`);
    assert.ok(now[who][view].headings.includes("Full powers"), `${who} ${view}`);
    assert.equal(now[who][view].texts.includes("See these accesses"), view !== "list", "the list shows them, the other views lead there");
  }
});

test("one list: every access that is not removed, once, of whatever kind, with its person, its level, what happens to its risky actions and its state", async () => {
  await as("etoile_nord");
  const { html } = await open("page.tsx");
  const rows = rowsOf(html);
  const live = await db.prisma.apiToken.findMany({ where: { revokedAt: null } });
  assert.equal(rows.length, live.length);
  assert.equal(rows.length, 11);
  assert.ok(!html.includes(">Jadis<"), "a removed access is not listed");
  const connection = live.find((r) => r.kind === "oauth" && r.name.startsWith("claude.ai")).name;
  const facts = (name) => { const r = rowOf(html, name); return [r.match(/data-mode="(\w+)"/)[1], r.match(/data-live-state="(\w+)[ "]/)[1], r.match(/data-risky="(\w+)"/)[1] === "false", /data-testid="assistant-pause"/.test(r)]; };
  assert.deepEqual(facts("Matin"), ["human", "active", false, true]);
  assert.deepEqual(facts("Atelier"), ["direct", "active", false, true]);
  assert.deepEqual(facts("Nuit"), ["direct", "active", false, true]);
  assert.deepEqual(facts("Pouvoirs"), ["human", "active", false, true]);
  assert.deepEqual(facts("Seul"), ["human", "none", false, false], "no owner: no pause, as before");
  assert.deepEqual(facts(connection), ["human", "active", false, true]);
  assert.deepEqual(facts("Connexion finie"), ["human", "ended", false, false], "an ended connection says so, and offers no pause: it would do nothing");
  assert.deepEqual(facts("Pause"), ["human", "paused", true, false], "its person holds no right on the site: nothing risky to allow");
  assert.deepEqual(facts("Perdu"), ["human", "stopped", false, false]);
  assert.deepEqual(facts("Veille"), ["human", "active", true, true], "upkeep, reading only: nothing risky");
  assert.match(rowOf(html, "Contenu seul"), /Look and prepare/);
  assert.match(rowOf(html, "Atelier"), /lune_douce@example\.org/);
  // R16, R37: the same two things on every row, the rest in the menu; no control changes the setting or the owner here
  for (const r of rows) { assert.match(r, /data-testid="assistant-open"/); assert.match(r, /Remove the access/); assert.doesNotMatch(r, /role="radio|<select/); }
  assert.equal((html.match(/<table/g) ?? []).length, 1, "R30: one table");
});

test("one message about risky actions per row: an access with none says so, in a neutral tone, whatever its setting; the orange pill, its filter and the search are for those that do act", async () => {
  const S = await import("@/core/maintenance/settings");
  await S.setApprovalMode(ids.Veille, "direct");
  try {
    await as("etoile_nord");
    const { html } = await open("page.tsx");
    const pillsOf = (name) => rowOf(html, name).match(/data-testid="assistant-approval"[^]*?<\/td>/)[0];
    const quiet = pillsOf("Veille");
    assert.match(quiet, /data-mode="direct"/);
    assert.deepEqual([...quiet.matchAll(/data-pill-glyph="(\w+)"/g)].map((m) => m[1]), ["neutral"], "one pill, neutral");
    assert.match(quiet, /No risky action/);
    assert.match(quiet, /role="tooltip"[^>]*>If you allow one, the setting “Acts without asking” will apply\./, "the setting is not hidden: the ? says it");
    assert.match(rowOf(html, "Veille"), /data-live-state="active"/);
    assert.match(pillsOf("Nuit"), /data-pill-glyph="warn"[^]*Acts without asking/);
    for (const r of rowsOf(html)) assert.equal((r.match(/data-testid="assistant-mode"/g) ?? []).length, 1);
    assert.match(html, /Acts without asking<span[^>]*>2</, "the filter counts the two that act");
  } finally { await S.setApprovalMode(ids.Veille, "human"); }
});

test("\"no risky action\" is never said of an access that can do something which may go without a person: every such action counts as risky", async () => {
  const { LEVEL3 } = await import("@/core/maintenance/level3Registry");
  const { toolOfAction } = await import("@/core/services/mcp/coreTools");
  const { dangerousUnderFullPowers } = await import("@/core/services/mcp/access");
  const { listMcpToolCatalogue } = await import("@/core/platform");
  const names = new Set(LEVEL3.flatMap((d) => [toolOfAction(d.name), d.name, `maintenance_${d.name}`]));
  const asked = (await listMcpToolCatalogue()).filter((x) => names.has(x.name));
  assert.ok(asked.length >= 12, `${asked.length} tools`);
  assert.deepEqual(asked.filter((x) => !dangerousUnderFullPowers(x)).map((x) => x.name), []);
});

test("the choice \"ask me first / act without asking\" is on the page of each assistant, for exactly the people who had it in the list", async () => {
  const V = await import("@/core/personalAi/approvalView");
  for (const who of ["etoile_nord", "lune_douce"]) {
    await as(who);
    const words = new Set();
    for (const row of await db.prisma.apiToken.findMany({ where: { revokedAt: null } })) {
      const { control } = await V.approvalView(people[who].id, row);
      const html = await sheet(row.id);
      const card = html.match(/<section[^>]*data-testid="maintenance-approval"[^]*?<\/section>/)[0];
      assert.equal(/role="radiogroup"/.test(card), control !== "read", `${who} ${row.name}`);
      for (const b of inventoryOf(card).texts) words.add(b);
    }
    for (const w of ["Act without asking", "Ask me first (recommended)", "Let the AI act without asking"]) assert.ok(words.has(w), `${who}: ${w}`);
  }
});

test("live search (R15) finds a row by everything it shows, whatever the case and the accents; the pills filter by state (« acts without asking » beside) and by person", async () => {
  await as("etoile_nord");
  const { html } = await open("page.tsx");
  assert.match(html, /data-live-search="assistants"/);
  const found = (q) => rowsOf(html).filter((r) => { const hay = foldText(r.match(/data-search="([^"]*)"/)[1]); return queryWords(q).every((w) => hay.includes(w)); }).map((r) => r.match(/font-medium">([^<]+)</)[1]).sort();
  assert.deepEqual(found("ATELIER"), ["Atelier"]);
  assert.deepEqual(found("lune_douce"), ["Atelier", "Connexion finie"]);
  assert.deepEqual(found("brume_claire@example"), ["Pause"]);
  assert.deepEqual(found("acts without"), ["Atelier", "Nuit"]);
  assert.deepEqual(found("no risky"), found("no risky action"));
  assert.ok(found("no risky").includes("Veille"));
  assert.deepEqual(found("expired"), ["Connexion finie"]);
  assert.deepEqual(found("stopped"), ["Perdu"]);
  assert.deepEqual(found("site upkeep nuit"), ["Nuit"]);
  assert.deepEqual(found("jadis"), []);
  for (const key of ["state", "owner"]) assert.match(html, new RegExp(`data-live-pills="${key}"`));
  assert.equal(rowsOf(html).filter((r) => r.match(/data-live-state="([^"]*)"/)[1].split(" ").includes("direct")).length, 2);
  // the link of the banner opens the list on the accesses without an owner; an unknown state filters nothing
  const pressed = async (query) => (await open("page.tsx", query)).html.match(/<button[^>]*aria-pressed="true"[^>]*>([^<]*)/g).map((b) => b.split(">")[1]);
  assert.deepEqual(await pressed({ state: "none" }), ["No owner", "Everyone"]);
  assert.deepEqual(await pressed({ state: "<b>" }), ["All", "Everyone"]);
});

test("every old address arrives on a page that opens, with the useful parameters; the fragment stays with the browser", async () => {
  const moves = [
    [{ tab: "owners" }, "/admin/assistants"], [{ tab: "access" }, "/admin/assistants/settings"], [{ tab: "history" }, "/admin/assistants/history"], [{ tab: "requests" }, "/admin/assistants/requests"],
    ...L.REQUEST_NOTICES.map((notice) => [{ tab: "requests", notice }, `/admin/assistants/requests?notice=${notice}`]),
    [{ tab: "requests", notice: "<script>" }, "/admin/assistants/requests"], [{ tab: ["requests", "access"], notice: ["busy", "x"] }, "/admin/assistants/requests?notice=busy"],
    [{ tab: "nothing" }, "/admin/assistants"], [{ tab: "constructor" }, "/admin/assistants"], [{ tab: "" }, "/admin/assistants"],
    [{ profile: "maintenance" }, "/admin/users?assistant=maintenance#add-assistant"], [{ tab: "access", profile: "maintenance" }, "/admin/users?assistant=maintenance#add-assistant"],
    [{ tab: "owners", profile: "maintenance" }, "/admin/assistants"],
  ];
  const views = Object.fromEntries(Object.entries(NEW_VIEWS).map(([v, f]) => [L.assistantsTabHref(v), f]));
  for (const [query, to] of moves) {
    await as("etoile_nord");
    assert.deepEqual(await open("page.tsx", query), { to }, JSON.stringify(query));
    if (to.startsWith("/admin/users")) continue;
    const [path, search] = to.split("?");
    const page = await open(views[path], Object.fromEntries(new URLSearchParams(search)));
    assert.ok(page.html, `${to} opens (no second redirection, no loop)`);
    assert.equal(page.html.includes('data-testid="ai-notice"'), !!search, to);
    // the gate comes first: somebody who may not open the page learns nothing from an old address
    await as("camille");
    assert.deepEqual(await open("page.tsx", query), { to: "/admin?denied=1" });
  }
  for (const query of [{}, { state: "paused" }, { notice: "busy" }]) assert.equal(L.oldTabTarget(query), null, "today's address: nothing to redirect");
  await as("etoile_nord");
  assert.match((await open("requests/page.tsx")).html, /<p id="act-alone"[^>]*><a href="\/admin\/assistants"/, "an old link to the switch (?tab=requests#act-alone) lands on the way to it");
  assert.match((await open("page.tsx")).html, /id="act-alone"[^]*data-testid="act-alone-switch"/);
});

test("access table: each view opens for the same people as the page did", () => {
  const person = (level, rights) => ({ id: "x", email: "x", name: "x", level, roles: [], rights: new Set(rights), locale: null, advanced: false, totp: false, passkeys: 0, twoFactor: false, needsTwoFactor: false, mustChangePassword: false });
  for (const view of L.ASSISTANT_TABS) {
    const href = L.assistantsTabHref(view);
    assert.equal(canOpen(person("coordinator", ["core:mcp.tokens"]), href), true, href);
    assert.equal(canOpen(person("admin", ["core:entries.edit"]), href), false, href);
    assert.equal(canOpen(person("editor", ["core:ai.personal"]), href), false, href);
  }
});

test("the badge of the menu starts again only when the requests or the history are seen, never when the list or the settings open", async () => {
  const S = await import("@/core/maintenance/settings");
  await as("etoile_nord");
  for (const [view, file] of Object.entries(NEW_VIEWS)) {
    await S.markSeen(1);
    await open(file);
    assert.equal((await S.getSeenAt()) !== 1, view === "requests" || view === "history", view);
  }
});

test("pause, from the menu of a row: the same rule and journal line as before, an answer in words, a refusal for anyone else", async () => {
  const { pauseAccessAction } = await import("../../src/app/admin/(panel)/assistants/actions.ts");
  const paused = async () => !!(await db.prisma.apiToken.findUnique({ where: { id: ids.Matin } })).pausedAt;
  for (const who of ["camille", "nuage_clair", "vent_leger", "brume_claire"]) { await as(who); await assert.rejects(async () => pauseAccessAction(ids.Matin), /NEXT_REDIRECT/); assert.equal(await paused(), false, who); }
  await as("lune_douce");
  assert.deepEqual(await pauseAccessAction(ids.Seul), { error: en["myai.error.missing"] }, "an access without an owner cannot be paused, and says so");
  assert.deepEqual(await pauseAccessAction(ids.Matin), { ok: "Paused" });
  assert.equal(await paused(), true);
  assert.equal(await db.prisma.auditLog.count({ where: { action: "mcp.personal.pause", target: "Matin" } }), 1);
});

// ── real Chromium, with the CSS of the core ──
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }

test("real browser: a name is read in full (two lines when it needs them), and a longer one keeps its full text in the title; at 1024 and 390 px, nothing scrolls sideways", { skip: pw ? false : "Chromium or playwright not found: real render not tried", timeout: 180000 }, async () => {
  const names = { Matin: "Claude du matin", Nuit: "Entretien de nuit", Seul: "Atelier sans attache", Veille: "Perplexity veille" };
  for (const [from, name] of Object.entries(names)) await db.prisma.apiToken.update({ where: { id: ids[from] }, data: { name } });
  await as("etoile_nord");
  const { html } = await open("page.tsx");
  const table = html.match(/<table[^]*?<\/table>/)[0];
  const css = await (await import("../../testsupport/skins/bench/corecss.mjs")).coreCss();
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    // the room the table really has: 638 px beside the side menu at 1024, 298 px on a phone
    for (const [width, room] of [[1024, 638], [390, 298]]) {
      const p = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
      await p.setContent(`<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><style>${css}</style></head><body><main style="width:${room}px">${table}</main></body></html>`);
      const seen = await p.evaluate(() => [...document.querySelectorAll('[data-testid="assistant-row"]')].map((r) => {
        const e = r.querySelector(".font-medium");
        return { name: e.textContent, cut: e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1, lines: Math.round(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)), title: e.closest("td").title };
      }));
      assert.equal(seen.length, 11);
      for (const s of seen) { assert.equal(s.title, s.name, `${width}: full name in the title`); assert.ok(s.lines <= 2, `${width} ${s.name}: ${s.lines} lines`); }
      for (const name of Object.values(names)) assert.equal(seen.find((s) => s.name === name).cut, false, `${width}: « ${name} » is read in full`);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${width}: no sideways scroll`);
      await p.context().close();
    }
  } finally { await browser.close(); }
});
