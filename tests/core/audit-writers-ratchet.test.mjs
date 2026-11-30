// A ratchet, not a goal: the audit trail is being moved behind ONE writer (`src/core/auditRecord.ts`). Each file below still writes `prisma.auditLog.create` by hand,
// at most this many times. The numbers only go DOWN (a PR that migrates a group lowers them, and the last one removes the list); a new raw write, in a new file or in a
// listed one, fails here. `createMany` and `upsert` on the audit table are refused outright (they are not used).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const RAW_WRITES = {
  "src/core/auth/accountAudit.ts": 1, "src/core/auth/lockout.ts": 1, "src/core/auth/members.ts": 1, "src/core/auth/roles.ts": 1, "src/core/auth/teamPassword.ts": 2,
  "src/core/content/mcp.ts": 2,
  "src/core/maintenance/actions.ts": 5, "src/core/maintenance/entryMeta.ts": 1, "src/core/maintenance/install.ts": 1, "src/core/maintenance/instances.ts": 1,
  "src/core/maintenance/publish.ts": 1, "src/core/maintenance/siteHome.ts": 2, "src/core/maintenance/siteNavigation.ts": 2,
  "src/core/modules/blockedUpdate.ts": 1, "src/core/modules/legacySettings.ts": 1,
  "src/core/personalAi/lifecycle.ts": 2, "src/core/personalAi/owners.ts": 1, "src/core/personalAi/service.ts": 1,
  "src/core/redirectMcp.ts": 3,
  "src/core/services/files.ts": 1, "src/core/services/mail.ts": 1, "src/core/services/mcp/server.ts": 3, "src/core/services/secrets.ts": 1,
};
const WRITER = "src/core/auditRecord.ts";

function* sources(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx)$/.test(e.name)) yield p;
  }
}
const count = (text, re) => (text.match(re) ?? []).length;

test("audit trail: no new hand-written `auditLog.create` outside the listed files, and never more than listed", () => {
  const found = {};
  for (const file of sources("src")) {
    const n = count(fs.readFileSync(file, "utf8"), /\bauditLog\s*\.\s*create\b/g);
    if (n && file !== WRITER) found[file.split(path.sep).join("/")] = n;
  }
  for (const [file, n] of Object.entries(found)) {
    assert.ok(file in RAW_WRITES, `${file}: writes the audit trail by hand; use record() from src/core/auditRecord.ts`);
    assert.ok(n <= RAW_WRITES[file], `${file}: ${n} hand-written writes, ${RAW_WRITES[file]} allowed (the number only goes down)`);
  }
  for (const [file, allowed] of Object.entries(RAW_WRITES)) {
    assert.ok((found[file] ?? 0) === allowed, `${file}: now ${found[file] ?? 0} hand-written write(s) but the list says ${allowed}: lower the number in this test`);
  }
});

test("audit trail: the writer is the only place that may bulk-write or upsert the audit table", () => {
  for (const file of sources("src")) {
    if (file === WRITER) continue;
    assert.equal(count(fs.readFileSync(file, "utf8"), /\bauditLog\s*\.\s*(createMany|upsert)\b/g), 0, file);
  }
});
