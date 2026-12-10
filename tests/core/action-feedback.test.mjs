// T-073 (R23): the answer of an admin action is written next to the button that was clicked, in a status line that is ALWAYS in the page (role="status",
// aria-live="polite"): "in progress" in the button while it works, a short success, or the problem with the way out. Never a toast in a corner.
//   1. the model (pure): which line an answer gives, how long it stays;
//   2. the brick rendered with react-dom/server: the region is there at rest (a region added with its text is often not announced);
//   3. the pages fixed here (Team "⋯" menu, assistant access resets) answer instead of staying silent;
//   4. the inventory ratchet: a NEW admin form whose server action answers nothing (no state, no redirection) fails. tests/action-feedback-baseline.json lists
//      today's silent ones; it can only shrink. Only `<form action={x}>` is read (an onClick that calls an action is not counted): the count is a minimum.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const h = React.createElement;
const html = (el) => renderToStaticMarkup(el);
const { statusFromAnswer, statusLifetime, isFrameworkSignal, STATUS_OK_MS, STATUS_MAX } = await import("@/components/admin/actionStatus");
const { ActionStatus } = await import("@/components/admin/ActionStatus");
const { ActionButton } = await import("@/components/admin/ActionButton");
const { ActionForm } = await import("@/components/admin/ActionForm");
const { PendingButton } = await import("@/components/admin/PendingButton");
const { RowMenu } = await import("@/components/admin/RowMenu");
const { Switch } = await import("@/components/admin/Switch");
const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
const read = (f) => fs.readFileSync(f, "utf8");

const WORDS = { done: "Terminé", fixFields: "Un champ est à corriger : voir plus haut." };
const REGION = /<span role="status" aria-live="polite" aria-atomic="true"[^>]*data-testid="([^"]+)"/g;
const regions = (out) => [...out.matchAll(REGION)].map((m) => m[1]);
const noop = async () => null;

/* ───────────── 1. the model ───────────── */

test("model: an error wins, field errors point to the fields, a success says its text, a silent success says « done »", () => {
  assert.deepEqual(statusFromAnswer({ ok: "Saved.", error: "Check the address, for example camille@example.org" }, WORDS), { tone: "error", text: "Check the address, for example camille@example.org" });
  assert.deepEqual(statusFromAnswer({ errors: { email: "x" } }, WORDS), { tone: "error", text: WORDS.fixFields });
  assert.deepEqual(statusFromAnswer({ ok: "Account unlocked." }, WORDS), { tone: "ok", text: "Account unlocked." });
  assert.deepEqual(statusFromAnswer(undefined, WORDS), { tone: "ok", text: "Terminé" });
  assert.deepEqual(statusFromAnswer({ ok: true }, WORDS), { tone: "ok", text: "Terminé" });
  assert.deepEqual(statusFromAnswer({ error: "  " }, WORDS), { tone: "ok", text: "Terminé" }, "a blank error is not a problem");
  const long = statusFromAnswer({ ok: "a ".repeat(400) }, WORDS);
  assert.ok(long.text.length <= STATUS_MAX && long.text.endsWith("…"), "a status is a short line, never a report");
  assert.equal(statusFromAnswer({ ok: "one\n  line" }, WORDS).text, "one line");
});

test("model: a success fades after a few seconds, a problem stays until the next action", () => {
  assert.equal(statusLifetime({ tone: "ok", text: "x" }), STATUS_OK_MS);
  assert.ok(STATUS_OK_MS >= 4000 && STATUS_OK_MS <= 10000, "long enough to be read, short enough not to linger");
  assert.equal(statusLifetime({ tone: "error", text: "x" }), null);
  assert.equal(statusLifetime({ tone: "ok", text: "x" }, null), null, "a caller may keep a success");
  assert.equal(statusLifetime(null), null);
});

test("model: a signal of Next (redirection, not found) goes on to the router; anything else is a failure to reach the site", () => {
  assert.equal(isFrameworkSignal({ digest: "NEXT_REDIRECT;replace;/admin;307;" }), true);
  assert.equal(isFrameworkSignal({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" }), true);
  assert.equal(isFrameworkSignal(new TypeError("Failed to fetch")), false);
  assert.equal(isFrameworkSignal(null), false);
});

test("ActionForm: its success fades after the same delay as every status line; a problem stays", () => {
  const src = read("src/components/admin/ActionForm.tsx");
  assert.match(src, /window\.setTimeout\(\(\) => setFaded\(state\), statusLifetime\(answered\)!\)/);
  assert.match(src, /if \(!state \|\| statusLifetime\(answered\) === null\) return;/, "an error has no lifetime: it stays");
  assert.match(src, /faded === state \? null : answered/);
});

/* ───────────── 2. the brick, rendered ───────────── */

test("ActionStatus: the region is in the page at rest, empty and without a box; then a shape before the words (never colour only)", () => {
  const empty = html(h(ActionStatus, { status: null }));
  assert.equal(empty, '<span role="status" aria-live="polite" aria-atomic="true" data-testid="action-status"></span>');
  const ok = html(h(ActionStatus, { status: { tone: "ok", text: "Compte débloqué." } }));
  assert.match(ok, /data-tone="ok" class="text-sm text-ok-text[^"]*"><span aria-hidden="true">✓ <\/span>Compte débloqué\.<\/span>/);
  const bad = html(h(ActionStatus, { status: { tone: "error", text: "Ce compte n'existe plus. Rechargez la page." }, small: true }));
  assert.match(bad, /role="status" aria-live="polite"/, "a problem is announced by the same polite region");
  assert.match(bad, /class="text-xs font-medium text-danger-text[^"]*"><span aria-hidden="true">⚠ <\/span>/);
});

test("the buttons that run an action carry the region next to them at rest: ActionButton, ActionForm, Switch; the row menu has ONE line beside « ⋯ »", () => {
  assert.deepEqual(regions(html(h(ActionButton, { action: noop }, "Débloquer"))), ["action-status"]);
  const form = html(h(ActionForm, { action: noop, submitLabel: "Enregistrer la commande" }, h("input", { name: "n" })));
  assert.deepEqual(regions(form), ["action-form-status"]);
  assert.ok(form.indexOf("Enregistrer la commande") < form.indexOf('data-testid="action-form-status"'), "right after the button that sends");
  assert.ok(!/role="alert"|border-emerald-500/.test(form), "no box of good news under the form any more (R33d)");
  assert.deepEqual(regions(html(h(Switch, { label: "Lien /etoile_nord", checked: true, onToggle: noop }))), ["switch-status"]);
  const menu = html(h(RowMenu, { label: "Autres actions pour Camille" }, h(ActionButton, { action: noop, variant: "menu" }, "Débloquer")));
  assert.deepEqual(regions(menu), ["row-menu-status"], "the entries write in the menu's line, not in their own");
  assert.ok(menu.indexOf("row-menu-status") < menu.indexOf("<details"), "the line is OUTSIDE the menu: it stays when the entry goes away");
});

test("« in progress »: the button is busy and inactive while it works, and announces it", () => {
  const busy = html(h(PendingButton, { pending: true }, "Débloquer"));
  assert.match(busy, /<button[^>]*disabled=""[^>]*aria-busy="true"/);
  assert.match(busy, /data-pending="true"/);
  assert.match(busy, /<span role="status" aria-live="polite" class="sr-only">/);
  const idle = html(h(PendingButton, { pending: false }, "Débloquer"));
  assert.doesNotMatch(idle, /aria-busy|disabled=""/);
});

test("ActionButton: confirmation in the page, the answer of the action (never read from a button that may be gone), a network failure in plain words", () => {
  const src = read("src/components/admin/ActionButton.tsx");
  assert.match(src, /askConfirm\(confirm, /);
  assert.ok(!/window\.confirm\(/.test(src), "never the browser box");
  assert.match(src, /try \{ answer = await action\(null, data\); \} catch \(error\) \{ if \(isFrameworkSignal\(error\)\) throw error; answer = \{ error: p\("network"\) \}; \}/, "a redirection of Next is not called a network failure");
  assert.match(src, /show\(statusFromAnswer\(answer, /);
  assert.match(src, /const show = scope\?\.show \?\? own\.show/);
  const blocks = read("src/components/admin/AdminBlocks.tsx");
  assert.match(blocks, /export function RowMenuItem[\s\S]*?useStatusScope\(\)[\s\S]*?show\(statusFromAnswer\(answer, /, "a module's menu entry writes in the same line");
  assert.match(read("src/components/admin/RowMenu.tsx"), /<ActionStatusScope show=\{show\}>/);
});

/* ───────────── 3. the actions fixed here answer ───────────── */

test("Team « ⋯ » menu and assistant resets: every action answers (done, or why not with the way out) instead of staying silent", () => {
  const users = read("src/app/admin/(panel)/users/actions.ts");
  for (const fn of ["deleteUser", "unlockUser", "revokeUserSessions", "resetUserTwoFactor", "suspendUser", "reactivateUser", "revokeInvitationAction"]) {
    assert.match(users, new RegExp(`export async function ${fn}\\(id: string\\): Promise<ActionState>`), fn);
  }
  assert.match(users, /function memberDone[\s\S]*?users\.error\.missing[\s\S]*?users\.error\.last[\s\S]*?users\.error\.state[\s\S]*?error\.denied/);
  const page = read("src/app/admin/(panel)/users/page.tsx");
  assert.equal((page.match(/<ActionButton action=\{(unlockUser|suspendUser|reactivateUser|revokeUserSessions|resetUserTwoFactor|deleteUser|revokeInvitationAction)\.bind/g) ?? []).length, 7);
  assert.ok(!/<form action=\{/.test(page), "no silent form left on the Team page");
  assert.match(read("src/app/admin/(panel)/assistants/actions.ts"), /export async function resetGrantsAction\([^)]*\): Promise<ActionState>[\s\S]*?mcp\.done\.defaults/);
  assert.match(read("src/app/admin/(panel)/assistants/requestsActions.ts"), /export async function resetLimitsAction\(tokenId: string\): Promise<ActionState>[\s\S]*?aim\.limits\.done/);
  const access = read("src/app/admin/(panel)/assistants/[id]/page.tsx");
  assert.equal((access.match(/<ActionButton action=\{(resetGrantsAction|resetLimitsAction)\.bind/g) ?? []).length, 4);
});

test("texts: FR and EN in exact parity, short, neutral, no exclamation, no technical word (R9, R13, R29)", () => {
  const keys = ["users.done.unlocked", "users.done.suspended", "users.done.reactivated", "users.done.signedOut", "users.done.twofaReset", "users.done.deleted",
    "users.error.missing", "users.error.state", "users.error.last", "invite.done.revoked", "mcp.done.defaults", "mcp.done.none", "aim.limits.done"];
  for (const k of keys) {
    for (const [lang, dict] of [["fr", fr], ["en", en]]) {
      const v = dict[k];
      assert.ok(typeof v === "string" && v.length > 0, `${lang} ${k}`);
      assert.ok(!/!|veuillez|please|\b(token|jeton|API|cache|webhook|service|identifiant)\b/i.test(v), `${lang} ${k}: ${v}`);
      for (const sentence of v.split(/[.:]\s+/)) assert.ok(sentence.split(/\s+/).length <= 20, `${lang} ${k}: sentence too long`);
    }
    assert.deepEqual(Object.keys(fr).indexOf(k) >= 0, Object.keys(en).indexOf(k) >= 0);
  }
  assert.deepEqual(Object.keys(fr).filter((k) => !(k in en)), [], "every French key has its English text");
});

/* ───────────── 4. the inventory ratchet ───────────── */

const ROOT = path.resolve(import.meta.dirname, "../..");
const BASELINE_FILE = "tests/action-feedback-baseline.json";
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));

/** Body of the function whose `{` is at `start` (balanced braces; good enough for the server action files, which hold no brace inside a string or a regex). */
const bodyAt = (src, start) => { let depth = 0; for (let i = start; i < src.length; i++) { if (src[i] === "{") depth++; else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1); } return src.slice(start); };

/** Server actions that answer NOTHING to the page: they return `Promise<void>` and never redirect (directly or through a helper of their file that does). */
function silentActions(files) {
  const silent = new Set(); const answering = new Set();
  for (const [, src] of files) {
    if (!/^\s*(\/\/[^\n]*\n\s*)*["']use server["']/.test(src)) continue;
    const helpers = [...src.matchAll(/(?:const|function)\s+(\w+)\s*(?:=\s*\([^)]*\)[^=\n]*=>|\([^)]*\)[^{\n]*\{)[^\n]*\bredirect\(/g)].map((m) => m[1]);
    const redirects = new RegExp(`\\b(redirect${helpers.map((x) => `|${x}`).join("")})\\(`);
    for (const m of src.matchAll(/export async function (\w+)\s*\([^)]*\)\s*:\s*Promise<([^>]*)>\s*\{/g)) {
      const body = bodyAt(src, m.index + m[0].length - 1);
      if (m[2].trim() === "void" && !redirects.test(body)) silent.add(m[1]); else answering.add(m[1]);
    }
  }
  // A name exported by two files with different behaviours is not counted (a doubt never fails a build).
  for (const n of answering) silent.delete(n);
  return silent;
}

/** Every `<form action={x…}>` of the admin whose action `x` is silent: "file#action", one entry per form. */
function silentForms(files, silent) {
  const out = [];
  for (const [file, src] of files) {
    if (!file.endsWith(".tsx")) continue;
    for (const m of src.matchAll(/<form\b[^>]*?\baction=\{\s*(\w+)/g)) if (silent.has(m[1])) out.push(`${file}#${m[1]}`);
  }
  return out.sort();
}

const adminFiles = () => [...walk(path.join(ROOT, "src/app/admin")), ...walk(path.join(ROOT, "src/components/admin"))]
  .filter((f) => /\.(ts|tsx)$/.test(f)).map((f) => [path.relative(ROOT, f).split(path.sep).join("/"), fs.readFileSync(f, "utf8")]);

test("inventory analysis: a void action without redirection is silent; a state, a redirection or a redirecting helper is an answer", () => {
  const files = [
    ["a/actions.ts", '"use server";\nconst back = (c) => redirect(`/x?e=${c}`);\nexport async function quiet(id: string): Promise<void> {\n  revalidatePath("/x");\n}\nexport async function viaHelper(id: string): Promise<void> {\n  if (!id) return back("x");\n}\nexport async function direct(): Promise<void> {\n  redirect("/y");\n}\nexport async function said(_p: S, f: FormData): Promise<ActionState> {\n  return { ok: "x" };\n}\n'],
    ["a/page.tsx", '<form action={quiet.bind(null, "1")}><b/></form><form action={said}/><form action={viaHelper}/><form className="x" action={quiet}/>'],
    ["b/client.ts", 'export async function notServer(): Promise<void> {}'],
  ];
  const silent = silentActions(files);
  assert.deepEqual([...silent].sort(), ["quiet"]);
  assert.deepEqual(silentForms(files, silent), ["a/page.tsx#quiet", "a/page.tsx#quiet"]);
});

test("inventory ratchet: no NEW admin form whose action answers nothing; the list of today's silent forms only shrinks", () => {
  const files = adminFiles();
  const found = silentForms(files, silentActions(files));
  const baseline = JSON.parse(read(BASELINE_FILE)).forms;
  const count = (list) => list.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map());
  const now = count(found); const before = count(baseline);
  const added = [...now].filter(([k, n]) => n > (before.get(k) ?? 0)).map(([k]) => k);
  const fixed = [...before].filter(([k, n]) => n > (now.get(k) ?? 0)).map(([k]) => k);
  assert.deepEqual(added, [], `new silent admin action(s): return ActionState and use ActionButton / ActionForm (the answer is written next to the button), or redirect with a message`);
  assert.deepEqual(fixed, [], `fixed: remove these entries from ${BASELINE_FILE} (it never grows)`);
  assert.ok(!found.some((k) => k.startsWith("src/app/admin/(panel)/users/page.tsx#")), "the Team page has no silent action left");
});
