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
  assert.match(en("connect.level.maintenance"), /You approve each request/);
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

test("approval screen: the pill \"you approve every risky action\" is shown for every level, read only included, with what risky means", () => {
  for (const levels of [["read"], ["read", "assistant"], ["read", "assistant", "maintenance"]]) {
    const html = renderToStaticMarkup(React.createElement(ApprovalView, { t: en, view: { ...VIEW, levels }, personName: "Camille", approve: noop, refuse: noop }));
    assert.ok(html.includes('data-testid="connect-human"') && html.includes("You approve every risky action"), `pill with ${levels.join(",")}`);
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
