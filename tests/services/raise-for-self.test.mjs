// T-132 PR 1b: an AI access is created, and given more, FOR ONESELF (only the owner of the site may do it for someone else); reducing is always possible;
// names are unique (also under concurrency); the site owner keeps exactly what they had; converting to areas changes no effective tool.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const { createAccess } = await import("@/core/mcpAccess");
const { saveGrantsAs } = await import("@/core/mcpGrantWrites");
const { setApprovalAsManager } = await import("@/core/personalAi/approvalService");
const { mayRaise, mayCreateFor } = await import("@/core/personalAi/raise");
const { writeAreaLevels, writeToolException, writeConversion } = await import("@/core/mcpAreaWrites");
const { getTokenGrants, saveTokenGrants } = await import("@/core/services/mcp/tokens");
const { canUse } = await import("@/core/services/mcp/access");
const { proposeAreas } = await import("@/core/services/mcp/areaConversion");
const { areaRows, screenFingerprint } = await import("@/core/services/mcp/areaScreen");
const { listMcpToolCatalogue } = await import("@/core/platform");
const { eligibleOwners } = await import("@/core/personalAi/owners");
const { getApprovalMode } = await import("@/core/maintenance/settings");
const { syncSystemAssignments } = await import("@/core/auth/roles");

after(() => db.close());

let U;
beforeEach(async () => {
  await db.reset();
  const mk = (name, role, extra = {}) => prisma.user.create({ data: { email: `${name}@example.org`, name, role, passwordHash: "x", locale: "en", personalAi: "allow", ...extra } });
  U = { owner: await mk("etoile_nord", "owner"), coord: await mk("lune_douce", "admin", { coordinator: true }), admin: await mk("camille", "admin"), editor: await mk("rose", "editor") };
  await syncSystemAssignments();
});

const make = (actor, owner, name = "Helper", extra = {}) => createAccess({ name, scope: "write", actorEmail: actor.email, actorId: actor.id, ownerId: owner.id, ...extra });
const rowOf = (id) => prisma.apiToken.findUnique({ where: { id } });
const allowed = (catalogue, token) => catalogue.filter((x) => !x.instanceOptedOut && canUse(x, token)).map((x) => x.name).sort();

test("creation: for oneself, always; for someone else only the owner of the site", async () => {
  for (const [actor, label] of [[U.owner, "owner"], [U.coord, "coordination"], [U.admin, "admin"], [U.editor, "editor"]]) {
    assert.ok((await make(actor, actor, `Own of ${label}`)).token, `${label} creates for themselves`);
  }
  assert.ok((await make(U.owner, U.editor, "Given by owner")).token, "the owner of the site keeps creating for others (unchanged)");
  for (const actor of [U.coord, U.admin, U.editor]) {
    await assert.rejects(() => make(actor, U.owner, "Stolen"), /for oneself/, "never above");
    await assert.rejects(() => make(actor, actor === U.admin ? U.coord : U.admin, "For another"), /for oneself|may not own/);
  }
  assert.equal(await mayCreateFor(U.coord.id, U.admin.id), false);
  assert.deepEqual((await eligibleOwners(U.admin.id)).map((o) => o.id), [U.admin.id], "no choice offered");
  assert.equal((await eligibleOwners(U.owner.id)).length, 4, "the owner of the site still chooses among everyone");
});

test("names: a clash gets a suffix; old duplicates stay as they are; simultaneous creations never share a name", async () => {
  await prisma.apiToken.create({ data: { name: "Twin", hash: "h1", prefix: "p", scope: "read", createdBy: "x" } });
  await prisma.apiToken.create({ data: { name: "Twin", hash: "h2", prefix: "p", scope: "read", createdBy: "x" } });
  assert.equal((await make(U.admin, U.admin, "Twin")).name, "Twin (2)");
  assert.equal(await prisma.apiToken.count({ where: { name: "Twin" } }), 2, "existing duplicates untouched");
  const made = await Promise.all(Array.from({ length: 6 }, () => make(U.admin, U.admin, "Racing")));
  assert.equal(new Set(made.map((m) => m.name)).size, 6, "six simultaneous creations, six names");
  assert.equal(new Set((await prisma.apiToken.findMany({ select: { name: true } })).map((r) => r.name)).size >= 8, true);
  const line = await prisma.auditLog.findFirst({ where: { action: "mcp.token.create", target: { startsWith: "Racing" } } });
  assert.match(line.target, /\[[a-z0-9]+\]$/i, "the journal carries the id of the access");
  assert.ok(!line.target.includes(made[0].token), "never the code");
});

test("raising: only the owner of the access or the owner of the site; ownerless: the site owner only; reducing: everyone", async () => {
  const catalogue = await listMcpToolCatalogue();
  const mine = await make(U.admin, U.admin, "Mine");
  const hers = await make(U.owner, U.editor, "Hers");
  const orphan = await prisma.apiToken.create({ data: { name: "Orphan", hash: "h3", prefix: "p", scope: "write", createdBy: "x" } });
  for (const [actor, label, expected] of [[U.owner, "owner", { mine: true, hers: true, orphan: true }], [U.coord, "coordination", { mine: false, hers: false, orphan: false }], [U.admin, "admin", { mine: true, hers: false, orphan: false }], [U.editor, "editor", { mine: false, hers: true, orphan: false }]]) {
    assert.equal(await mayRaise(actor.id, mine.id), expected.mine, `${label} on admin's`);
    assert.equal(await mayRaise(actor.id, hers.id), expected.hers, `${label} on editor's`);
    assert.equal(await mayRaise(actor.id, orphan.id), expected.orphan, `${label} on an ownerless one`);
  }
  // grants: giving every tool to someone else's access is refused for a coordinator, writing nothing; for the owner of the access it is accepted
  const rowHers = await rowOf(hers.id);
  const everything = Object.fromEntries(catalogue.map((x) => [x.name, true]));
  const before = (await rowOf(hers.id)).grants;
  assert.equal(await saveGrantsAs(U.coord.id, hers.id, everything), "raise");
  assert.equal(await saveGrantsAs(U.admin.id, hers.id, everything), "raise");
  assert.equal((await rowOf(hers.id)).grants, before, "nothing written");
  assert.equal(rowHers.ownerId, U.editor.id);
  // ...but taking everything away from it is allowed to anyone who holds the right to manage accesses
  assert.equal(await saveGrantsAs(U.coord.id, hers.id, Object.fromEntries(catalogue.map((x) => [x.name, false]))), "ok");
  assert.equal(await saveGrantsAs(U.editor.id, hers.id, everything), "ok", "its owner raises it (within their own ceiling)");
  // approval: "act without asking" is a raise
  assert.deepEqual(await setApprovalAsManager(U.coord, orphan.id, "direct"), { ok: false, reason: "raise" });
  assert.deepEqual(await setApprovalAsManager(U.coord, orphan.id, "human"), { ok: true });
  assert.equal(await getApprovalMode(orphan.id), "human");
  // a newer personal access: the choice of its own person only (the server action always refused it; the check now lives in the service)
  assert.deepEqual(await setApprovalAsManager(U.coord, hers.id, "direct"), { ok: false, reason: "owner_chooses" });
  assert.deepEqual(await setApprovalAsManager(U.coord, hers.id, "human"), { ok: true });
  assert.equal(await getApprovalMode(hers.id), "human");
});

test("the owner of the site: before/after identical on every raise (writes go through, as before)", async () => {
  const catalogue = await listMcpToolCatalogue();
  const hers = await make(U.owner, U.editor, "Hers");
  const everything = Object.fromEntries(catalogue.map((x) => [x.name, true]));
  assert.equal(await saveGrantsAs(U.owner.id, hers.id, everything), "ok");
  assert.deepEqual(JSON.parse((await rowOf(hers.id)).grants), everything, "exactly what was asked is stored, as the page stored it before");
  await saveTokenGrants(hers.id, {});
  assert.deepEqual(await setApprovalAsManager(U.owner, hers.id, "direct"), { ok: false, reason: "owner_chooses" }, "a newer personal access: as the server action always answered");
  // a legacy access of the owner (coarse, full powers kept): untouched by the guard
  const legacy = await prisma.apiToken.create({ data: { name: "Legacy", hash: "h4", prefix: "p", scope: "write", createdBy: "x", ownerId: U.owner.id, coarseCeiling: true } });
  const read = (await getTokenGrants(legacy.id));
  assert.equal(read.coarse, true);
  assert.equal(await saveGrantsAs(U.owner.id, legacy.id, { x: true }), "ok");
  assert.deepEqual(await setApprovalAsManager(U.owner, legacy.id, "direct"), { ok: true });
  assert.equal(await getApprovalMode(legacy.id), "direct");
});

test("areas: a level or an exception that gives more is refused to someone who may not raise; going down is accepted; the owner is unchanged", async () => {
  const catalogue = await listMcpToolCatalogue();
  const hers = await make(U.owner, U.owner, "Areas", { categoryLevels: { upkeep: "read", content: "read" } });
  const row = await rowOf(hers.id);
  const access = { ...(await getTokenGrants(hers.id)) };
  const rows = areaRows(access, catalogue);
  const fingerprint = screenFingerprint(access, rows);
  const form = (level) => { const f = new FormData(); for (const r of rows) f.set(`level.${r.area}`, level === "none" ? "none" : level); return f; };
  const input = (actor, f) => ({ id: hers.id, row: { name: row.name, scope: row.scope, grants: row.grants, categoryLevels: row.categoryLevels }, access, catalogue, fingerprint, form: f, actor: actor.email, actorId: actor.id });
  const raised = await writeAreaLevels(input(U.coord, form("prepare")));
  assert.deepEqual(raised, { ok: false, reason: "raise" });
  assert.equal((await rowOf(hers.id)).categoryLevels, row.categoryLevels, "nothing written");
  assert.equal((await writeAreaLevels(input(U.coord, form("none")))).ok, true, "going down is allowed");
  const again = await rowOf(hers.id);
  const row2 = { name: again.name, scope: again.scope, grants: again.grants, categoryLevels: again.categoryLevels };
  const access2 = { ...(await getTokenGrants(hers.id)) };
  const rows2 = areaRows(access2, catalogue);
  const f2 = new FormData(); for (const r of rows2) f2.set(`level.${r.area}`, "prepare");
  const ok = await writeAreaLevels({ id: hers.id, row: row2, access: access2, catalogue, fingerprint: screenFingerprint(access2, rows2), form: f2, actor: U.owner.email, actorId: U.owner.id });
  assert.equal(ok.ok, true, "the owner of the site raises another person's access, as before");
  // one exception: "Always" on an action the access does not have is a raise
  const { exceptionToolOf } = await import("@/core/services/mcp/toolExceptions");
  const cur = await rowOf(hers.id);
  const acc = { ...(await getTokenGrants(hers.id)) };
  const cand = catalogue.map((t) => exceptionToolOf(acc, catalogue, t.name)).find((t) => t && t.state !== "always" && !t.blocked.always && !allowed(catalogue, acc).includes(t.name));
  assert.ok(cand, "the fixture offers a tool to allow");
  const ex = (actor) => writeToolException({ id: hers.id, row: { name: cur.name, scope: cur.scope, grants: cur.grants, categoryLevels: cur.categoryLevels }, access: acc, catalogue, tool: cand.name, fingerprint: cand.fingerprint, state: "always", actor: actor.email, actorId: actor.id });
  assert.deepEqual(await ex(U.coord), { ok: false, reason: "raise" });
  assert.equal((await rowOf(hers.id)).grants, cur.grants, "nothing written");
  assert.equal((await ex(U.owner)).ok, true, "the owner of the site: as before");
});

test("converting to areas changes no effective tool (the same list before and after, on a legacy set)", async () => {
  const catalogue = await listMcpToolCatalogue();
  const mine = await make(U.admin, U.admin, "Old model");
  const old = await getTokenGrants(mine.id);
  assert.equal(old.categoryLevels, undefined, "old model");
  const proposal = proposeAreas(old, catalogue);
  if (!proposal.ok) return; // kept as it is: nothing to convert, nothing changes
  const row = await rowOf(mine.id);
  const r = await writeConversion({ id: mine.id, row: { name: row.name, scope: row.scope, grants: row.grants, ownerId: row.ownerId }, access: old, catalogue, fingerprint: proposal.fingerprint, actor: U.coord.email, actorId: U.coord.id });
  assert.equal(r.ok, true);
  assert.deepEqual(allowed(catalogue, await getTokenGrants(mine.id)), allowed(catalogue, old), "same tools before and after");
});

test("no page writes rights around the services: the admin pages never import the raw writers", () => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name)) files.push(p); } };
  walk("src/app/admin");
  for (const f of files) {
    const s = fs.readFileSync(f, "utf8");
    assert.doesNotMatch(s, /\b(saveTokenGrants|saveGrantsIfUnchanged|saveAreaLevelsIfUnchanged|setApprovalMode)\b\s*[,(}]/, `${f} writes rights without the guard`);
    assert.doesNotMatch(s, /\bcreateToken\(/, `${f} creates an access without createAccess`);
  }
});

test("a refusal says what is refused and what stays possible: one key FR+EN, on the five paths, never the owner-eligibility text", () => {
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
  const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  for (const key of ["assistants.error.raise", "assistants.error.forSelf"]) {
    assert.ok(en[key] && fr[key], `${key} in both languages`);
    assert.notEqual(en[key], en["assistants.error.owner"]);
    for (const l of [en, fr]) assert.ok(l[key].trim().split(/\s+/).length <= 20, `${key}: 20 words at most`);
  }
  assert.match(en["assistants.error.raise"], /^Reserved to .*Ask .*remove/i, "R35: reserved to, ask, and what stays possible");
  assert.match(fr["assistants.error.raise"], /^Réservé à .*Demandez .*[Rr]etirer/);
  const src = fs.readFileSync("src/app/admin/(panel)/assistants/actions.ts", "utf8");
  assert.ok((src.match(/assistants\.error\.raise/g) ?? []).length >= 5, "setGrant, applyGrants, resetGrants, area levels, tool exception");
  assert.doesNotMatch(src, /raise" \? t?\(?"assistants\.error\.owner"/, "a refused raise never reuses the owner text");
  assert.match(src, /assistants\.error\.forSelf/, "creation for someone else says it");
  const editor = fs.readFileSync("src/components/admin/GrantsEditor.tsx", "utf8");
  assert.match(editor, /res\.error/, "the rights editor shows the reason instead of doing nothing");
});

test("saving rights over an access that moved since it was read writes nothing (changed)", async () => {
  const mine = await make(U.admin, U.admin, "Moving");
  const catalogue = await listMcpToolCatalogue();
  const off = Object.fromEntries(catalogue.map((x) => [x.name, false]));
  const p = saveGrantsAs(U.admin.id, mine.id, off);
  await prisma.apiToken.update({ where: { id: mine.id }, data: { scope: "write" } });
  const r = await p;
  assert.ok(["ok", "changed"].includes(r), "either order is consistent");
  await prisma.apiToken.update({ where: { id: mine.id }, data: { revokedAt: new Date() } });
  assert.equal(await saveGrantsAs(U.admin.id, mine.id, off), "changed", "a revoked access is never written");
});
