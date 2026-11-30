// The short-link tools of the MCP server write their audit lines through record(): the stored actor kind is "assistant" (it was left at the database default, "system"),
// so the filter by origin finds them. Old rows are not rewritten.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { redirectsToolProvider } = await import("@/core/redirectMcp");
const { listAudit } = await import("@/core/audit");

beforeEach(() => db.reset());
after(() => db.close());

test("redirects_create / update / delete: filed under the assistant", async () => {
  const tools = Object.fromEntries((await redirectsToolProvider.list()).map((t) => [t.name, t]));
  const actor = { name: "agent" };
  await tools.redirects_create.call({ targetUrl: "https://example.org/a", path: "ig" }, actor);
  await tools.redirects_update.call({ redirect: "ig", targetUrl: "https://example.org/b" }, actor);
  await tools.redirects_delete.call({ redirect: "ig" }, actor);
  const rows = (await listAudit({ kind: "assistant" })).rows.filter((r) => r.action.startsWith("redirect."));
  assert.deepEqual(rows.map((r) => [r.action, r.actor, r.target]).sort(), [["redirect.create", "mcp:agent", "ig"], ["redirect.delete", "mcp:agent", "ig"], ["redirect.update", "mcp:agent", "ig"]]);
  assert.equal((await listAudit({ kind: "system" })).rows.filter((r) => r.action.startsWith("redirect.")).length, 0);
});
