// THE GUARD of the audit trail: it has ONE writer (`src/core/auditRecord.ts`, `record()`). This test fails when code elsewhere writes the table by hand, whatever the way
// (create, createMany, upsert, an alias of the table, a destructured `auditLog`, raw SQL), and when an action code written as a literal has no label in `auditLabels.ts`.
// Named exemptions, each with its reason (keep this list at two):
//   scripts/auth-recover.mjs   a standalone script (run over ssh to regain access, outside the app and `src/`): it cannot import the writer; actor "ssh".
//   src/core/journal/write.ts  deleteMany only: the purge of a module's journal (the write itself goes through record()).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { AUDIT_ACTIONS, auditLabelKey } = await import("@/core/auditLabels");

const WRITER = "src/core/auditRecord.ts";
const SCRIPT_EXEMPT = "scripts/auth-recover.mjs";
const PURGE = "src/core/journal/write.ts";
const READS = new Set(["count", "findMany", "findFirst", "findUnique", "groupBy", "aggregate"]);

function* files(dir, ext) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(p, ext);
    else if (ext.test(e.name)) yield p;
  }
}
const norm = (p) => p.split(path.sep).join("/");
const sources = () => [...files("src", /\.(ts|tsx)$/), ...files("scripts", /\.(mjs|js|ts)$/)].map(norm);
/** The text without comments (a comment may name the table without touching it). */
const code = (file) => fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

test("audit trail: the table is written by auditRecord.ts only (named exemptions aside), and every other use is a plain read", () => {
  const problems = [];
  for (const file of sources()) {
    if (file === WRITER) continue;
    const text = code(file);
    for (const m of text.matchAll(/\bauditLog\b(\s*\.\s*([A-Za-z]+))?/g)) {
      const method = m[2];
      if (method && READS.has(method)) continue;
      if (method === "deleteMany" && file === PURGE) continue;
      if (method === "create" && file === SCRIPT_EXEMPT) continue;
      problems.push(`${file}: \`auditLog${method ? `.${method}` : ""}\` (an alias, a destructuring or a write): use record() from src/core/auditRecord.ts`);
    }
    if (/\bINSERT\s+INTO\s+["'`[]?AuditLog\b/i.test(text)) problems.push(`${file}: raw SQL writes AuditLog`);
  }
  assert.deepEqual(problems, []);
});

test("audit trail: the two named exemptions still exist (a stale exemption hides nothing but must not linger)", () => {
  assert.ok(fs.existsSync(SCRIPT_EXEMPT) && /auditLog\s*\.\s*create/.test(code(SCRIPT_EXEMPT)), `${SCRIPT_EXEMPT} no longer writes the table: remove its exemption`);
  assert.ok(/auditLog\s*\.\s*deleteMany/.test(code(PURGE)), `${PURGE} no longer purges: remove its exemption`);
});

/** The action codes written as string literals by the writers (record(), audit() and the small helpers built on them). A code made of a template literal is a family (see below). */
function literalCodes(text) {
  const out = [];
  const add = (re, group = 1) => { for (const m of text.matchAll(re)) out.push(m[group]); };
  add(/\brecord(?:Audit)?\(\s*\{[\s\S]{0,400}?\baction:\s*"([A-Za-z0-9_.]+)"/g);
  add(/(?:^|[^A-Za-z0-9_.])audit\(\s*[^,()]+(?:\([^()]*\))?,\s*"([A-Za-z0-9_.]+)"/g);
  add(/\bauditAccount\(\s*[^,()]+,\s*[^,()]+,\s*"([A-Za-z0-9_.]+)"/g);
  add(/\bauditSecret\(\s*[^,()]+,\s*"([A-Za-z0-9_.]+)"/g);
  add(/\bauditFile\(\s*[^,()]+,\s*"([A-Za-z0-9_.]+)"/g);
  add(/\bjournal\(\s*[^,()]+,\s*"([A-Za-z0-9_.]+)"/g);
  return out;
}

// Codes that were ALREADY written without a label when this guard arrived: the journal shows them as the raw code. The list only shrinks: add the label to
// AUDIT_ACTIONS (with its FR and EN sentence) and take the code out of here. A NEW unlabelled code fails the test below.
const UNLABELLED_TODAY = new Set([
  "core.legacy.keep", "core.legacy.keep.undo", "module.reinstall", "overlay.skin", "overlay.skin.context", "overlay.skin.rule", "overlay.skin.rule.remove",
  "social.move", "git.access.failed", "git.access.set", "git.access.remove", "file.upload",
]);

test("audit trail: every action code written as a literal has its plain-language label (src/core/auditLabels.ts), through audit() AND record(); only the listed old ones lack it", () => {
  const known = new Set(AUDIT_ACTIONS);
  const problems = [];
  const seen = new Set();
  for (const file of sources()) {
    if (file === WRITER) continue;
    for (const c of literalCodes(code(file))) {
      seen.add(c);
      // Listed codes read in plain words; the families (`module.<instance>.<action>`, `mcp.<tool>`, `mcp.maintenance.<tool>`) have a generic sentence (auditLabelKey).
      if (!known.has(c) && auditLabelKey(c) === null && !UNLABELLED_TODAY.has(c)) problems.push(`${file}: « ${c} » has no label (add it to AUDIT_ACTIONS with its FR and EN sentence)`);
    }
  }
  assert.deepEqual(problems, []);
  for (const c of UNLABELLED_TODAY) {
    assert.ok(seen.has(c), `« ${c} » is no longer written: take it out of UNLABELLED_TODAY`);
    assert.ok(!known.has(c) && auditLabelKey(c) === null, `« ${c} » has its label now: take it out of UNLABELLED_TODAY`);
  }
});

test("audit trail: the sweep sees the codes it should (it would be silent if its patterns broke)", () => {
  const all = new Set(sources().flatMap((f) => literalCodes(code(f))));
  for (const c of ["login.locked", "user.password.reset", "entry.create", "redirect.create", "mcp.maintenance.approve", "module.secret.set", "file.claim", "mail.sent", "instance.create"]) assert.ok(all.has(c), `the sweep does not see "${c}"`);
  assert.ok(all.size >= 40, `only ${all.size} codes seen`);
});
