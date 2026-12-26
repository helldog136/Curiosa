// Admin redesign C5m: AI assistants pages use the shared bricks; the security surface (gates, actions, audit) is unchanged. Source-level checks.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(f, "utf8");
const A = "src/app/admin/(panel)/assistants";
const page = read(`${A}/page.tsx`), requests = read(`${A}/RequestsTab.tsx`), history = read(`${A}/HistoryTab.tsx`), sheet = read(`${A}/[id]/page.tsx`), list = read(`${A}/AssistantList.tsx`), shell = read(`${A}/AssistantsShell.tsx`), master = read(`${A}/MasterSwitch.tsx`);
const fr = JSON.parse(read("src/locales/fr.json")), en = JSON.parse(read("src/locales/en.json"));

test("gates unchanged: both pages still need core:mcp.tokens, no bug-report link on the page (the sidebar block keeps the only one)", () => {
  assert.match(page, /adminCtx\(\{ right: "core:mcp\.tokens" \}\)/);
  assert.match(sheet, /adminCtx\(\{ right: "core:mcp\.tokens" \}\)/);
  assert.doesNotMatch(page, /BugReportLink/);
  for (const f of [requests, history, list, shell]) assert.doesNotMatch(f, /BugReportLink/);
});

test("tabs and banners use the shared bricks; a banner always carries its action", () => {
  assert.match(read(`${A}/AssistantTabs.tsx`), /<LinkTabs/);
  assert.match(shell, /<AttentionCard tone="danger" alert/);
  assert.match(shell, /<AttentionCard tone="warn" title=\{t\("owners\.pending"/);
  assert.doesNotMatch(shell, /<Callout/);
  assert.match(master, /<AttentionCard tone="warn" title=\{t\("assistants\.off\.title"\)/);
  assert.match(master, /ConfirmButton message=\{t\("assistants\.master\.confirm"\)\}/, "pausing everything still asks first");
});

test("approvals: one main action per request, the same server actions, live search on every list", () => {
  assert.match(requests, /<ConfirmButton danger=\{false\} primary message=\{t\("aim\.approveConfirm"/);
  assert.match(requests, /approveRequestAction\.bind\(null, r\.id\)/);
  assert.match(requests, /denyRequestAction\.bind\(null, r\.id\)/);
  assert.match(sheet, /<ApprovalSetting t=\{t\} id=\{id\}/, "the choice is on the page of the assistant");
  assert.match(read(`${A}/ApprovalSetting.tsx`), /view\.control === "admin"\) return <ApprovalChoice current=\{view\.mode\} onChange=\{setApprovalAction\.bind\(null, id\)\}/);
  assert.match(requests, /scope="requests"/);
  assert.match(list, /scope="assistants"/);
  assert.match(history, /scope="ai-history"/);
  assert.match(requests, /<Segmented[^>]*name="notify"/);
});

test("one assistant: states are pills, the destructive action stays alone in the danger zone", () => {
  assert.match(sheet, /<StatusPill tone=\{urlOn \? "warn" : "neutral"\}/);
  assert.match(sheet, /<DangerZone title=\{t\("assistants\.revoke"\)\}[^>]*>\s*<form action=\{revokeTokenAction\.bind\(null, id\)\}><ConfirmButton message=\{t\("assistants\.revokeConfirm"/);
  assert.doesNotMatch(sheet, /<p className="text-sm leading-6 text-muted">\{t\("aim\.limits\.help"\)\}/, "R32: the precision is in the tooltip");
});

test("new texts exist in both languages and sit before the colour group", () => {
  for (const k of ["aim.notify.where", "assistants.requests.search", "assistants.history.search", "assistants.approval.noRiskPill"]) assert.ok(en[k] && fr[k], k);
  const keys = Object.keys(en);
  assert.ok(keys.indexOf("assistants.history.search") < keys.indexOf("theme.ember"));
  assert.equal(keys.at(-1), "settings.contrast.accent2");
});
