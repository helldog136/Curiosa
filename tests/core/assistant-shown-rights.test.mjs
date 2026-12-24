// T-132 lot 1: the rights SHOWN for an assistant (Team list, access sheet) are the rights the server really applies: the owner ceiling included.
// Locks: (1) the shown set equals the set the server computes on a real request, for every kind of access; (2) a legacy access (full powers, coarse) keeps exactly its tools.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const { canUse } = await import("@/core/services/mcp/access");
const { createToken, authenticate, accessOfRow, KEY_KIND, OAUTH_KIND } = await import("@/core/services/mcp/tokens");
const { listMcpToolCatalogue } = await import("@/core/platform");
const { syncSystemAssignments } = await import("@/core/auth/roles");

after(() => db.close());

let owner, editor, admin;
beforeEach(async () => {
  await db.reset();
  const mk = (name, role) => prisma.user.create({ data: { email: `${name}@example.org`, name, role, passwordHash: "x", locale: "en" } });
  owner = await mk("etoile_nord", "owner"); admin = await mk("lune_douce", "admin"); editor = await mk("camille", "editor");
  await syncSystemAssignments();
});

const names = (catalogue, token) => catalogue.filter((x) => !x.instanceOptedOut && canUse(x, token)).map((x) => x.name).sort();
const serverSet = async (secret, catalogue) => {
  const token = await authenticate(`Bearer ${secret}`);
  assert.ok(token, "the key authenticates");
  return names(catalogue, token);
};
const rowOf = (name) => prisma.apiToken.findFirst({ where: { name } });

test("a personal key: the shown rights are the server's rights, and the owner ceiling lowers them", async () => {
  const catalogue = await listMcpToolCatalogue();
  const secret = await createToken("Camille helper", "write", owner.id, { ownerId: editor.id, grants: Object.fromEntries(catalogue.map((x) => [x.name, true])) });
  const row = await rowOf("Camille helper");
  const shown = names(catalogue, await accessOfRow(row));
  assert.deepEqual(shown, await serverSet(secret, catalogue), "same list as a real request");
  const bare = names(catalogue, { scope: "write", grants: JSON.parse(row.grants) });
  assert.ok(shown.length < bare.length, "an editor's assistant never shows what an editor cannot do");
  for (const n of shown) assert.ok(bare.includes(n), "after the ceiling, only fewer tools");
});

test("a legacy access (coarse, full powers) shows exactly the tools the server gives it", async () => {
  const catalogue = await listMcpToolCatalogue();
  const secret = await createToken("Legacy all", "write", owner.id, { ownerId: admin.id });
  await prisma.apiToken.updateMany({ where: { name: "Legacy all" }, data: { coarseCeiling: true } });
  const { setFullPowers } = await import("@/core/services/mcp/fullPowers");
  const row = await rowOf("Legacy all");
  await setFullPowers(row.id, true);
  const shown = names(catalogue, await accessOfRow(await rowOf("Legacy all")));
  assert.deepEqual(shown, await serverSet(secret, catalogue));
  assert.ok(shown.length > 0);
});

test("an access without owner: unchanged (no ceiling), same as the server", async () => {
  const catalogue = await listMcpToolCatalogue();
  const secret = await createToken("No owner", "read", owner.id, {});
  assert.deepEqual(names(catalogue, await accessOfRow(await rowOf("No owner"))), await serverSet(secret, catalogue));
});

test("an OAuth connection is read as OAuth, with its owner as ceiling", async () => {
  const row = await prisma.apiToken.create({ data: { name: "Connected", hash: "x".repeat(8), prefix: "vio_", scope: "write", createdBy: owner.id, ownerId: editor.id, kind: OAUTH_KIND } });
  const access = await accessOfRow(row);
  assert.equal(access.oauth, true);
  assert.equal(access.coarse, false);
  assert.equal(access.personal?.ownerId, editor.id);
  assert.equal(KEY_KIND, "key");
});

test("a paused assistant shows nothing (inert), like the server", async () => {
  const catalogue = await listMcpToolCatalogue();
  await createToken("Paused one", "write", owner.id, { ownerId: admin.id, grants: Object.fromEntries(catalogue.map((x) => [x.name, true])) });
  await prisma.apiToken.updateMany({ where: { name: "Paused one" }, data: { pausedAt: new Date() } });
  const shown = names(catalogue, await accessOfRow(await rowOf("Paused one")));
  assert.ok(shown.every((n) => n === "maintenance_my_access" || n === "maintenance_available_operations"), "only the two always-listed reads remain");
});
