// T-022, part 3 of OAuth for AI assistants: what the person sees. The switch card (off by default, owner only, not shown as usable without an https address), the
// approval screen (each level described, the deciding sentence next to the button, the "you approve" pill for every level, a replaced request said plainly), the
// connections in the same lists as the keys (a written pill, the assistant from the allow-list, the level, the end date, a removal that says what is lost), the
// journal lines in plain words, and the guide. Real database, real components rendered to HTML. Keys are proven unchanged here and in oauth-existing-access.test.mjs.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import React from "react";
import { renderToStaticMarkup, renderToReadableStream } from "react-dom/server";
import bcrypt from "bcryptjs";
import { useTestDb } from "../helpers/db.mjs";

const db = await useTestDb();
const SITE = "https://site.example";
process.env.SITE_URL = SITE;
const { makeTranslator } = await import("@/core/i18n/dictionary");
const S = await import("@/core/services/mcp/oauthSwitch");
const { ApprovalView } = await import("../../src/app/admin/(panel)/account/connect/ApprovalView.tsx");

const PASSWORD = "correct horse battery staple";
const HASH = await bcrypt.hash(PASSWORD, 4);
const en = makeTranslator("en", "en");
const fr = makeTranslator("fr", "fr");
const noop = async () => null;
const H = await import("@/core/oauth/http");
const F = await import("@/core/oauth/flow");
const T = await import("@/core/services/mcp/tokens");
const P = await import("@/core/personalAi/service");
const RQ = await import("@/core/maintenance/requests");
const { handleMcpRequest } = await import("@/core/services/mcp/server");
const { resetOAuthLimits } = await import("@/core/oauth/limits");
const { MyAccessesCard } = await import("../../src/app/admin/(panel)/account/MyAccessesCard.tsx");
const { assistantMembers } = await import("../../src/app/admin/(panel)/users/assistantMembers.tsx");
const crypto = await import("node:crypto");
const { JournalView } = await import("../../src/components/admin/JournalView.tsx");
const { revokeSessions } = await import("@/core/auth/sessions");
const { OAuthSwitch } = await import("../../src/app/admin/(panel)/assistants/OAuthSwitch.tsx");
const { ConnectAssistantCard, ConnectAssistantContent } = await import("../../src/app/admin/(panel)/account/ConnectAssistantCard.tsx");
const { setSetting } = await import("@/core/settings");
const { McpConnectGuide, GUIDE_KEYS } = await import("../../src/components/admin/McpConnectGuide.tsx");

const LOOP = "http://127.0.0.1:43123/callback";
const HOST = { host: "site.example", "x-forwarded-for": "203.0.113.7" };
const RESOURCE = `${SITE}/api/mcp`;
const sv = async (u) => (await db.prisma.user.findUnique({ where: { id: u.id } })).sessionVersion;
const pkce = () => { const verifier = crypto.randomBytes(32).toString("base64url"); return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") }; };
const tools = async () => [{ name: "lire", title: "Lire", description: "d", readOnly: true, default: true, destructive: false, requires: { none: true }, input: { type: "object", properties: {} }, source: "core", call: async () => ({ ok: 1 }) }];
const mcp = (headers = {}) => handleMcpRequest(new Request("http://127.0.0.1:3000/api/mcp", { method: "POST", headers: { "content-type": "application/json", host: "site.example", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }), tools);


async function renderAsync(element) {
  const stream = await renderToReadableStream(element);
  await stream.allReady;
  return await new Response(stream).text();
}
const esc = (s) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

beforeEach(async () => {
  await db.reset();
  process.env.SITE_URL = SITE;
});
after(() => db.close());

const person = (email = "camille@example.org", role = "owner", name = "Camille") => db.prisma.user.create({ data: { email, name, role, passwordHash: HASH } });

/* ───────────── The approval screen (consent review, note §21) ───────────── */

const VIEW = { requestId: "req1", identity: "claude.ai", clientName: "Claude", destinationHost: "claude.ai", ageSeconds: 12, replaced: 0, levels: ["read", "assistant", "maintenance"], csrf: "c", firstTime: true };

test("approval screen: each level says what it allows in its own \"?\", read is preselected, never a tool list", () => {
  for (const [t, lang] of [[en, "en"], [fr, "fr"]]) {
    const html = renderToStaticMarkup(React.createElement(ApprovalView, { t, view: VIEW, personName: "Camille", approve: noop, refuse: noop }));
    for (const level of ["read", "assistant", "maintenance"]) {
      const tip = t(`connect.level.${level}`);
      assert.ok(tip && tip !== `connect.level.${level}`, `${lang}: ${level} is described`);
      assert.ok(text(html).includes(tip) || html.includes(tip.replace(/'/g, "&#x27;")), `${lang}: the description of ${level} is in the page (its bubble)`);
    }
    assert.equal((html.match(/data-segmented-tip=""/g) ?? []).length, 3, `${lang}: one "?" per level, none for the lifetime`);
    assert.match(html, /<input type="radio"[^>]*name="level"[^>]*checked=""[^>]*value="read"/, "read preselected (C1)");
    assert.ok(!/name="tool/.test(html), "never tool by tool");
  }
  assert.match(en("connect.level.maintenance"), /Changes nothing/); assert.ok(!/install|remove|publish/i.test(en("connect.level.maintenance") + fr("connect.level.maintenance")), "the maintenance level only looks and diagnoses");
});

test("approval screen: the deciding sentence is written next to the button, not hidden in a bubble", () => {
  const html = renderToStaticMarkup(React.createElement(ApprovalView, { t: fr, view: VIEW, personName: "Camille", approve: noop, refuse: noop }));
  const warning = html.indexOf('data-testid="connect-warning"');
  const allow = html.indexOf(esc(fr("connect.approve.allow")));
  assert.ok(warning > 0 && allow > warning, "the sentence comes right before the allow button, inside its form");
  assert.ok(!html.slice(warning, allow).includes("<form"), "same form as the button");
  assert.ok(text(html.slice(warning, allow)).includes("N'autorisez que si vous venez de lancer la connexion"), "written in clear");
  const h2 = html.slice(html.indexOf('data-testid="connect-identity"'), html.indexOf("</h2>"));
  assert.ok(!h2.includes("button"), "no bubble on the assistant's name any more");
});

test("approval screen: the pill \"some actions wait for your approval\" is shown only when a level that asks is offered, with what asks", () => {
  const none = renderToStaticMarkup(React.createElement(ApprovalView, { t: en, view: { ...VIEW, levels: ["read", "maintenance"] }, personName: "Camille", approve: noop, refuse: noop }));
  assert.ok(!none.includes("connect-human"), "read and maintenance only look: nothing waits for approval");
  for (const levels of [["read", "assistant"], ["read", "assistant", "maintenance"]]) {
    const html = renderToStaticMarkup(React.createElement(ApprovalView, { t: en, view: { ...VIEW, levels }, personName: "Camille", approve: noop, refuse: noop }));
    assert.ok(html.includes('data-testid="connect-human"') && html.includes("Some actions wait for your approval"), `pill with ${levels.join(",")}`);
    assert.ok(html.includes(en("connect.approve.humanTip").replace(/'/g, "&#x27;")) || text(html).includes(en("connect.approve.humanTip")));
  }
});

test("approval screen: a replaced request says what happened, with no instruction; the age turns into minutes after two minutes", () => {
  const html = renderToStaticMarkup(React.createElement(ApprovalView, { t: fr, view: { ...VIEW, replaced: 1, ageSeconds: 540 }, personName: "Camille", approve: noop, refuse: noop }));
  assert.match(html, /data-testid="connect-replaced"/);
  assert.equal(fr("connect.approve.replaced"), "Une autre demande est arrivée et remplace la précédente.");
  assert.equal(en("connect.approve.replaced"), "Another request has arrived and replaces the previous one.");
  for (const t of [fr, en]) assert.ok(!/refus|ouvr|relanc|open|start|try/i.test(t("connect.approve.replaced")), "no instruction");
  assert.ok(text(html).includes("il y a 9 min"), "540 s is written in minutes");
  const fresh = renderToStaticMarkup(React.createElement(ApprovalView, { t: en, view: VIEW, personName: "Camille", approve: noop, refuse: noop }));
  assert.ok(!fresh.includes("connect-replaced") && text(fresh).includes("12 s ago"));
});

/* ───────────── The connections in the lists of accesses ───────────── */

/** The whole path of part 2, as the tests of part 2 do it: arm, authorize, approve, exchange the code. */
async function connect(user, { level, days } = {}) {
  resetOAuthLimits();
  await S.setOAuthEnabled(true);
  const reg = await H.registerEndpoint(new Request("http://127.0.0.1:3000/api/oauth/register", { method: "POST", headers: { "content-type": "application/json", ...HOST }, body: JSON.stringify({ redirect_uris: [LOOP], client_name: "Claude Code", grant_types: ["authorization_code", "refresh_token"] }) }));
  const clientId = (await reg.json()).client_id;
  const armed = await F.armWindow({ userId: user.id, sessionVersion: await sv(user), identity: "loopback", password: PASSWORD });
  assert.ok(armed.ok);
  const { verifier, challenge } = pkce();
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: LOOP, code_challenge: challenge, code_challenge_method: "S256", state: "s", resource: RESOURCE });
  const r = await H.authorizeEndpoint(new Request(`http://127.0.0.1:3000/api/oauth/authorize?${q}`, { headers: { ...HOST, cookie: `${F.ARM_COOKIE}=${armed.cookie}` } }));
  const req = new URL(r.headers.get("location")).searchParams.get("req");
  const pending = await F.pendingApproval({ userId: user.id, sessionVersion: await sv(user), cookie: armed.cookie, requestId: req });
  const d = await F.decideRequest({ userId: user.id, sessionVersion: await sv(user), cookie: armed.cookie, requestId: req, csrf: pending.view.csrf, allow: true, level, days });
  assert.ok(d.ok);
  const code = new URL(d.redirect).searchParams.get("code");
  const tr = await H.tokenEndpoint(new Request("http://127.0.0.1:3000/api/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...HOST }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: LOOP, client_id: clientId, code_verifier: verifier, resource: RESOURCE }).toString() }));
  assert.equal(tr.status, 200);
  const row = await db.prisma.apiToken.findFirst({ where: { kind: "oauth", ownerId: user.id }, orderBy: { createdAt: "desc" } });
  return { tokens: await tr.json(), row };
}

test("Mon compte: a key and a connection in the SAME list; the connection has its written pill, its assistant (allow-list), its level and its end; the key row is unchanged", async () => {
  const u = await person();
  const key = await P.createPersonalAccess(u.id, { password: PASSWORD, name: "Claude Code", level: "read" });
  const before = await renderAsync(React.createElement(MyAccessesCard, { t: en, userId: u.id, locale: "en" }));
  const { row } = await connect(u, { level: "assistant", days: "30" });
  const html = await renderAsync(React.createElement(MyAccessesCard, { t: en, userId: u.id, locale: "en" }));
  const rows = html.match(/<li[^>]*data-testid="my-access-row"[^]*?<\/li>/g) ?? [];
  assert.equal(rows.length, 2, "one list for both");
  const [k, c] = [rows.find((r) => r.includes('data-kind="key"')), rows.find((r) => r.includes('data-kind="connection"'))];
  assert.ok(k && c);
  // the key: exactly as before the connection existed
  const ids = (h) => h.replace(/_R_[A-Za-z0-9]+_/g, "_R_");   // React's generated ids depend on the position in the tree
  assert.equal(ids(k), ids((before.match(/<li[^>]*data-testid="my-access-row"[^]*?<\/li>/g) ?? [])[0]), "the key row renders the same, byte for byte (but React's ids)");
  assert.ok(text(k).includes("Claude Code") && !k.includes("my-access-connection") && !k.includes("my-access-ends"));
  // the connection
  assert.match(c, /data-testid="my-access-connection"[^>]*>Without an access code</);
  assert.ok(text(c).includes("A program on this computer"), "the assistant as the allow-list recognised it, never the name the application sent");
  assert.ok(!text(c).includes("Claude Code"), "the client's own name is not the title");
  assert.ok(c.includes(row.name), "the row name stays in the tooltip, for the journal");
  assert.match(c, /data-testid="my-access-level"[^>]*>Look and prepare</);
  const grant = await db.prisma.oAuthGrant.findFirst({ where: { apiTokenId: row.id } });
  assert.ok(c.includes(`dateTime="${grant.absoluteExpiresAt.toISOString()}"`) || c.includes(`datetime="${grant.absoluteExpiresAt.toISOString()}"`), "the end at the latest");
  assert.match(text(c), /Ends on .+ at the latest/);
  assert.ok(c.includes("Remove the connection"), "its own removal, named");
  // live search above the list (R15), present as soon as there is a row
  assert.equal((html.match(/data-testid="live-search"/g) ?? []).length, 1);
  assert.ok(html.indexOf('data-testid="live-search"') < html.indexOf('data-testid="my-access-list"'));
  assert.match(c, /data-search="[^"]*without an access code[^"]*"/i);
  // French: the same words as the glossary
  const htmlFr = await renderAsync(React.createElement(MyAccessesCard, { t: fr, userId: u.id, locale: "fr" }));
  assert.ok(text(htmlFr).includes("Sans code d'accès") && text(htmlFr).includes("Un programme sur cet ordinateur") && /Fin au plus tard le \d+ \S+ \d{4}/.test(text(htmlFr)));
  assert.ok(key.ok);
});

test("removing a connection: the grant, its tokens and its pending requests go; /api/mcp answers 401; the key keeps working; the confirmation says what is lost", async () => {
  const u = await person();
  const key = await P.createPersonalAccess(u.id, { password: PASSWORD, name: "Claude Code", level: "read" });
  const { tokens, row } = await connect(u, { level: "maintenance" });
  assert.equal((await mcp({ authorization: `Bearer ${tokens.access_token}` })).status, 200);
  await RQ.createRequest({ action: "module_update", plan: { module: "m1", from: "1.0.0", to: "1.0.1" }, tokenId: row.id, tokenName: row.name, ownerId: u.id });
  await RQ.createRequest({ action: "module_update", plan: { module: "m2", from: "1.0.0", to: "1.0.1" }, tokenId: key.id, tokenName: key.name, ownerId: u.id });
  const r = await P.revokeOwnPersonalAccess(u.id, row.id);   // what "Remove the connection" calls (removeMyAccessAction)
  assert.ok(r.ok);
  assert.ok((await db.prisma.apiToken.findUnique({ where: { id: row.id } })).revokedAt);
  assert.ok((await db.prisma.oAuthGrant.findFirst({ where: { apiTokenId: row.id } })).revokedAt, "grant");
  assert.equal(await db.prisma.oAuthAccessToken.count({ where: { apiTokenId: row.id, revokedAt: null } }), 0, "access tokens");
  assert.equal(await db.prisma.oAuthRefreshToken.count({ where: { revokedAt: null } }), 0, "refresh tokens");
  const reqs = await RQ.listRequests();
  assert.equal(reqs.find((q) => q.tokenId === row.id).status, "expired", "its pending request");
  assert.equal(reqs.find((q) => q.tokenId === key.id).status, "pending", "the key's request is untouched");
  assert.equal((await mcp({ authorization: `Bearer ${tokens.access_token}` })).status, 401);
  assert.equal((await mcp({ authorization: `Bearer ${key.code}` })).status, 200, "the key keeps working");
  const html = await renderAsync(React.createElement(MyAccessesCard, { t: en, userId: u.id, locale: "en" }));
  assert.equal((html.match(/data-testid="my-access-row"/g) ?? []).length, 1, "the removed connection is gone from the list");
  // what is lost, said before removing (FR and EN, same variable)
  assert.equal(fr("myai.oauth.removeConfirm", { name: "claude.ai" }), "Retirer la connexion « claude.ai » ? L'assistant est déconnecté aussitôt et ses demandes en attente expirent. Pour le reconnecter, il faudra l'autoriser de nouveau.");
  assert.match(en("myai.oauth.removeConfirm", { name: "claude.ai" }), /disconnected at once and its pending requests expire/);
  const src = fs.readFileSync("src/components/admin/MyAccesses.tsx", "utf8");
  assert.match(src, /message=\{c \? c\.removeConfirm : labels\.removeConfirm\.replace\("\{name\}", row\.name\)\}/, "the connection's own message; a key keeps its own");
});

test("a connection that can no longer be used (past its end) leaves the person's list and joins the stopped accesses of the Team list", async () => {
  const u = await person();
  await P.createPersonalAccess(u.id, { password: PASSWORD, name: "Claude Code", level: "read" });
  const { row } = await connect(u);
  assert.equal((await P.ownAccessStates(u.id)).length, 2);
  assert.ok((await P.ownAccessStates(u.id)).find((a) => a.id === row.id).connection.identity === "loopback");
  await db.prisma.oAuthGrant.updateMany({ where: { apiTokenId: row.id }, data: { absoluteExpiresAt: new Date(Date.now() - 1000) } });
  const left = await P.ownAccessStates(u.id);
  assert.deepEqual(left.map((a) => a.name), ["Claude Code"], "the key stays, the ended connection goes");
  const team = await assistantMembers({ t: en, locale: "en", canHistory: true });
  assert.equal(team.rows.length, 1);
  assert.ok(team.stopped.some((s) => s.id === row.id), "listed with the stopped accesses");
});

test("Team list: a connection shows the written pill, the end, and its removal says what is lost; a key row is unchanged; the search covers it", async () => {
  const u = await person();
  await P.createPersonalAccess(u.id, { password: PASSWORD, name: "Claude Code", level: "read" });
  const { row } = await connect(u);
  const team = await assistantMembers({ t: fr, locale: "fr", canHistory: true });
  const cRow = team.rows.find((r) => r.key === `ai:${row.id}`);
  const kRow = team.rows.find((r) => r.key !== `ai:${row.id}`);
  const cell = (r, k) => renderToStaticMarkup(React.createElement(React.Fragment, null, r.cells[k]));
  assert.match(cell(cRow, "type"), /data-testid="assistant-connection"[^>]*>Sans code d&#x27;accès</);
  assert.match(text(cell(cRow, "person")), /Fin au plus tard le/);
  assert.ok(!cell(kRow, "type").includes("assistant-connection") && !cell(kRow, "person").includes("assistant-ends"));
  assert.ok(cRow.search.includes("Sans code d'accès") && cRow.search.includes("Un programme sur cet ordinateur"));
  const actions = renderToStaticMarkup(React.createElement(React.Fragment, null, cRow.actions));
  assert.ok(text(actions).includes("Retirer la connexion"));
  assert.ok(text(renderToStaticMarkup(React.createElement(React.Fragment, null, kRow.actions))).includes("Retirer l'accès"), "a key keeps its words");
});

/* ───────────── The journal ───────────── */

test("journal: the lines of a connection read in plain words, in the reader's language: \"assistant X, pour <personne>\", the level and the end, why it was removed", async () => {
  const u = await person();
  const { row } = await connect(u, { level: "assistant", days: "30" });
  await P.revokeOwnPersonalAccess(u.id, row.id);
  await connect(u);
  await revokeSessions(u.id);   // sign out everywhere: the connection is revoked (lifecycle.ts)
  const html = await renderAsync(React.createElement(JournalView, { t: fr, locale: "fr", defaultLocale: "fr", advanced: false, sp: {}, path: "/admin/audit" }));
  const plain = text(html);
  assert.ok(plain.includes("Connexion d'un assistant ouverte pour 10 minutes"), "the sentence");
  assert.ok(plain.includes("assistant Un programme sur cet ordinateur, pour Camille"), "who, in French, from the allow-list and the row");
  assert.ok(plain.includes("Lire et préparer, fin dans 30 jours"), "level and end");
  assert.ok(plain.includes("Assistant connecté") && plain.includes("Connexion d'un assistant approuvée"));
  assert.ok(plain.includes("sessions fermées ou mot de passe changé"), "why it was removed");
  for (const english of ["for Camille", "connected (level", "connection window", "access removed", "sessions cut"]) assert.ok(!plain.includes(english), `no English left: ${english}`);
  const htmlEn = text(await renderAsync(React.createElement(JournalView, { t: en, locale: "en", defaultLocale: "en", advanced: false, sp: {}, path: "/admin/audit" })));
  assert.ok(htmlEn.includes("assistant A program on this computer, for Camille") && htmlEn.includes("Look and prepare, ends in 30 days"));
  // a line written by another version keeps its words
  const { describeOAuthTarget } = await import("@/core/journal/oauthTarget");
  assert.equal(describeOAuthTarget(fr, "oauth.revoke", "something else"), "something else");
  assert.equal(describeOAuthTarget(fr, "oauth.reset", "switched off by etoile_nord@example.org; 2 accesses removed, 1 application forgotten"), "par etoile_nord@example.org ; accès retirés : 2 ; assistants supprimés : 1");
  assert.equal(describeOAuthTarget(fr, "oauth.limit", "token requests: limit per address reached"), "demandes de connexion depuis une même adresse");
  assert.equal(describeOAuthTarget(en, "oauth.client.register", 'loopback: "Claude Code"'), 'A program on this computer · "Claude Code"');
});

/* ───────────── The guide ───────────── */

test("guide (FR and EN): with the connection on, claude.ai and ChatGPT connect without an access code from My account; Claude Code and current accesses keep their code; off, the guide is as before", () => {
  for (const [t, words] of [[fr, ["claude.ai et ChatGPT", "sans code d'accès", "Connecter un assistant", "Ouvrir Mon compte", "Claude Code et vos accès actuels gardent leur code d'accès."]], [en, ["claude.ai and ChatGPT", "without an access code", "Connect an assistant", "Open My account", "Claude Code and your current accesses keep their access code."]]]) {
    const texts = Object.fromEntries(GUIDE_KEYS.map((k) => [k, t(k)]));
    const on = renderToStaticMarkup(React.createElement(McpConnectGuide, { texts, baseUrl: SITE, oauth: { accountHref: "/admin/account#connect-assistant" } }));
    for (const w of words) assert.ok(text(on).includes(w), w);
    assert.match(on, /href="\/admin\/account#connect-assistant"/);
    assert.ok(!on.includes("mcp-guide-claude-none"), "no 'a new access has no secret address' when claude.ai has a better way");
    assert.ok(on.includes(`claude mcp add --transport http curiosa ${SITE}/api/mcp --header &quot;Authorization: Bearer`), "Claude Code keeps the key command");
    const off = renderToStaticMarkup(React.createElement(McpConnectGuide, { texts, baseUrl: SITE }));
    assert.ok(!off.includes("mcp-guide-oauth") && !off.includes("mcp-guide-keep") && off.includes("mcp-guide-claude"), "off: the guide of before");
    assert.ok(!/oauth/i.test(text(on)), "the word is never shown");
  }
  const tab = fs.readFileSync("src/app/admin/(panel)/assistants/AccessTab.tsx", "utf8");
  assert.match(tab, /const oauthOn = OAUTH_CARD_READY && \(await isOAuthOn\(\)\);/, "only when on AND usable (https address, assistants not paused)");
});

/* ───────────── The switch card and the "Connect an assistant" button ───────────── */

test("switch card (owner): off by default with one password field and one button; on: one button to turn it off; without an https address: the reason, no button", async () => {
  const off = await renderAsync(React.createElement(OAuthSwitch, { t: fr }));
  assert.match(off, /data-testid="oauth-switch" data-state="off"/, "off by default: nothing was ever written");
  assert.equal(await db.prisma.setting.count({ where: { key: "oauth.enabled" } }), 0);
  assert.ok(text(off).includes("Connexion sans code d'accès") && text(off).includes("Désactivée"));
  assert.equal((off.match(/<input[^>]*type="password"/g) ?? []).length, 1);
  assert.ok(text(off).includes("Activer la connexion sans code d'accès"));
  assert.ok(!/oauth/i.test(text(off)), "the word is never shown");
  await S.setOAuthEnabled(true);
  const on = await renderAsync(React.createElement(OAuthSwitch, { t: fr }));
  assert.match(on, /data-state="on"/);
  assert.ok(text(on).includes("Activée") && text(on).includes("Désactiver la connexion sans code d'accès"));
  assert.ok(!/<input[^>]*type="password"/.test(on), "turning off needs no password");
  for (const bad of ["http://site.example", "https://localhost", "https://site.example:8443", "https://192.168.1.10"]) {
    process.env.SITE_URL = bad;
    const html = await renderAsync(React.createElement(OAuthSwitch, { t: en }));
    assert.match(html, /data-testid="oauth-unavailable"/, bad);
    assert.ok(text(html).includes("must start with https://"), bad);
    assert.ok(!/<button[^>]*type="submit"/.test(html) && !/type="password"/.test(html), `${bad}: no button, no field`);
  }
  const tab = fs.readFileSync("src/app/admin/(panel)/assistants/AccessTab.tsx", "utf8");
  assert.match(tab, /\{owner && OAUTH_CARD_READY && <OAuthSwitch /, "the owner only");
});

test("\"Connect an assistant\" on My account: shown only when the connection is on AND usable, and only to a person who may own an access", async () => {
  const u = await person();
  const render = () => renderAsync(React.createElement(ConnectAssistantContent, { t: en, userId: u.id }));
  assert.equal(await render(), "", "off by default: nothing");
  await S.setOAuthEnabled(true);
  const shown = await render();
  assert.match(shown, /data-testid="connect-assistant-card"/);
  assert.ok(text(shown).includes("Open the connection") && (shown.match(/type="password"/g) ?? []).length === 1);
  process.env.SITE_URL = "http://site.example";
  assert.equal(await render(), "", "not usable without an https address");
  process.env.SITE_URL = SITE;
  await setSetting("mcp.enabled", false);
  assert.equal(await render(), "", "not usable while every assistant is paused");
  await setSetting("mcp.enabled", true);
  assert.match(await renderAsync(React.createElement(ConnectAssistantCard, { t: en, userId: u.id })), /data-testid="connect-assistant-card"/, "activation release: shown once the owner turned it on");
  const editor = await person("lune@example.org", "editor", "Lune");
  await db.prisma.user.update({ where: { id: editor.id }, data: { personalAi: "deny" } });
  assert.equal(await renderAsync(React.createElement(ConnectAssistantContent, { t: en, userId: editor.id })), "", "a person who may not own an access sees nothing");
});

test("activation release: on a site where the owner turned nothing on, only the card appears; every OAuth address answers 404 and the keys answer as before", async () => {
  const u = await person();
  const key = await P.createPersonalAccess(u.id, { password: PASSWORD, name: "Claude Code", level: "read" });
  await S.setOAuthEnabled(false);
  const post = (path, body) => new Request(`http://127.0.0.1:3000${path}`, { method: "POST", headers: { "content-type": "application/json", ...HOST }, body: JSON.stringify(body) });
  assert.equal((await H.registerEndpoint(post("/api/oauth/register", { redirect_uris: [LOOP], client_name: "Claude Code" }))).status, 404, "registration: not found while off");
  assert.equal((await H.authorizeEndpoint(new Request("http://127.0.0.1:3000/api/oauth/authorize?response_type=code", { headers: HOST }))).status, 404, "authorize: not found while off");
  assert.equal((await H.tokenEndpoint(post("/api/oauth/token", {}))).status, 404, "token: not found while off");
  assert.equal((await mcp({ authorization: `Bearer ${key.code}` })).status, 200, "the key answers as before");
  assert.equal((await mcp({ "x-api-key": key.code })).status, 200, "and in the fixed header");
  assert.equal((await mcp({})).status, 401, "no code: 401 as before");
  assert.equal(await renderAsync(React.createElement(ConnectAssistantContent, { t: en, userId: u.id })), "", "no 'Connect an assistant' button until the owner turns the connection on");
});
