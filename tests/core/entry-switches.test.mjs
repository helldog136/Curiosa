// (core 0.66.0) Switch columns that a module adds to the entry list of ANOTHER module (`entrySwitches`): the manifest contract, the pure decisions, the guards of the
// server action and the page, the conformity check of a module that provides one, and the brick rendered with react-dom/server.
// The database-backed part (who sees the column, what the action refuses) is in entry-switches-list.test.mjs.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseManifest } from "@/core/modules/manifest";
import { switchesFor, cleanStates, switchName } from "@/core/modules/entrySwitches";
import { checkModule } from "../../testsupport/index.mjs";
import { makeModule, dispose, editManifest } from "../fixtures/testsupport/fullModule.mjs";

const read = (p) => fs.readFileSync(p, "utf8");
const base = {
  apiVersion: 2, id: "flags", name: { en: "Flags", fr: "Drapeaux" }, version: "1.0.0", instances: "multiple", permissions: ["admin"],
  rights: [{ id: "featured.edit", label: { en: "Change featured", fr: "Changer la mise en avant" } }],
};
const decl = { id: "featured", for: { topic: "sponsor.card" }, label: { en: "Featured", fr: "Mis en avant" }, right: "featured.edit" };
const ok = (m) => parseManifest({ ...base, ...m }).ok;

// ── Manifest ────────────────────────────────────────────────────────────────────────────────────────────────────────
test("manifest: a switch targets a topic or a module (never both, never none) and names a right of its own module", () => {
  assert.equal(ok({ entrySwitches: [decl] }), true);
  assert.equal(ok({ entrySwitches: [{ ...decl, for: { module: "sponsors" } }] }), true);
  assert.equal(ok({ entrySwitches: [{ ...decl, help: { en: "h", fr: "a" } }] }), true);
  for (const bad of [{}, { topic: "sponsor.card", module: "sponsors" }, { topic: "Not Good" }]) assert.equal(ok({ entrySwitches: [{ ...decl, for: bad }] }), false, JSON.stringify(bad));
  assert.equal(ok({ entrySwitches: [{ ...decl, id: "Bad Id" }] }), false);
  assert.equal(ok({ entrySwitches: [{ id: "x", for: { topic: "a.b" }, right: "open" }] }), false, "the label is required");
  assert.equal(ok({}), true, "absent = a module from before");
});

test("manifest: the right is required and must be a right of THIS module (declared, or open / history), never another module's", () => {
  assert.equal(ok({ entrySwitches: [{ ...decl, right: undefined }] }), false, "no right, no column");
  assert.equal(ok({ entrySwitches: [{ ...decl, right: "open" }] }), true);
  assert.equal(ok({ entrySwitches: [{ ...decl, right: "history" }] }), true);
  assert.equal(ok({ entrySwitches: [{ ...decl, right: "flags:featured.edit" }] }), true, "the prefix of its own module is accepted");
  assert.equal(ok({ entrySwitches: [{ ...decl, right: "never.declared" }] }), false, "a right the module does not declare");
  assert.equal(ok({ entrySwitches: [{ ...decl, right: "other:featured.edit" }] }), false, "another module's right");
  assert.equal(ok({ entrySwitches: [{ ...decl, right: "core:team" }] }), false, "a core right");
  assert.equal(ok({ entrySwitches: [{ ...decl, right: "Not A Right" }] }), false);
});

test("manifest: 5 switches at most, each id once", () => {
  assert.equal(ok({ entrySwitches: Array.from({ length: 5 }, (_, i) => ({ ...decl, id: `s${i}` })) }), true);
  assert.equal(ok({ entrySwitches: Array.from({ length: 6 }, (_, i) => ({ ...decl, id: `s${i}` })) }), false);
  assert.equal(ok({ entrySwitches: [decl, { ...decl, label: { en: "Other", fr: "Autre" } }] }), false, "the same id twice");
});

// ── Pure decisions ──────────────────────────────────────────────────────────────────────────────────────────────────
test("switchesFor: only providers that have BOTH read and toggle, in order, for the entries aimed at", () => {
  const code = { read: () => ({}), toggle: () => ({}) };
  const a = { instance: "a", decls: [decl, { ...decl, id: "second" }], switches: { featured: code, second: code } };
  const noCode = { instance: "b", decls: [decl], switches: {} };
  const half = { instance: "c", decls: [decl], switches: { featured: { read: () => ({}) } } };
  const broken = { instance: "d", decls: [decl], switches: { featured: { read: "no", toggle: "no" } } };
  const sponsors = { id: "sponsors", provides: ["sponsor.card"] };
  assert.deepEqual(switchesFor(sponsors, [a, noCode, half, broken]).map((m) => `${m.instance}:${m.decl.id}`), ["a:featured", "a:second"]);
  assert.deepEqual(switchesFor({ id: "blog", provides: [] }, [a]), [], "entries not aimed at: no column");
  assert.deepEqual(switchesFor(sponsors, []), [], "no provider installed: the list is what it was");
  assert.equal(switchesFor({ id: "sponsors", provides: [] }, [{ ...a, decls: [{ ...decl, for: { module: "sponsors" } }] }]).length, 1, "by module");
});

test("cleanStates: one boolean per entry asked for; anything else is off; nothing the core did not ask for", () => {
  assert.deepEqual(cleanStates({ a: true, b: false, c: "yes", d: 1, zz: true }, ["a", "b", "c", "d", "e"]), { a: true, b: false, c: false, d: false, e: false });
  for (const raw of [null, undefined, 42, "x", []]) assert.deepEqual(cleanStates(raw, ["a"]), { a: false }, String(raw));
  assert.deepEqual(cleanStates({}, ["constructor", "toString"]), { constructor: false, toString: false }, "no inherited key");
  assert.equal(Object.hasOwn(cleanStates({ a: true }, ["a"]), "zz"), false);
});

test("switchName: the entry and what the switch is for; an empty title does not leave an empty name", () => {
  assert.equal(switchName("{title}: {label}", "Sample partner", "Featured"), "Sample partner: Featured");
  assert.equal(switchName("{title} : {label}", "", "Mis en avant"), "— : Mis en avant");
});

// ── The brick, rendered ─────────────────────────────────────────────────────────────────────────────────────────────
const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const { EntrySwitchCell } = await import("@/components/admin/EntrySwitchCell");
const cell = (on) => renderToStaticMarkup(React.createElement(EntrySwitchCell, { instanceId: "i1", switchId: "featured", entryId: "e1", name: "Sample partner: Featured", on, onText: "on", offText: "off", failedText: "Could not save" }));
const visibleText = (html) => html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "").trim();

test("rendered: a row switch shows the state by position, colour AND shape; its name keeps the entry, the switch and the state; no state word is written", () => {
  const on = cell(true), off = cell(false);
  assert.match(on, /role="switch"[^>]*aria-checked="true"/);
  assert.match(off, /role="switch"[^>]*aria-checked="false"/);
  assert.match(on, /aria-label="Sample partner: Featured, on"/);
  assert.match(off, /aria-label="Sample partner: Featured, off"/);
  assert.match(on, /data-switch-cue="on"/, "a tick when on");
  assert.match(off, /data-switch-cue="off"/, "a dash when off");
  assert.equal(visibleText(on), "", "R37: no word repeated on every row");
  assert.equal(visibleText(off), "");
  assert.match(on, /min-h-11/, "a 44 px target");
  assert.match(on, /role="status" aria-live="polite"/, "the answer area is in the page at rest, empty");
});

test("rendered: the cell asks the server for the state WANTED and gives the refusal back to the switch, which goes back to where it was", () => {
  const src = read("src/components/admin/EntrySwitchCell.tsx");
  assert.match(src, /setEntrySwitch\(instanceId, switchId, entryId, next\)/, "the state wanted, never an inversion");
  assert.match(src, /res\.error \? \{ error: res\.error \}/, "a refusal is an error for the switch");
  assert.match(src, /<Switch quiet /, "the shared row switch (R37)");
  const sw = read("src/components/admin/Switch.tsx");
  assert.match(sw, /if \(result && result\.error\) \{ setOn\(!next\);/, "the shared switch goes back on an error");
  assert.match(sw, /catch \{ result = \{ error: failedText/, "…and when the call throws");
});

// ── Guards of the core (code reading, like the other architecture tests) ────────────────────────────────────────────
test("the server action: editor like the list, the right of the switch, the entry re-read, no redirect, audited without content", () => {
  const src = read("src/app/admin/(panel)/entries/switch-actions.ts");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.match(src, /^"use server";/);
  assert.match(src, /adminCtx\("editor"\)/, "the same roles as the list");
  assert.doesNotMatch(code, /adminCtx\("admin"\)/);
  assert.match(code, /resolveSwitchAction\(instanceId, switchId, entryId\)/, "the switch is found and checked against the entry re-read server-side");
  assert.match(code, /holdsSwitchRight\(user, found\.active\.mod\.manifest\.id, found\.decl\)/, "the right declared in the manifest");
  assert.ok(code.indexOf("holdsSwitchRight") < code.indexOf("found.code.toggle"), "the right is checked BEFORE the module code runs");
  assert.doesNotMatch(code, /\bredirect\s*\(/);
  assert.match(code, /`module\.\$\{found\.active\.instance\.key\}\.entry\.\$\{switchId\}\.\$\{on \? "on" : "off"\}`/, "module.<key>.entry.<id>.<action>");
  assert.match(code, /typeof on !== "boolean"/, "a state, never an inversion");
});

test("the loader: the right is checked before `read`, `read` runs once per column for the rows shown, a failing `read` hides only its column", () => {
  const src = read("src/core/modules/entrySwitchesLoad.ts");
  assert.match(src, /\.filter\(\(m\) => holdsSwitchRight\(viewer, m\.instance\.mod\.manifest\.id, m\.decl\)\)/);
  assert.ok(src.indexOf("holdsSwitchRight(viewer") < src.indexOf("m.code.read("), "no right, no call");
  assert.equal((src.match(/\.read\(/g) ?? []).length, 1, "a single call site of read");
  assert.match(src, /catch \(error\)[\s\S]*console\.error/, "logged, never thrown into the page");
  assert.match(src, /if \(!rows\.length\) return \[\]/, "an empty page calls nothing");
  assert.match(src, /getActiveInstances\(\)/, "only active modules provide a column");
});

test("the Content page: one loader call for the rows shown, a heading per column written once, one switch per row; the list never depends on it", () => {
  const page = read("src/app/admin/(panel)/entries/page.tsx");
  assert.equal((page.match(/loadEntrySwitches\(/g) ?? []).length, 1);
  assert.match(page, /loadEntrySwitches\(collection, list\.rows, locale, config\.defaultLocale, user\)/, "the person who looks, the rows of THIS page");
  assert.match(page, /switches\.length > 0 && \(/, "no heading without a column");
  assert.match(page, /<EntrySwitchCell [^>]*entryId=\{e\.id\}/);
  assert.match(page, /switchName\(t\("entries\.switch\.name"\)/);
  assert.ok(page.indexOf("<EntrySwitchCell") < page.indexOf('t("entries.edit")'), "the switch sits before the Edit button, which stays last");
});

test("the extension point is neutral: no module cited, the pure decision imports only types and the entry panels' decision", () => {
  for (const f of ["src/core/modules/entrySwitches.ts", "src/core/modules/entrySwitchesLoad.ts", "src/components/admin/EntrySwitchCell.tsx", "src/app/admin/(panel)/entries/switch-actions.ts"]) {
    const text = read(f);
    for (const id of ["sponsors", "twitch", "partnerships", "sponsor.card", "blog", "premium"]) assert.ok(!new RegExp(`["'\`]${id}\\b`).test(text), `${f} cites "${id}"`);
  }
  const pure = read("src/core/modules/entrySwitches.ts");
  for (const m of pure.matchAll(/^import (?!type)[^\n]*$/gm)) assert.match(m[0], /entryPanels"/, `entrySwitches.ts must stay pure: ${m[0]}`);
});

test("EN and FR texts of the column have the same keys and variables, and no mojibake", () => {
  const en = JSON.parse(read("src/locales/en.json")), fr = JSON.parse(read("src/locales/fr.json"));
  const keys = Object.keys(en).filter((k) => k.startsWith("entries.switch."));
  assert.deepEqual(keys.sort(), Object.keys(fr).filter((k) => k.startsWith("entries.switch.")).sort());
  assert.ok(keys.length >= 7);
  for (const k of keys) assert.deepEqual([...en[k].matchAll(/\{(\w+)\}/g)].map((m) => m[1]), [...fr[k].matchAll(/\{(\w+)\}/g)].map((m) => m[1]), k);
});

// ── Conformity: a module that provides a switch ─────────────────────────────────────────────────────────────────────
const made = [];
const mk = (edit) => { const d = makeModule(edit); made.push(d); return d; };
after(() => { for (const d of made) dispose(d); });
const status = (report, id) => report.results.find((r) => r.id === id);
const CODE = `
  entrySwitches: {
    featured: {
      async read(ctx, entries) { const rows = await ctx.api.store.list("messages", { limit: 200 }); return Object.fromEntries(entries.map((e) => [e.id, rows.some((r) => r.data.name === e.id)])); },
      async toggle(ctx, entry, on) { if (on) await ctx.api.store.add("messages", { name: String(entry.id), text: "x" }); return { ok: ctx.t("thanks") }; },
    },
  },`;
const withSwitch = (f, { code = CODE, declare = true, admin = true, right = "export" } = {}) => {
  editManifest(f, (m) => {
    if (admin) { if (!m.permissions.includes("admin")) m.permissions.push("admin"); } else m.permissions = m.permissions.filter((x) => x !== "admin");
    if (declare) m.entrySwitches = [{ id: "featured", for: { topic: "sponsor.card" }, label: { en: "Featured", fr: "Mis en avant" }, right }];
  });
  f["index.mjs"] = f["index.mjs"].replace("export default {", `export default {${code}`);
};

test("conformity: a module with a correct list switch passes everything", async () => {
  const report = await checkModule(mk((f) => withSwitch(f)), { siblings: [] });
  const bad = report.results.filter((r) => r.status === "fail").map((r) => `${r.id}: ${r.problems?.join(" | ")}`);
  assert.deepEqual(bad, []);
  assert.equal(report.summary.ok, true);
});

test("conformity: announced but missing in the code, or the reverse, half the code, no admin permission, right not declared, wrong answer of read", async () => {
  const noCode = await checkModule(mk((f) => withSwitch(f, { code: "" })), { siblings: [] });
  assert.equal(status(noCode, "def.matches").status, "fail");
  assert.match(status(noCode, "def.matches").problems.join("\n"), /annoncé dans module\.json \(entrySwitches\)/);
  const undeclared = await checkModule(mk((f) => withSwitch(f, { declare: false })), { siblings: [] });
  assert.match(status(undeclared, "def.matches").problems.join("\n"), /module\.json ne l'annonce pas \(entrySwitches\)/);
  const half = await checkModule(mk((f) => withSwitch(f, { code: CODE.replace(/async toggle[^\n]*\n/, "") })), { siblings: [] });
  assert.equal(status(half, "def.loads").status, "fail", "read without toggle does not load");
  const noPerm = await checkModule(mk((f) => withSwitch(f, { admin: false })), { siblings: [] });
  assert.equal(status(noPerm, "perm.declared").status, "fail");
  const badRight = await checkModule(mk((f) => withSwitch(f, { right: "not.declared" })), { siblings: [] });
  assert.equal(status(badRight, "manifest.valid").status, "fail");
  const wrong = await checkModule(mk((f) => withSwitch(f, { code: CODE.replace("rows.some((r) => r.data.name === e.id)", '"yes"') })), { siblings: [] });
  assert.match(JSON.stringify(wrong.results.filter((r) => r.status === "fail")), /vrai ou faux/);
});
